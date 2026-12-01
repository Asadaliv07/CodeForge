import { expect } from "bun:test"
import { Effect } from "effect"
import path from "node:path"
import fs from "node:fs/promises"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("handles complete model-library HTTP API lifecycle", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-model-lib-server-test-")))

    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    // 1. POST /api/model-library/search
    const searchRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "qwen", limit: 5 }),
      }),
    )
    expect(searchRes.status).toBe(200)
    const searchBody: any = yield* Effect.promise(() => searchRes.json())
    expect(searchBody.models.length).toBeGreaterThan(0)
    const firstModel = searchBody.models[0]
    expect(firstModel.id).toBeDefined()

    // 2. POST /api/model-library/detail
    const detailRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/detail", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: firstModel.source, modelId: firstModel.id }),
      }),
    )
    expect(detailRes.status).toBe(200)
    const detailBody: any = yield* Effect.promise(() => detailRes.json())
    expect(detailBody.summary.id).toBe(firstModel.id)
    expect(detailBody.summary.variants.length).toBeGreaterThan(0)

    // 3. POST /api/model-library/compatibility
    const compatRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/compatibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileSizeBytes: 4_500_000_000,
          parameterCount: "7B",
          contextLength: 4096,
        }),
      }),
    )
    expect(compatRes.status).toBe(200)
    const compatBody: any = yield* Effect.promise(() => compatRes.json())
    expect(compatBody.tier).toBeDefined()
    expect(compatBody.totalEstimatedBytes).toBeGreaterThan(4_000_000_000)

    // 4. GET /api/model-library/storage
    const storageRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/storage"),
    )
    expect(storageRes.status).toBe(200)
    const storageBody: any = yield* Effect.promise(() => storageRes.json())
    expect(storageBody.storagePath).toBeDefined()
    expect(storageBody.totalSpaceBytes).toBeGreaterThan(0)

    // 5. POST /api/model-library/storage (update directory)
    const newStorageDir = path.join(tmp.path, "openforge-custom-models")
    const updateStorageRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/storage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: newStorageDir }),
      }),
    )
    expect(updateStorageRes.status).toBe(200)
    const updateBody: any = yield* Effect.promise(() => updateStorageRes.json())
    expect(updateBody.storagePath).toBe(newStorageDir)

    // 6. GET /api/model-library/downloads
    const downloadsRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/downloads"),
    )
    expect(downloadsRes.status).toBe(200)
    const downloadsBody: any = yield* Effect.promise(() => downloadsRes.json())
    expect(Array.isArray(downloadsBody)).toBe(true)

    // 7. GET /api/model-library/downloaded-files
    const mockFile = path.join(newStorageDir, "server-test-model.gguf")
    yield* Effect.promise(() => fs.writeFile(mockFile, Buffer.from("GGUF mock binary")))

    const filesRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/downloaded-files"),
    )
    expect(filesRes.status).toBe(200)
    const filesBody: any = yield* Effect.promise(() => filesRes.json())
    expect(Array.isArray(filesBody)).toBe(true)
    const foundFile = filesBody.find((f: any) => f.filename === "server-test-model.gguf")
    expect(foundFile).toBeDefined()

    // 8. POST /api/model-library/delete-file (safely delete model file)
    const deleteRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/model-library/delete-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "server-test-model.gguf" }),
      }),
    )
    expect(deleteRes.status).toBe(200)
    const deleteBody: any = yield* Effect.promise(() => deleteRes.json())
    expect(deleteBody.success).toBe(true)
  }),
)
