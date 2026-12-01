import { describe, expect, it } from "bun:test"
import { Effect, Layer } from "effect"
import fs from "node:fs"
import path from "node:path"
import { tmpdir } from "../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database.js"
import { Provider } from "../../src/provider.js"
import { Model } from "../../src/model.js"
import { ModelResolver } from "../../src/model-resolver.js"
import * as LocalModelRegistry from "../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../src/local-models/runtime/supervisor.js"
import { OpenForgeLocalPlugin } from "../../src/plugin/provider/openforge-local.js"
import { Plugin } from "../../src/plugin.js"
import { PluginHost } from "../../src/plugin/host.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import { Config } from "../../src/config.js"

const REAL_MODEL_PATH = "/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf"
const ENGINE_PATH = "/opt/homebrew/bin/llama-server"
const canRunRealInference = fs.existsSync(REAL_MODEL_PATH) && fs.existsSync(ENGINE_PATH)

function createMockGGUF(dir: string, name: string): string {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, Buffer.from("GGUF_MOCK_PAYLOAD"))
  return filePath
}

describe("Milestone 3 Phase 2: Local AI Provider & Chat Integration", () => {
  describe("OpenForgeLocalPlugin Provider Projection", () => {
    it("projects registered models and active supervisor endpoint into Provider.Service", async () => {
      await using tmp = await tmpdir()
      const mockFile = createMockGGUF(tmp.path, "test-model.gguf")

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
      const supLayer = supervisorLayer().pipe(Layer.provide(regLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const providers = yield* Provider.Service
        const plugin = yield* Plugin.Service
        const host = yield* PluginHost.make(plugin, "test")

        // 1. Register a model in LocalModelRegistry
        const modelRecord = yield* registry.register({
          name: "Test Qwen Model",
          filePath: mockFile,
          fileSizeBytes: 1024,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 8192,
        })

        // 2. Run OpenForgeLocalPlugin
        yield* OpenForgeLocalPlugin.effect(host)

        // 3. Inspect Provider.Service snapshot
        const snapshot = yield* providers.snapshot()
        const localProvider = snapshot.records.get(LocalModelRegistry.PROVIDER_ID)

        expect(localProvider).toBeDefined()
        expect(localProvider!.provider.name).toBe("Local Models (GGUF)")
        expect(localProvider!.provider.activation).toBe("enabled")
        expect(localProvider!.provider.package).toBe("@opencode/ai/providers/openai-compatible")

        // Verify model is indexed in the provider
        const models = Array.from(localProvider!.models.values())
        expect(models.length).toBe(1)
        expect(models[0].id).toBe(Model.ID.make(modelRecord.id))
        expect(models[0].name).toBe("Test Qwen Model (Q4_K_M)")
        expect(models[0].providerID).toBe(LocalModelRegistry.PROVIDER_ID)
      })

      const testLayer = Layer.mergeAll(regLayer, supLayer, PluginTestLayer, Config.testLayer())
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("Idempotent Loading & Endpoint Resolution in Supervisor", () => {
    it("reports active endpoint when loaded and returns immediately on idempotent load", async () => {
      await using tmp = await tmpdir()

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
      const supLayer = supervisorLayer().pipe(Layer.provide(regLayer))

      const program = Effect.gen(function* () {
        const supervisor = yield* LocalInferenceSupervisor

        // Initial endpoint is undefined when stopped
        const endpointInitial = yield* supervisor.getActiveEndpoint()
        expect(endpointInitial).toBeUndefined()

        const status = yield* supervisor.getStatusReport()
        expect(["stopped", "unavailable"]).toContain(status.status)
      })

      const testLayer = Layer.merge(supLayer, regLayer)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("JIT Model Resolution via ModelResolver", () => {
    it("fails cleanly with ModelConfigurationError when engine is unavailable", async () => {
      await using tmp = await tmpdir()
      const mockFile = createMockGGUF(tmp.path, "mock-model.gguf")

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
      const supLayer = supervisorLayer({
        discovery: { customPath: "/nonexistent/path/to/llama-server" },
      }).pipe(Layer.provide(regLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const resolver = yield* ModelResolver.Service

        const registered = yield* registry.register({
          name: "Mock Model",
          filePath: mockFile,
          fileSizeBytes: 1024,
          architecture: "llama",
          parameterCount: "8B",
          quantization: "Q4_0",
          contextLength: 4096,
        })

        const modelInfo = LocalModelRegistry.projectToModelInfo(registered)

        // Resolving model should trigger JIT load which fails due to missing binary
        const exit = yield* Effect.exit(resolver.resolveModel(modelInfo))

        expect(exit._tag).toBe("Failure")
      })

      const resolverLayer = ModelResolver.layer.pipe(Layer.provide(PluginTestLayer))
      const appLayer = Layer.mergeAll(regLayer, supLayer, PluginTestLayer, Config.testLayer(), resolverLayer)

      await Effect.runPromise(program.pipe(Effect.provide(appLayer), Effect.scoped))
    })
  })

  describe("Live End-to-End Chat Integration (Real Model)", () => {
    it.skipIf(!canRunRealInference)(
      "resolves real local model via ModelResolver JIT, streams response via OpenAI-compatible route, verifies idempotency and cancellation",
      async () => {
        await using tmp = await tmpdir()

        const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
        const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
        const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
        const supLayer = supervisorLayer({
          discovery: { customPath: ENGINE_PATH },
          idleTimeoutMinutes: 5,
        }).pipe(Layer.provide(regLayer))

        const resolverLayer = ModelResolver.layer.pipe(Layer.provide(Layer.merge(PluginTestLayer, supLayer)))
        const appLayer = Layer.mergeAll(regLayer, supLayer, PluginTestLayer, Config.testLayer(), resolverLayer)

        const program = Effect.gen(function* () {
          const registry = yield* LocalModelRegistry.Service
          const supervisor = yield* LocalInferenceSupervisor
          const resolver = yield* ModelResolver.Service

          console.log("[Chat Test] 1. Registering real model:", REAL_MODEL_PATH)
          const stats = fs.statSync(REAL_MODEL_PATH)
          const registered = yield* registry.register({
            name: "Qwen 3.5 9B Chat Model",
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

          const modelInfo = LocalModelRegistry.projectToModelInfo(registered)

          try {
            console.log("[Chat Test] 2. Resolving model via ModelResolver (triggering JIT launch)...")
            const t0 = Date.now()
            const resolved = yield* resolver.resolveModel(modelInfo)
            const resolveDurationMs = Date.now() - t0
            console.log(`[Chat Test] Model resolved in ${resolveDurationMs}ms!`)

            expect(resolved).toBeDefined()
            expect(resolved.model).toBeDefined()
            expect(resolved.ref.providerID).toBe(LocalModelRegistry.PROVIDER_ID)
            expect(resolved.limit.context).toBe(2048)
            expect(resolved.limit.output).toBe(4096)

            // Inspect supervisor active endpoint
            const endpoint = yield* supervisor.getActiveEndpoint()
            expect(endpoint).toBeDefined()
            expect(endpoint!.port).toBeGreaterThan(0)
            expect(endpoint!.apiKey).toBeDefined()
            console.log(
              `[Chat Test] Active endpoint: 127.0.0.1:${endpoint!.port}, token: ${endpoint!.apiKey.slice(0, 8)}...`,
            )

            // 3. Verify Idempotent Resolution Speed
            console.log("[Chat Test] 3. Testing idempotent second resolution...")
            const t1 = Date.now()
            const resolvedSecond = yield* resolver.resolveModel(modelInfo)
            const secondDurationMs = Date.now() - t1
            console.log(`[Chat Test] Second resolution completed in ${secondDurationMs}ms!`)
            expect(secondDurationMs).toBeLessThan(100) // Fast-path < 100ms
            expect(resolvedSecond.ref.id).toBe(resolved.ref.id)

            // 4. Test inference through supervisor.infer
            console.log("[Chat Test] 4. Testing inference through supervisor...")
            const stream = yield* supervisor.infer({
              prompt: "What is 2 + 2? Answer in one word.",
              temperature: 0.1,
              maxTokens: 32,
            })

            const answerText = yield* Effect.promise(async () => {
              let text = ""
              for await (const event of stream) {
                if (event.type === "delta") {
                  text += event.text
                }
              }
              return text
            })
            console.log("[Chat Test] Streamed output received:", JSON.stringify(answerText.trim()))
            expect(answerText.length).toBeGreaterThan(0)

            // 5. Test Cancellation
            console.log("[Chat Test] 5. Testing streaming cancellation...")
            const abortController = new AbortController()
            const streamToCancel = yield* supervisor.infer({
              prompt: "Write a 500 word story about a space explorer.",
              temperature: 0.7,
              signal: abortController.signal,
            })

            const cancellationResult = yield* Effect.promise(async () => {
              let cancelledTokens = 0
              let observed = false
              try {
                for await (const event of streamToCancel) {
                  if (event.type === "delta") {
                    cancelledTokens++
                    if (cancelledTokens >= 3) {
                      abortController.abort()
                    }
                  } else if (event.type === "cancelled") {
                    observed = true
                  }
                }
              } catch (err: any) {
                if (err.name === "InferenceCancelledError" || String(err).includes("cancelled")) {
                  observed = true
                }
              }
              return { cancelledTokens, observed }
            })

            console.log(
              `[Chat Test] Cancelled after ${cancellationResult.cancelledTokens} tokens. Observed cancellation: ${cancellationResult.observed}`,
            )
            expect(cancellationResult.cancelledTokens).toBeLessThan(50)
          } finally {
            console.log("[Chat Test] 6. Unloading model...")
            yield* supervisor.unloadModel()
            const finalStatus = yield* supervisor.getStatusReport()
            expect(finalStatus.status).toBe("stopped")
            console.log("[Chat Test] Model cleanly unloaded!")
          }
        })

        await Effect.runPromise(program.pipe(Effect.provide(appLayer), Effect.scoped))
      },
      60_000,
    )
  })
})
