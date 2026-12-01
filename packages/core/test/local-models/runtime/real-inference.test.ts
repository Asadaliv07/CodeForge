import { describe, expect, it } from "bun:test"
import { Effect, Layer } from "effect"
import fs from "node:fs"
import { tmpdir } from "../../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../../src/database/database.js"
import * as LocalModelRegistry from "../../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../../src/local-models/runtime/supervisor.js"
import { InferenceCancelledError } from "../../../src/local-models/runtime/errors.js"

const REAL_MODEL_PATH = "/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf"
const ENGINE_PATH = "/opt/homebrew/bin/llama-server"

const canRunRealInference = fs.existsSync(REAL_MODEL_PATH) && fs.existsSync(ENGINE_PATH)

describe("Real Local Model Inference Validation (Phase 17)", () => {
  it.skipIf(!canRunRealInference)(
    "loads real GGUF model, generates streaming tokens, tests cancellation, and unloads cleanly",
    async () => {
      await using tmp = await tmpdir()

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
      const supLayer = supervisorLayer({
        discovery: { customPath: ENGINE_PATH },
        idleTimeoutMinutes: 5,
      }).pipe(Layer.provide(regLayer))

      const appLayer = Layer.merge(supLayer, regLayer)

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const supervisor = yield* LocalInferenceSupervisor

        console.log("1. Registering real GGUF model:", REAL_MODEL_PATH)
        const stats = fs.statSync(REAL_MODEL_PATH)
        const registered = yield* registry.register({
          name: "Qwen 3.5 9B Q4_K_M",
          filePath: REAL_MODEL_PATH,
          fileSizeBytes: stats.size,
          architecture: "qwen2",
          parameterCount: "9B",
          quantization: "Q4_K_M",
          contextLength: 4096,
          runtimeSettings: {
            gpuLayers: "auto",
            customContextLimit: 2048,
          },
        })

        expect(registered.id).toBeDefined()
        console.log("Model registered with ID:", registered.id)

        let pid: number | undefined
        try {
          console.log("2. Loading model into runtime supervisor...")
          const t0 = Date.now()
          const loadReport = yield* supervisor.loadModel(registered.id)
          const loadDurationMs = Date.now() - t0
          console.log(`Model loaded in ${loadDurationMs}ms! Port: ${loadReport.port}, PID: ${loadReport.pid}`)

          expect(loadReport.status).toBe("loaded")
          expect(loadReport.activeModelId).toBe(registered.id)
          expect(loadReport.port).toBeDefined()
          expect(loadReport.pid).toBeDefined()

          pid = loadReport.pid!

          console.log("3. Performing streaming inference (prompt: 'Say hello in 3 words.')...")
          const inferStream = yield* supervisor.infer({
            prompt: "Say hello in 3 words.",
            maxTokens: 32,
            temperature: 0.1,
          })

          const { streamedText, completionEvent } = yield* Effect.promise(async () => {
            const events = []
            let text = ""
            for await (const event of inferStream) {
              events.push(event)
              if (event.type === "delta") {
                text += event.text
                process.stdout.write(event.text)
              }
            }
            return { streamedText: text, completionEvent: events.find((e) => e.type === "completion") }
          })
          console.log("\nComplete generated text:", JSON.stringify(streamedText))

          expect(streamedText.trim().length).toBeGreaterThan(0)
          expect(completionEvent).toBeDefined()
          if (completionEvent?.type === "completion") {
            console.log(
              `Tokens generated: ${completionEvent.tokensGenerated}, duration: ${completionEvent.durationMs}ms`,
            )
            expect(completionEvent.tokensGenerated).toBeGreaterThan(0)
          }

          console.log("4. Testing streaming cancellation with AbortController...")
          const abortController = new AbortController()
          const cancelStream = yield* supervisor.infer({
            prompt: "Write a 500 word story about a brave astronaut exploring the moons of Jupiter.",
            maxTokens: 100,
            signal: abortController.signal,
          })

          const cancelledCaught = yield* Effect.promise(async () => {
            try {
              for await (const event of cancelStream) {
                if (event.type === "delta") {
                  abortController.abort()
                }
              }
              return false
            } catch (err: any) {
              console.log("Caught cancellation signal:", err?.name, err?.message)
              return (
                err instanceof InferenceCancelledError ||
                err?.name === "InferenceCancelledError" ||
                err?.message?.includes("cancelled")
              )
            }
          })
          console.log("Cancellation verified:", cancelledCaught)
          expect(cancelledCaught).toBe(true)
        } finally {
          console.log("5. Unloading model and terminating process...")
          yield* supervisor.unloadModel()
          const postUnloadReport = yield* supervisor.getStatusReport()
          expect(postUnloadReport.status).toBe("stopped")
          expect(postUnloadReport.activeModelId).toBeUndefined()
          expect(postUnloadReport.port).toBeUndefined()

          // Verify PID is terminated
          if (pid) {
            let isAlive = false
            try {
              process.kill(pid, 0)
              isAlive = true
            } catch {
              isAlive = false
            }
            expect(isAlive).toBe(false)
            console.log("Process PID", pid, "confirmed terminated successfully!")
          }
        }
      })

      await Effect.runPromise(program.pipe(Effect.provide(appLayer)))
    },
    { timeout: 60_000 },
  )
})
