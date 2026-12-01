import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { ModelLibraryService } from "../../src/model-library/index.js"

describe("Milestone 6.2: ModelLibraryService Unified Integration", () => {
  let tmpDir: string
  let service: ModelLibraryService
  let server: any
  let serverUrl: string
  const testFileSize = 256 * 1024
  const testData = Buffer.alloc(testFileSize, 0x42)

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-service-test-"))
    service = new ModelLibraryService()
    service.updateStorageDirectory(tmpDir)

    // Spin up local mock HTTP server
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === "/download.gguf") {
          return new Response(testData, {
            status: 200,
            headers: {
              "Content-Length": String(testFileSize),
              "Content-Type": "application/octet-stream",
            },
          })
        }
        return new Response("Not found", { status: 404 })
      },
    })

    serverUrl = `http://127.0.0.1:${server.port}`
  })

  afterAll(() => {
    if (server) server.stop()
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("orchestrates discovery search and model detail retrieval", async () => {
    const searchResult = await service.search({
      query: "qwen",
      source: "all",
      limit: 5,
    })

    expect(searchResult.models.length).toBeGreaterThan(0)
    const firstModel = searchResult.models[0]
    expect(firstModel.id).toBeDefined()

    const detail = await service.getModelDetail(firstModel.source, firstModel.id)
    expect(detail).not.toBeNull()
    if (detail) {
      expect(detail.summary.id).toBe(firstModel.id)
      expect(detail.summary.variants.length).toBeGreaterThan(0)
    }
  })

  it("evaluates hardware compatibility through unified service", () => {
    const report = service.evaluateCompatibility(4_000_000_000, "7B", 4096)
    expect(report.totalEstimatedBytes).toBeGreaterThan(4_000_000_000)
    expect(report.tier).toBeDefined()
    expect(report.isSafeToLoad).toBeDefined()
  })

  it("manages storage settings and directory configuration", () => {
    const initialStorage = service.getStorageSettings()
    expect(initialStorage.storagePath).toBe(tmpDir)
    expect(initialStorage.totalSpaceBytes).toBeGreaterThan(0)

    const subDir = path.join(tmpDir, "custom-models")
    const updatedStorage = service.updateStorageDirectory(subDir)
    expect(updatedStorage.storagePath).toBe(subDir)
    expect(fs.existsSync(subDir)).toBe(true)

    // Revert back for remaining tests
    service.updateStorageDirectory(tmpDir)
  })

  it("discovers downloaded files and safely manages deletion", () => {
    const mockModelPath = path.join(tmpDir, "test-local-model.gguf")
    fs.writeFileSync(mockModelPath, testData)

    const files = service.listDownloadedFiles()
    expect(files.length).toBeGreaterThanOrEqual(1)
    const found = files.find((f) => f.filename === "test-local-model.gguf")
    expect(found).toBeDefined()
    expect(found?.sizeBytes).toBe(testFileSize)

    // Delete the model file
    const deleted = service.deleteModelFile("test-local-model.gguf")
    expect(deleted).toBe(true)
    expect(fs.existsSync(mockModelPath)).toBe(false)
  })

  it("executes end-to-end download flow through unified service", async () => {
    const filename = "service-flow-model.gguf"
    const job = await service.startDownload({
      modelId: "test/service-flow",
      modelName: "Service Flow Model",
      source: "huggingface",
      filename,
      downloadUrl: `${serverUrl}/download.gguf`,
      totalBytes: testFileSize,
    })

    expect(job.filename).toBe(filename)
    expect(service.listDownloads().some((j) => j.id === job.id)).toBe(true)

    // Wait for completion
    let finalJob = job
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50))
      const list = service.listDownloads()
      finalJob = list.find((j) => j.id === job.id)!
      if (finalJob.status === "completed" || finalJob.status === "failed") {
        break
      }
    }

    expect(finalJob.status).toBe("completed")
    expect(finalJob.downloadedBytes).toBe(testFileSize)
    expect(fs.existsSync(path.join(tmpDir, filename))).toBe(true)
  })
})
