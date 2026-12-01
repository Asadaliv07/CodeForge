import { describe, expect, it, afterAll, beforeAll } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import http from "node:http"
import { Effect, Layer } from "effect"
import { Database } from "../../src/database/database.js"
import { KV } from "../../src/kv.js"
import { ExternalLocalProviderService, externalLocalProviderLayer } from "../../src/local-providers/index.js"
import { resolveEffectiveContextLength, projectToModelInfo } from "../../src/local-models/registry.js"
import { LocalModelSchema } from "../../src/local-models/schema.js"
import { resolveConfig as resolvePrunerConfig } from "../../src/session/tool-result-pruner.js"
import { ModelDownloadService } from "../../src/model-library/download.js"
import { ModelStorageService } from "../../src/model-library/storage.js"
import { ModelIntegrityService } from "../../src/model-library/integrity.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import { LocationServiceMap } from "../../src/location-service-map.js"
import { Plugin } from "../../src/plugin.js"
import { Location } from "../../src/location.js"
import { AbsolutePath } from "../../src/schema.js"
import { tmpdirScoped } from "../fixture/tmpdir.js"
import { AppNodeBuilder } from "../../src/effect/app-node-builder.js"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "../lib/effect.js"

describe("OpenForge Reliability Regressions & Runtime Repairs", () => {
  describe("ToolResultPruner constrained context scaling", () => {
    it("never throws emergencyThresholdChars < thresholdChars on tiny context windows", () => {
      for (const tokens of [1, 100, 512, 1024, 4096, 8192]) {
        const resolved = resolvePrunerConfig({ contextWindowTokens: tokens })
        expect(resolved.thresholdChars).toBeGreaterThanOrEqual(1024)
        expect(resolved.emergencyThresholdChars).toBeGreaterThanOrEqual(resolved.thresholdChars)
        expect(resolved.headChars + resolved.tailChars).toBeLessThan(resolved.thresholdChars)
      }
    })
  })

  describe("LocalModelRegistry effective context & catalog projection", () => {
    it("caps projected contextLength at 32768 matching llama-server runtime unless customContextLimit is set", () => {
      const baseRecord: LocalModelSchema.Record = {
        id: LocalModelSchema.ID.make("openforge-local/m-test1234"),
        name: "Qwen 3.5 9B",
        filePath: AbsolutePath.make("/tmp/qwen3.5.gguf"),
        fileSizeBytes: 5_000_000_000,
        format: "gguf",
        architecture: "qwen35",
        parameterCount: "9.0B",
        quantization: "Q4_K_M",
        contextLength: 262_144,
        capabilities: { tools: true, vision: false, reasoning: true },
        runtimeSettings: { gpuLayers: "auto" },
        status: "ready",
        timeCreated: Date.now(),
        timeUpdated: Date.now(),
      }

      expect(resolveEffectiveContextLength(baseRecord)).toBe(32_768)
      const projected = projectToModelInfo(baseRecord)
      expect(projected.limit.context).toBe(32_768)
      expect(projected.limit.output).toBe(4096)

      const customRecord: LocalModelSchema.Record = {
        ...baseRecord,
        runtimeSettings: { gpuLayers: "auto", customContextLimit: 8192 },
      }
      expect(resolveEffectiveContextLength(customRecord)).toBe(8192)
      expect(projectToModelInfo(customRecord).limit.context).toBe(8192)

      const smallRecord: LocalModelSchema.Record = {
        ...baseRecord,
        contextLength: 4096,
      }
      const smallProjected = projectToModelInfo(smallRecord)
      expect(smallProjected.limit.context).toBe(4096)
      expect(smallProjected.limit.output).toBe(4096)
    })
  })

  describe("ExternalLocalProviderService KV persistence across restarts", () => {
    it("persists custom endpoints, enabled state, customModelIds, and API keys via KV.Service", async () => {
      const persistLayer = AppNodeBuilder.build(LayerNode.group([Database.node, KV.node]))
      const program = Effect.gen(function* () {
        const kv = yield* KV.Service

        // Session 1: configure generic-local and persist
        yield* Effect.gen(function* () {
          const svc = yield* ExternalLocalProviderService
          yield* svc.configure({
            id: "generic-local" as any,
            endpoint: "http://127.0.0.1:8123/v1",
            enabled: true,
            apiKey: "secret-local-token",
            customModelIds: ["persisted-model-1"],
          })
          const stored = yield* svc.get("generic-local")
          expect(stored?.endpoint).toBe("http://127.0.0.1:8123/v1")
          expect(stored?.hasApiKey).toBe(true)
          expect(stored?.enabled).toBe(true)
        }).pipe(
          Effect.scoped,
          Effect.provide(externalLocalProviderLayer.pipe(Layer.provide(Layer.succeed(KV.Service, kv)))),
        )

        // Session 2: fresh ExternalLocalProviderService instance loads persisted configuration from KV
        yield* Effect.gen(function* () {
          const svc = yield* ExternalLocalProviderService
          const restored = yield* svc.get("generic-local")
          expect(restored?.endpoint).toBe("http://127.0.0.1:8123/v1")
          expect(restored?.enabled).toBe(true)
          expect(restored?.hasApiKey).toBe(true)
          expect(restored?.customModelIds).toEqual(["persisted-model-1"])
          expect(yield* svc.getApiKey("generic-local")).toBe("secret-local-token")
          expect(svc.isCustomized("generic-local")).toBe(true)
        }).pipe(
          Effect.scoped,
          Effect.provide(externalLocalProviderLayer.pipe(Layer.provide(Layer.succeed(KV.Service, kv)))),
        )
      })

      await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(persistLayer)))
    })
  })

  describe("ModelDownloadService Ollama pull delegation", () => {
    let mockOllama: http.Server
    let mockPort = 0
    let tmpDir: string
    const prevHost = process.env.OLLAMA_HOST

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-dl-test-"))
      mockOllama = http.createServer((req, res) => {
        if (req.method === "POST" && req.url === "/api/pull") {
          res.writeHead(200, { "Content-Type": "application/x-ndjson" })
          res.write('{"status":"pulling manifest"}\n')
          res.write('{"status":"downloading","total":1000,"completed":500}\n')
          res.write('{"status":"downloading","total":1000,"completed":1000}\n')
          res.write('{"status":"success"}\n')
          res.end()
          return
        }
        res.writeHead(404)
        res.end()
      })
      await new Promise<void>((resolve) => {
        mockOllama.listen(0, "127.0.0.1", () => {
          mockPort = (mockOllama.address() as any).port
          resolve()
        })
      })
    })

    afterAll(() => {
      mockOllama.close()
      if (prevHost === undefined) delete process.env.OLLAMA_HOST
      else process.env.OLLAMA_HOST = prevHost
      fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    it("pulls ollama:<tag> models via /api/pull NDJSON streaming instead of rejecting scheme", async () => {
      process.env.OLLAMA_HOST = `http://127.0.0.1:${mockPort}`
      const storage = new ModelStorageService()
      storage.setStorageDirectory(tmpDir)
      const dl = new ModelDownloadService(storage, new ModelIntegrityService())

      const job = await dl.startDownload({
        modelId: "qwen2.5-coder",
        modelName: "Qwen 2.5 Coder",
        source: "ollama",
        filename: "qwen2.5-coder:7b",
        downloadUrl: "ollama:qwen2.5-coder:7b",
        totalBytes: 1000,
      })

      for (let i = 0; i < 40; i++) {
        const current = dl.listJobs().find((j) => j.id === job.id)
        if (current?.status === "completed" || current?.status === "failed") break
        await new Promise((r) => setTimeout(r, 25))
      }

      const settled = dl.listJobs().find((j) => j.id === job.id)
      expect(settled?.status).toBe("completed")
      expect(settled?.downloadedBytes).toBe(1000)
    })

    it("reports clear failure when Ollama daemon is unreachable during pull", async () => {
      process.env.OLLAMA_HOST = "http://127.0.0.1:1"
      const storage = new ModelStorageService()
      storage.setStorageDirectory(tmpDir)
      const dl = new ModelDownloadService(storage, new ModelIntegrityService())

      const job = await dl.startDownload({
        modelId: "llama3.2",
        modelName: "Llama 3.2",
        source: "ollama",
        filename: "llama3.2:1b",
        downloadUrl: "ollama:llama3.2:1b",
        totalBytes: 1000,
      })

      for (let i = 0; i < 40; i++) {
        const current = dl.listJobs().find((j) => j.id === job.id)
        if (current?.status === "failed") break
        await new Promise((r) => setTimeout(r, 25))
      }

      const settled = dl.listJobs().find((j) => j.id === job.id)
      expect(settled?.status).toBe("failed")
      expect(settled?.errorMessage).toContain("Could not connect to Ollama")
    })
  })

  describe("Restored OpencodePlugin + Local Plugins inside PluginSupervisor", () => {
    const pluginTest = testEffect(PluginTestLayer)

    pluginTest.live("activates opencode.provider.opencode alongside openforge.provider.local and external-local", () =>
      Effect.gen(function* () {
        const directory = yield* tmpdirScoped("openforge-plugins-")
        const locations = yield* LocationServiceMap.Service
        const ids = yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          return (yield* plugins.list()).map((p) => ({ id: p.id, status: p.state.status }))
        }).pipe(
          Effect.scoped,
          Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(directory.path) }))),
        )

        expect(ids).toContainEqual({ id: Plugin.ID.make("opencode.provider.opencode"), status: "active" })
        expect(ids).toContainEqual({ id: Plugin.ID.make("openforge.provider.local"), status: "active" })
        expect(ids).toContainEqual({ id: Plugin.ID.make("openforge.provider.external-local"), status: "active" })
      }),
    )
  })
})
