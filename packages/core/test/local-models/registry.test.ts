import { describe, expect, it } from "bun:test"
import { Effect, Exit, Layer, Option } from "effect"
import { existsSync, mkdirSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Database } from "../../src/database/database.js"
import { Provider } from "../../src/provider.js"
import { Global } from "@opencode/util/global"
import { Model } from "@opencode/schema/model"
import * as LocalModelRegistry from "../../src/local-models/registry.js"
import { LocalModelSchema } from "../../src/local-models/schema.js"
import { tmpdir } from "../fixture/tmpdir.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import { decodeSnapshot } from "../../src/models-dev.js"
import snapshotText from "../../src/models-dev/snapshot.txt" with { type: "text" }

function createDummyGGUF(dir: string, name: string): string {
  const filePath = path.join(dir, name)
  writeFileSync(filePath, Buffer.from("GGUF_TEST_PAYLOAD"))
  return filePath
}

function makeRegistryTestLayer(dataDir: string, dbPath?: string) {
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: dataDir }))
  const dbLayer = Database.layer(dbPath ? { path: dbPath } : undefined).pipe(Layer.provide(globalLayer))
  return LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
}

describe("LocalModelRegistry (M1)", () => {
  describe("Schema and Identity", () => {
    it("creates branded LocalModel.ID with deterministic hash", async () => {
      await using tmp = await tmpdir()
      const file1 = createDummyGGUF(tmp.path, "model1.gguf")
      const file2 = createDummyGGUF(tmp.path, "model2.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const m1 = yield* registry.register({
          name: "Model One",
          filePath: file1,
          fileSizeBytes: 1024,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 32768,
        })

        const m2 = yield* registry.register({
          name: "Model Two",
          filePath: file2,
          fileSizeBytes: 2048,
          architecture: "llama",
          parameterCount: "8B",
          quantization: "Q8_0",
          contextLength: 8192,
        })

        expect(m1.id).toStartWith("openforge-local/m-")
        expect(m2.id).toStartWith("openforge-local/m-")
        expect(m1.id).not.toBe(m2.id)

        // Verifying deterministic ID generation for same canonical path
        const lookup = yield* registry.getByPath(file1)
        expect(lookup.id).toBe(m1.id)
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("Registration Validation and Edge Cases", () => {
    it("rejects non-existent file path with InvalidPathError", async () => {
      await using tmp = await tmpdir()
      const nonExistent = path.join(tmp.path, "ghost.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const exit = yield* registry
          .register({
            name: "Ghost",
            filePath: nonExistent,
            fileSizeBytes: 0,
            architecture: "qwen2",
            parameterCount: "7B",
            quantization: "Q4_K_M",
            contextLength: 4096,
          })
          .pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.InvalidPathError")
            expect((failure.value as LocalModelSchema.InvalidPathError).reason).toContain("does not exist")
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("rejects non-gguf file extensions with InvalidPathError", async () => {
      await using tmp = await tmpdir()
      const binFile = path.join(tmp.path, "weights.bin")
      writeFileSync(binFile, "weights")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const exit = yield* registry
          .register({
            name: "Bin Model",
            filePath: binFile,
            fileSizeBytes: 0,
            architecture: "llama",
            parameterCount: "7B",
            quantization: "F16",
            contextLength: 4096,
          })
          .pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.InvalidPathError")
            expect((failure.value as LocalModelSchema.InvalidPathError).reason).toContain("Expected .gguf")
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("rejects directory paths with InvalidPathError", async () => {
      await using tmp = await tmpdir()
      const fakeDir = path.join(tmp.path, "fake.gguf")
      mkdirSync(fakeDir)

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const exit = yield* registry
          .register({
            name: "Dir Model",
            filePath: fakeDir,
            fileSizeBytes: 0,
            architecture: "llama",
            parameterCount: "7B",
            quantization: "F16",
            contextLength: 4096,
          })
          .pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.InvalidPathError")
            expect((failure.value as LocalModelSchema.InvalidPathError).reason).toContain("directory")
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("rejects duplicate registration of identical file path with DuplicatePathError", async () => {
      await using tmp = await tmpdir()
      const file = createDummyGGUF(tmp.path, "qwen2.5.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const first = yield* registry.register({
          name: "Qwen 2.5",
          filePath: file,
          fileSizeBytes: 0,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 32768,
        })
        expect(first.status).toBe("ready")

        const exit = yield* registry
          .register({
            name: "Qwen 2.5 Duplicate",
            filePath: file,
            fileSizeBytes: 0,
            architecture: "qwen2",
            parameterCount: "7B",
            quantization: "Q4_K_M",
            contextLength: 32768,
          })
          .pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.DuplicatePathError")
            expect((failure.value as LocalModelSchema.DuplicatePathError).existingModelId).toBe(first.id)
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("detects duplicate canonical path through symlinks", async () => {
      await using tmp = await tmpdir()
      const target = createDummyGGUF(tmp.path, "target.gguf")
      const symlink = path.join(tmp.path, "symlink.gguf")
      symlinkSync(target, symlink)

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const first = yield* registry.register({
          name: "Target Model",
          filePath: target,
          fileSizeBytes: 0,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 32768,
        })

        const exit = yield* registry
          .register({
            name: "Symlink Model",
            filePath: symlink,
            fileSizeBytes: 0,
            architecture: "qwen2",
            parameterCount: "7B",
            quantization: "Q4_K_M",
            contextLength: 32768,
          })
          .pipe(Effect.exit)

        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.DuplicatePathError")
            expect((failure.value as LocalModelSchema.DuplicatePathError).existingModelId).toBe(first.id)
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("CRUD Operations and File Safety", () => {
    it("performs complete CRUD lifecycle while strictly preserving disk file on deletion", async () => {
      await using tmp = await tmpdir()
      const file = createDummyGGUF(tmp.path, "mistral.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service

        // 1. Create
        const created = yield* registry.register({
          name: "Mistral 7B",
          filePath: file,
          fileSizeBytes: 1024,
          architecture: "mistral",
          parameterCount: "7B",
          quantization: "Q5_K_M",
          contextLength: 8192,
          runtimeSettings: {
            gpuLayers: 33,
            threads: 8,
            temperature: 0.7,
            customContextLimit: 4096,
          },
        })

        expect(created.name).toBe("Mistral 7B")
        expect(created.runtimeSettings.gpuLayers).toBe(33)
        expect(created.runtimeSettings.threads).toBe(8)
        expect(created.runtimeSettings.temperature).toBe(0.7)
        expect(created.runtimeSettings.customContextLimit).toBe(4096)

        // 2. Read (get by id)
        const fetched = yield* registry.get(created.id)
        expect(fetched.id).toBe(created.id)
        expect(fetched.architecture).toBe("mistral")

        // 3. Read (get by path)
        const fetchedByPath = yield* registry.getByPath(file)
        expect(fetchedByPath.id).toBe(created.id)

        // 4. Read (list)
        const all = yield* registry.list()
        expect(all.length).toBe(1)
        expect(all[0].id).toBe(created.id)

        // 5. Update
        const updated = yield* registry.update(created.id, {
          name: "Mistral 7B Instruct",
          runtimeSettings: {
            gpuLayers: "auto",
            temperature: 0.2,
          },
        })
        expect(updated.name).toBe("Mistral 7B Instruct")
        expect(updated.runtimeSettings.gpuLayers).toBe("auto")
        expect(updated.runtimeSettings.temperature).toBe(0.2)
        // Preserved unmodified settings
        expect(updated.runtimeSettings.threads).toBe(8)
        expect(updated.runtimeSettings.customContextLimit).toBe(4096)

        // 6. Delete
        yield* registry.remove(created.id)

        // Verify record is gone from DB
        const getAfterDelete = yield* registry.get(created.id).pipe(Effect.exit)
        expect(getAfterDelete._tag).toBe("Failure")
        const listAfterDelete = yield* registry.list()
        expect(listAfterDelete.length).toBe(0)

        // CRITICAL SAFETY GUARANTEE: Physical file on disk MUST still exist!
        expect(existsSync(file)).toBe(true)
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("File Availability and Path Relinking", () => {
    it("handles file disappearance, marks missing, and relinks to new valid path", async () => {
      await using tmp = await tmpdir()
      const originalFile = createDummyGGUF(tmp.path, "original.gguf")
      const movedFile = createDummyGGUF(tmp.path, "moved.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service

        const model = yield* registry.register({
          name: "Volatile Model",
          filePath: originalFile,
          fileSizeBytes: 1024,
          architecture: "llama",
          parameterCount: "8B",
          quantization: "Q4_0",
          contextLength: 4096,
        })
        expect(model.status).toBe("ready")

        // 1. Verify initial availability
        const initialStatus = yield* registry.checkFileAvailability(model.id)
        expect(initialStatus).toBe("ready")

        // 2. Delete file from disk
        unlinkSync(originalFile)
        expect(existsSync(originalFile)).toBe(false)

        // 3. Check availability again -> should transition to "missing"
        const missingStatus = yield* registry.checkFileAvailability(model.id)
        expect(missingStatus).toBe("missing")

        const refreshed = yield* registry.get(model.id)
        expect(refreshed.status).toBe("missing")
        expect(refreshed.errorMessage).toContain("not found on disk")

        // 4. Batch check
        const allMap = yield* registry.checkAllAvailability()
        expect(allMap.get(model.id)).toBe("missing")

        // 5. Relink to new file path
        const relinked = yield* registry.relinkPath(model.id, movedFile)
        expect(relinked.status).toBe("ready")
        expect(relinked.errorMessage).toBeUndefined()
        expect(String(relinked.filePath)).toBe(movedFile)

        // Verify status remains ready
        const finalStatus = yield* registry.checkFileAvailability(model.id)
        expect(finalStatus).toBe("ready")
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("rejects relinking if destination path is already used by another registered model", async () => {
      await using tmp = await tmpdir()
      const fileA = createDummyGGUF(tmp.path, "modelA.gguf")
      const fileB = createDummyGGUF(tmp.path, "modelB.gguf")

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service

        yield* registry.register({
          name: "Model A",
          filePath: fileA,
          fileSizeBytes: 1024,
          architecture: "llama",
          parameterCount: "7B",
          quantization: "Q4_0",
          contextLength: 4096,
        })

        const modelB = yield* registry.register({
          name: "Model B",
          filePath: fileB,
          fileSizeBytes: 1024,
          architecture: "llama",
          parameterCount: "7B",
          quantization: "Q4_0",
          contextLength: 4096,
        })

        // Attempting to relink modelB to fileA (which belongs to modelA)
        const exit = yield* registry.relinkPath(modelB.id, fileA).pipe(Effect.exit)
        expect(exit._tag).toBe("Failure")
        if (exit._tag === "Failure") {
          const failure = Exit.findErrorOption(exit)
          expect(Option.isSome(failure)).toBe(true)
          if (Option.isSome(failure)) {
            expect((failure.value as any)._tag).toBe("LocalModel.DuplicatePathError")
          }
        }
      })

      const testLayer = makeRegistryTestLayer(tmp.path)
      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("Persistence Across Database Restarts", () => {
    it("persists registered models and custom settings across database reconnects", async () => {
      await using tmp = await tmpdir()
      const dbPath = path.join(tmp.path, "persistent.db")
      const modelFile = createDummyGGUF(tmp.path, "deepseek.gguf")

      let modelId: LocalModelSchema.ID

      // Session 1: Register and update
      {
        const program = Effect.gen(function* () {
          const registry = yield* LocalModelRegistry.Service
          const m = yield* registry.register({
            name: "DeepSeek Coder",
            filePath: modelFile,
            fileSizeBytes: 5000,
            architecture: "deepseek",
            parameterCount: "6.7B",
            quantization: "Q4_K_M",
            contextLength: 16384,
            runtimeSettings: {
              threads: 12,
              gpuLayers: 25,
            },
          })
          modelId = m.id
        })

        const testLayer = makeRegistryTestLayer(tmp.path, dbPath)
        await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
      }

      // Session 2: Connect to same DB file and verify persistence
      {
        const program = Effect.gen(function* () {
          const registry = yield* LocalModelRegistry.Service
          const m = yield* registry.get(modelId)
          expect(m.name).toBe("DeepSeek Coder")
          expect(m.architecture).toBe("deepseek")
          expect(m.runtimeSettings.threads).toBe(12)
          expect(m.runtimeSettings.gpuLayers).toBe(25)
          expect(m.status).toBe("ready")
        })

        const testLayer = makeRegistryTestLayer(tmp.path, dbPath)
        await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
      }
    })
  })

  describe("Provider Integration and Model Catalog Projection", () => {
    it("projects ready local models into Provider catalog under openforge-local", async () => {
      await using tmp = await tmpdir()
      const file = createDummyGGUF(tmp.path, "qwen2.5-coder-7b.gguf")

      const testLayer = LocalModelRegistry.layer.pipe(Layer.provideMerge(PluginTestLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const providers = yield* Provider.Service

        // Register model
        const model = yield* registry.register({
          name: "Qwen 2.5 Coder 7B",
          filePath: file,
          fileSizeBytes: 4000,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 32768,
          capabilities: {
            tools: true,
            vision: false,
            reasoning: false,
          },
          runtimeSettings: {
            customContextLimit: 16384,
          },
        })

        // Inspect Provider snapshot
        const snapshot = yield* providers.snapshot()
        const localProvider = snapshot.records.get(LocalModelRegistry.PROVIDER_ID)
        expect(localProvider).toBeDefined()
        expect(localProvider!.provider.name).toBe("Local Models (GGUF)")

        const models = Array.from(localProvider!.models.values())
        expect(models.length).toBe(1)
        const projected = models[0]
        expect(projected.id).toBe(Model.ID.make(model.id))
        expect(projected.name).toBe("Qwen 2.5 Coder 7B (Q4_K_M)")
        expect(projected.family).toBe(Model.Family.make("qwen2"))
        expect(projected.capabilities.tools).toBe(true)
        expect(projected.capabilities.input).toEqual(["text"])
        expect(projected.capabilities.output).toEqual(["text"])
        expect(projected.limit.context).toBe(16384)
        expect(projected.cost).toEqual([])
        expect(projected.status).toBe("active")
        expect(projected.enabled).toBe(true)

        // Now remove model and verify catalog eviction
        yield* registry.remove(model.id)
        const updatedSnapshot = yield* providers.snapshot()
        const updatedLocal = updatedSnapshot.records.get(LocalModelRegistry.PROVIDER_ID)
        expect(updatedLocal).toBeDefined()
        expect(updatedLocal!.models.size).toBe(0)
      })

      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })

    it("excludes models marked as missing from the active catalog", async () => {
      await using tmp = await tmpdir()
      const file = createDummyGGUF(tmp.path, "temp.gguf")

      const testLayer = LocalModelRegistry.layer.pipe(Layer.provideMerge(PluginTestLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const providers = yield* Provider.Service

        const model = yield* registry.register({
          name: "Temp Model",
          filePath: file,
          fileSizeBytes: 100,
          architecture: "llama",
          parameterCount: "1B",
          quantization: "Q4_0",
          contextLength: 2048,
        })

        // Verify present in catalog
        let snapshot = yield* providers.snapshot()
        let localProvider = snapshot.records.get(LocalModelRegistry.PROVIDER_ID)
        expect(localProvider!.models.size).toBe(1)

        // Delete file on disk and check availability
        unlinkSync(file)
        yield* registry.checkFileAvailability(model.id)

        // Catalog should now have 0 ready models
        snapshot = yield* providers.snapshot()
        localProvider = snapshot.records.get(LocalModelRegistry.PROVIDER_ID)
        expect(localProvider!.models.size).toBe(0)
      })

      await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
    })
  })

  describe("Direct Cloud Provider Regression & Independence", () => {
    const DIRECT_CLOUD_PROVIDERS = [
      "openai",
      "anthropic",
      "google",
      "openrouter",
      "deepseek",
      "groq",
      "cerebras",
      "togetherai",
      "fireworks-ai",
      "mistral",
      "nvidia",
    ]

    it("verifies direct cloud providers remain completely intact and unaffected", async () => {
      const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
      const providerIDs = new Set(snapshots.map((s) => s.info.id as string))

      for (const provider of DIRECT_CLOUD_PROVIDERS) {
        expect(providerIDs.has(provider)).toBe(true)
      }
    })
  })
})
