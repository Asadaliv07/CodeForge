import { Effect, Layer } from "effect"
import fs from "node:fs"
import path from "node:path"
import { tmpdir } from "../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database.js"
import * as LocalModelRegistry from "../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../src/local-models/runtime/supervisor.js"
import { discoverEngine } from "../../src/local-models/runtime/discovery.js"
import { detectHardware } from "../../src/local-models/runtime/hardware.js"

const REAL_MODEL_PATH = "/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf"
const ENGINE_PATH = "/opt/homebrew/bin/llama-server"

async function runBenchmark() {
  console.log("=== OPENFORGE LOCAL LLM BENCHMARK RUNNER ===")
  const hw = detectHardware()
  const engine = discoverEngine({ customPath: ENGINE_PATH })

  console.log(`Host Platform: ${hw.platform} (${hw.arch}), Cores: ${hw.cpuCores}`)
  console.log(`System Memory: ${(hw.totalMemoryBytes / 1024 ** 3).toFixed(1)} GB`)
  console.log(`GPU Acceleration: ${hw.gpuBackend.toUpperCase()} (${hw.gpuDeviceName ?? "none"})`)
  console.log(`Inference Binary: ${engine.executablePath} (v${engine.version ?? "unknown"})`)
  console.log(`Target Model: ${REAL_MODEL_PATH} (${(fs.statSync(REAL_MODEL_PATH).size / 1024 ** 3).toFixed(2)} GB)`)

  await using tmp = await tmpdir()
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
  const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
  const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
  const supLayer = supervisorLayer({
    discovery: { customPath: ENGINE_PATH },
    idleTimeoutMinutes: 5,
  }).pipe(Layer.provide(regLayer))

  const program = Effect.gen(function* () {
    const registry = yield* LocalModelRegistry.Service
    const supervisor = yield* LocalInferenceSupervisor

    // 1. Model Registration
    const regStart = performance.now()
    const stats = fs.statSync(REAL_MODEL_PATH)
    const registered = yield* registry.register({
      name: "Qwen 3.5 9B Benchmark Model",
      filePath: REAL_MODEL_PATH,
      fileSizeBytes: stats.size,
      architecture: "qwen2",
      parameterCount: "9B",
      quantization: "Q4_K_M",
      contextLength: 8192,
    })
    const regTimeMs = performance.now() - regStart
    console.log(`\n[1/6] Model Registration: ${regTimeMs.toFixed(2)} ms`)

    // 2. Cold Model Load & Startup
    const coldStart = performance.now()
    const loadedReport = yield* supervisor.loadModel(registered.id)
    const coldLoadTimeMs = performance.now() - coldStart
    console.log(
      `[2/6] Cold Engine Startup & Model Load: ${coldLoadTimeMs.toFixed(2)} ms (Port: ${loadedReport.port}, PID: ${loadedReport.pid})`,
    )

    // 3. Warm Idempotent Load
    const warmStart = performance.now()
    yield* supervisor.loadModel(registered.id)
    const warmLoadTimeMs = performance.now() - warmStart
    console.log(`[3/6] Warm Idempotent Check: ${warmLoadTimeMs.toFixed(2)} ms`)

    // 4. Inference Benchmark (Generation & TTFT)
    const prompt =
      "Explain the difference between a process and a thread in operating systems in 3 concise bullet points."
    console.log(`\n[4/6] Running Streaming Inference with Prompt (${prompt.length} chars)...`)
    const endpoint = yield* supervisor.getActiveEndpoint()
    if (!endpoint) throw new Error("No active endpoint")

    const reqPayload = {
      model: registered.id,
      messages: [{ role: "user", content: prompt }],
      stream: true,
      max_tokens: 128,
      temperature: 0.2,
    }

    const inferMetrics = yield* Effect.promise(async () => {
      const inferStart = performance.now()
      let firstTokenTimeMs = 0
      let tokenCount = 0
      let fullOutput = ""

      const response = await fetch(`http://127.0.0.1:${endpoint.port}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify(reqPayload),
      })

      const reader = response.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith("data:")) continue
          const dataStr = trimmed.slice(5).trim()
          if (dataStr === "[DONE]") break
          try {
            const parsed = JSON.parse(dataStr)
            const delta = (parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.delta?.reasoning_content) || ""
            if (delta.length > 0) {
              if (firstTokenTimeMs === 0) {
                firstTokenTimeMs = performance.now() - inferStart
              }
              tokenCount++
              fullOutput += delta
            }
          } catch {}
        }
      }

      const totalInferTimeMs = performance.now() - inferStart
      const genDurationSec = (totalInferTimeMs - firstTokenTimeMs) / 1000
      const tokensPerSec = genDurationSec > 0 ? tokenCount / genDurationSec : 0

      console.log(`  -> Time to First Token (TTFT): ${firstTokenTimeMs.toFixed(2)} ms`)
      console.log(`  -> Total Tokens Generated: ${tokenCount}`)
      console.log(`  -> Total Generation Time: ${totalInferTimeMs.toFixed(2)} ms`)
      console.log(`  -> Effective Generation Speed: ${tokensPerSec.toFixed(2)} tokens/sec`)
      console.log(`  -> Output Preview: "${fullOutput.slice(0, 100).replace(/\n/g, " ")}..."`)

      return { firstTokenTimeMs, tokenCount, totalInferTimeMs, tokensPerSec }
    })

    // 5. Cancellation Benchmark
    console.log(`\n[5/6] Testing Streaming Cancellation Latency...`)
    const cancelLatencyMs = yield* Effect.promise(async () => {
      const controller = new AbortController()
      const cancelStart = performance.now()
      const cancelPromise = fetch(`http://127.0.0.1:${endpoint.port}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${endpoint.apiKey}`,
        },
        body: JSON.stringify({
          model: registered.id,
          messages: [{ role: "user", content: "Count from 1 to 1000 slowly." }],
          stream: true,
        }),
        signal: controller.signal,
      })

      // Abort after 50ms
      setTimeout(() => controller.abort(), 50)
      let latency = 0
      try {
        await cancelPromise
      } catch {
        latency = performance.now() - cancelStart
      }
      console.log(`  -> Cancellation Completed in: ${latency.toFixed(2)} ms`)
      return latency
    })

    // 6. Clean Unload
    console.log(`\n[6/6] Unloading Model...`)
    const unloadStart = performance.now()
    yield* supervisor.unloadModel()
    const unloadTimeMs = performance.now() - unloadStart
    console.log(`  -> Unload Completed in: ${unloadTimeMs.toFixed(2)} ms`)

    const finalStatus = yield* supervisor.getStatusReport()
    console.log(`  -> Final Runtime Status: ${finalStatus.status}`)

    return {
      regTimeMs,
      coldLoadTimeMs,
      warmLoadTimeMs,
      ...inferMetrics,
      cancelLatencyMs,
      unloadTimeMs,
      hardware: hw,
      modelPath: REAL_MODEL_PATH,
    }
  })

  return Effect.runPromise(program.pipe(Effect.provide(Layer.merge(regLayer, supLayer)), Effect.scoped))
}

runBenchmark()
  .then((results) => {
    fs.writeFileSync(path.join(process.cwd(), "benchmark-m5-results.json"), JSON.stringify(results, null, 2))
    console.log("\nBenchmark successfully completed and written to benchmark-m5-results.json")
  })
  .catch((err) => {
    console.error("Benchmark failed:", err)
    process.exit(1)
  })
