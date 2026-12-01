import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"
import { createSyntheticGgufBuffer } from "../../core/test/local-models/gguf/fixture-generator"
import { GgufValueType } from "../../core/src/local-models/gguf/types"

it.live("handles complete local-model HTTP API lifecycle", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-local-model-test-")))
    const modelFilePath = path.join(tmp.path, "test-qwen-7b.gguf")

    // Create a synthetic valid GGUF file
    const ggufBuffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.name": { type: GgufValueType.STRING, value: "Qwen 2.5 7B Instruct" },
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.file_type": { type: GgufValueType.UINT32, value: 15 }, // Q4_K_M
        "qwen2.context_length": { type: GgufValueType.UINT32, value: 32768 },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value:
            "{% for message in messages %}<|im_start|>{{ message.role }}\n<tool_call>{{ message.content }}</tool_call><|im_end|>{% endfor %}",
        },
      },
      tensors: [{ name: "token_embd.weight", dimensions: [4n, 4n], type: 0, offset: 0n }],
    })
    yield* Effect.promise(() => fs.writeFile(modelFilePath, ggufBuffer))

    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    // 1. POST /api/local-model/preview
    const previewRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filePath: modelFilePath }),
      }),
    )
    expect(previewRes.status).toBe(200)
    const previewBody: any = yield* Effect.promise(() => previewRes.json())
    expect(previewBody.format).toBe("gguf")
    expect(previewBody.metadata.architecture.raw).toBe("qwen2")
    expect(previewBody.metadata.quantization.tag).toBe("Q4_K_M")
    expect(previewBody.metadata.contextLength.native).toBe(32768)
    expect(previewBody.metadata.capabilities.toolCalling.status).toBe("detected")
    expect(previewBody.isDuplicate).toBe(false)

    // 2. POST /api/local-model/register
    const registerRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Qwen 2.5 7B Custom",
          filePath: previewBody.canonicalPath,
          fileSizeBytes: previewBody.fileSizeBytes,
          fileHash: previewBody.headerSha256,
          architecture: previewBody.metadata.architecture.raw,
          parameterCount: previewBody.metadata.parameterCount.formatted,
          quantization: previewBody.metadata.quantization.tag,
          contextLength: previewBody.metadata.contextLength.native,
          capabilities: { tools: true, vision: false, reasoning: false },
          runtimeSettings: { gpuLayers: "auto", customContextLimit: 8192 },
        }),
      }),
    )
    expect(registerRes.status).toBe(200)
    const registered: any = yield* Effect.promise(() => registerRes.json())
    expect(registered.name).toBe("Qwen 2.5 7B Custom")
    expect(registered.status).toBe("ready")
    expect(registered.id).toMatch(/^openforge-local\/m-[a-f0-9]+$/)

    // 3. GET /api/local-model (list)
    const listRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model", { method: "GET" }),
    )
    expect(listRes.status).toBe(200)
    const listBody: any = yield* Effect.promise(() => listRes.json())
    expect(Array.isArray(listBody)).toBe(true)
    expect(listBody.length).toBe(1)
    expect(listBody[0].id).toBe(registered.id)
    expect(listBody[0].quantization).toBe("Q4_K_M")

    // 4. GET /api/local-model/:id/availability
    const availRes = yield* Effect.promise(() =>
      server.fetch(`http://openforge.local/api/local-model/${encodeURIComponent(registered.id)}/availability`, {
        method: "GET",
      }),
    )
    expect(availRes.status).toBe(200)
    const availBody: any = yield* Effect.promise(() => availRes.json())
    expect(availBody).toBe("ready")

    // 5. POST /api/local-model/:id/relink
    const movedFilePath = path.join(tmp.path, "qwen-moved.gguf")
    yield* Effect.promise(() => fs.rename(modelFilePath, movedFilePath))

    const relinkRes = yield* Effect.promise(() =>
      server.fetch(`http://openforge.local/api/local-model/${encodeURIComponent(registered.id)}/relink`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newFilePath: movedFilePath }),
      }),
    )
    expect(relinkRes.status).toBe(200)
    const relinked: any = yield* Effect.promise(() => relinkRes.json())
    expect(relinked.status).toBe("ready")

    // 6. DELETE /api/local-model/:id
    const deleteRes = yield* Effect.promise(() =>
      server.fetch(`http://openforge.local/api/local-model/${encodeURIComponent(registered.id)}`, { method: "DELETE" }),
    )
    expect(deleteRes.status).toBe(204)

    // Verify removed from registry
    const listAfterDelete = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model", { method: "GET" }),
    )
    const afterBody: any = yield* Effect.promise(() => listAfterDelete.json())
    expect(afterBody.length).toBe(0)

    // Verify physical file was NOT deleted
    const fileStillExists = yield* Effect.promise(() =>
      fs
        .stat(movedFilePath)
        .then(() => true)
        .catch(() => false),
    )
    expect(fileStillExists).toBe(true)

    // 7. GET /api/local-model/runtime/status
    const runtimeStatusRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/runtime/status", { method: "GET" }),
    )
    expect(runtimeStatusRes.status).toBe(200)
    const runtimeStatusBody: any = yield* Effect.promise(() => runtimeStatusRes.json())
    expect(["stopped", "unavailable", "loaded"]).toContain(runtimeStatusBody.status)
    expect(runtimeStatusBody.engine).toBeDefined()
    expect(runtimeStatusBody.hardware).toBeDefined()

    // 8. POST /api/local-model/runtime/unload
    const unloadRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/runtime/unload", { method: "POST" }),
    )
    expect([200, 204]).toContain(unloadRes.status)

    // 9. POST /api/local-model/runtime/load with non-existent model (returns 503 if not found)
    const loadFailRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/runtime/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: "openforge-local/m-0000000000000000" }),
      }),
    )
    expect(loadFailRes.status).toBe(503)

    // 10. POST /api/local-model/runtime/infer with no loaded model
    const inferFailRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/local-model/runtime/infer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Hello test" }),
      }),
    )
    expect(inferFailRes.status).toBe(503)
  }),
)
