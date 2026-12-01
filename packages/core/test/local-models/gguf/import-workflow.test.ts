import { describe, expect, test, afterAll, beforeAll } from "bun:test"
import { mkdtempSync, writeFileSync, rmSync, renameSync, existsSync, realpathSync } from "node:fs"
import path from "node:path"
import os from "node:os"
import { Effect, Layer } from "effect"
import { Global } from "@opencode/util/global"
import { Database } from "../../../src/database/database.js"
import { LocalModelRegistry } from "../../../src/local-models/index.js"
import { createImportPreview } from "../../../src/local-models/gguf/preview.js"
import { GgufValueType } from "../../../src/local-models/gguf/types.js"
import { createSyntheticGgufBuffer } from "./fixture-generator.js"

function makeRegistryTestLayer(dataDir: string) {
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: dataDir }))
  const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
  return LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
}

describe("End-to-End GGUF Import Workflow", () => {
  let tempDir: string
  let modelPath: string

  beforeAll(() => {
    tempDir = mkdtempSync(path.join(os.tmpdir(), "openforge-m2-import-"))
    modelPath = path.join(tempDir, "Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf")

    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.name": { type: GgufValueType.STRING, value: "Qwen2.5-Coder-7B-Instruct" },
        "general.file_type": { type: GgufValueType.UINT32, value: 15 }, // Q4_K_M
        "general.parameter_count": { type: GgufValueType.UINT64, value: 7615616512n },
        "qwen2.context_length": { type: GgufValueType.UINT32, value: 32768 },
        "qwen2.block_count": { type: GgufValueType.UINT32, value: 28 },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "{% if tools %}<tool_call>{{ tool.name }}</tool_call>{% endif %}",
        },
      },
      tensors: [
        {
          name: "token_embd.weight",
          dimensions: [4n, 4n],
          type: 15,
          offset: 0n,
        },
      ],
    })

    writeFileSync(modelPath, buffer)
  })

  afterAll(() => {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // Ignored
    }
  })

  test("runs complete lifecycle from file inspection to registration and catalog sync", async () => {
    const testLayer = makeRegistryTestLayer(tempDir)

    const program = Effect.gen(function* () {
      const registry = yield* LocalModelRegistry.Service

      // 1. Inspect and preview file
      const preview = createImportPreview(modelPath, {
        existingModelChecker: (canon) => {
          let isDup = false
          let existingId: string | undefined
          Effect.runSync(
            registry.getByPath(canon).pipe(
              Effect.map((rec) => {
                isDup = true
                existingId = rec.id
              }),
              Effect.ignore,
            ),
          )
          return { isDuplicate: isDup, existingModelId: existingId }
        },
      })

      expect(preview.canonicalPath).toBe(realpathSync(modelPath))
      expect(preview.metadata.architecture.raw).toBe("qwen2")
      expect(preview.metadata.parameterCount.formatted).toBe("7.6B")
      expect(preview.metadata.quantization.tag).toBe("Q4_K_M")
      expect(preview.metadata.contextLength.native).toBe(32768)
      expect(preview.metadata.capabilities.toolCalling.status).toBe("detected")
      expect(preview.isDuplicate).toBe(false)
      expect(preview.recommendedRuntimeSettings.gpuLayers).toBe(29) // 28 blocks + 1

      // 2. Register into M1 LocalModelRegistry using preview metadata
      const registered = yield* registry.register({
        name: preview.suggestedName,
        filePath: preview.canonicalPath,
        fileSizeBytes: preview.fileSizeBytes,
        fileHash: preview.headerSha256,
        architecture: preview.metadata.architecture.raw,
        parameterCount: preview.metadata.parameterCount.formatted,
        quantization: preview.metadata.quantization.tag,
        contextLength: preview.metadata.contextLength.native,
        capabilities: {
          tools: preview.metadata.capabilities.toolCalling.status === "detected",
          vision: preview.metadata.capabilities.vision.status === "detected",
          reasoning: preview.metadata.capabilities.reasoning.status === "detected",
        },
        runtimeSettings: {
          gpuLayers: preview.recommendedRuntimeSettings.gpuLayers,
          customContextLimit: preview.recommendedRuntimeSettings.customContextLimit,
          temperature: preview.recommendedRuntimeSettings.temperature,
          threads: preview.recommendedRuntimeSettings.threads,
        },
      })

      expect(registered.id).toBeDefined()
      expect(registered.status).toBe("ready")
      expect(registered.name).toBe("Qwen2.5-Coder-7B-Instruct (Q4_K_M)")
      expect(registered.capabilities.tools).toBe(true)

      // 3. Confirm preview now detects it as duplicate
      const previewAfter = createImportPreview(modelPath, {
        existingModelChecker: (canon) => {
          let isDup = false
          let existingId: string | undefined
          Effect.runSync(
            registry.getByPath(canon).pipe(
              Effect.map((rec) => {
                isDup = true
                existingId = rec.id
              }),
              Effect.ignore,
            ),
          )
          return { isDuplicate: isDup, existingModelId: existingId }
        },
      })
      expect(previewAfter.isDuplicate).toBe(true)
      expect(previewAfter.existingModelId).toBe(registered.id)

      // 4. Duplicate registration attempt fails gracefully
      const dupExit = yield* registry
        .register({
          name: "Duplicate",
          filePath: modelPath,
          fileSizeBytes: preview.fileSizeBytes,
          architecture: "qwen2",
          parameterCount: "7.6B",
          quantization: "Q4_K_M",
          contextLength: 32768,
        })
        .pipe(Effect.exit)

      expect(dupExit._tag).toBe("Failure")

      // 5. Catalog sync runs cleanly
      yield* registry.syncWithCatalog()

      // 6. Availability check
      const availability1 = yield* registry.checkFileAvailability(registered.id)
      expect(availability1).toBe("ready")

      // 7. Move file on disk and verify missing state detection
      const movedPath = path.join(tempDir, "Moved-Model.gguf")
      renameSync(modelPath, movedPath)

      const availability2 = yield* registry.checkFileAvailability(registered.id)
      expect(availability2).toBe("missing")

      // 8. Relink model to new path
      const relinked = yield* registry.relinkPath(registered.id, movedPath)
      expect(relinked.status).toBe("ready")

      // 9. Remove model from registry and verify physical file is NOT deleted
      yield* registry.remove(registered.id)

      const remaining = yield* registry.list()
      expect(remaining.length).toBe(0)
      expect(existsSync(movedPath)).toBe(true) // Physical file preserved!
    })

    await Effect.runPromise(program.pipe(Effect.provide(testLayer)))
  })
})
