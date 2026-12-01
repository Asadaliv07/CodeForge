import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import {
  ModelStorageService,
  ModelIntegrityService,
  ModelDownloadService,
} from "../../src/model-library/index.js"

describe("Milestone 6.2: Model Download Service", () => {
  let tmpDir: string
  let storage: ModelStorageService
  let integrity: ModelIntegrityService
  let downloadService: ModelDownloadService
  let server: any
  let serverUrl: string
  const totalTestSize = 512 * 1024 // 512 KB
  const testPayload = Buffer.alloc(totalTestSize, 0x5a) // Filled with 0x5a ('Z')

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-dl-test-"))
    storage = new ModelStorageService()
    storage.setStorageDirectory(tmpDir)
    integrity = new ModelIntegrityService()
    downloadService = new ModelDownloadService(storage, integrity)

    // Spin up local test HTTP server supporting GET, Range requests, and throttled streaming
    server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === "/test-model.gguf") {
          const rangeHeader = req.headers.get("range")
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=(\d+)-(\d+)?/)
            if (match) {
              const start = parseInt(match[1], 10)
              const end = match[2] ? parseInt(match[2], 10) : totalTestSize - 1
              const chunk = testPayload.subarray(start, end + 1)

              return new Response(chunk, {
                status: 206,
                headers: {
                  "Content-Range": `bytes ${start}-${end}/${totalTestSize}`,
                  "Content-Length": String(chunk.length),
                  "Content-Type": "application/octet-stream",
                  "Accept-Ranges": "bytes",
                },
              })
            }
          }

          return new Response(testPayload, {
            status: 200,
            headers: {
              "Content-Length": String(totalTestSize),
              "Content-Type": "application/octet-stream",
              "Accept-Ranges": "bytes",
            },
          })
        }

        if (url.pathname === "/slow-model.gguf") {
          const rangeHeader = req.headers.get("range")
          let start = 0
          if (rangeHeader) {
            const match = rangeHeader.match(/bytes=(\d+)-(\d+)?/)
            if (match) start = parseInt(match[1], 10)
          }

          const stream = new ReadableStream({
            async start(controller) {
              const chunkSize = 64 * 1024
              for (let offset = start; offset < totalTestSize; offset += chunkSize) {
                const end = Math.min(offset + chunkSize, totalTestSize)
                controller.enqueue(testPayload.subarray(offset, end))
                await new Promise((r) => setTimeout(r, 40))
              }
              controller.close()
            },
          })

          const status = rangeHeader ? 206 : 200
          const headers: Record<string, string> = {
            "Content-Length": String(totalTestSize - start),
            "Content-Type": "application/octet-stream",
            "Accept-Ranges": "bytes",
          }
          if (rangeHeader) {
            headers["Content-Range"] = `bytes ${start}-${totalTestSize - 1}/${totalTestSize}`
          }

          return new Response(stream, { status, headers })
        }

        return new Response("Not Found", { status: 404 })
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

  it("successfully streams a full download to completion and renames from temp to destination", async () => {
    const filename = "complete-model.gguf"
    const job = await downloadService.startDownload({
      modelId: "test/complete-model",
      modelName: "Complete Model",
      source: "huggingface",
      filename,
      downloadUrl: `${serverUrl}/test-model.gguf`,
      totalBytes: totalTestSize,
    })

    expect(job.status).toMatch(/pending|downloading/)
    expect(job.filename).toBe(filename)

    // Wait for download to finish
    let completedJob = job
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50))
      completedJob = downloadService.getJob(job.id)!
      if (completedJob.status === "completed" || completedJob.status === "failed") {
        break
      }
    }

    expect(completedJob.status).toBe("completed")
    expect(completedJob.downloadedBytes).toBe(totalTestSize)

    // Destination file must exist and temp file must be gone
    const finalPath = path.join(tmpDir, filename)
    expect(fs.existsSync(finalPath)).toBe(true)
    expect(fs.statSync(finalPath).size).toBe(totalTestSize)

    const tempPath = storage.resolveTempPath(job.id)
    expect(fs.existsSync(tempPath)).toBe(false)
  })

  it("handles pause and resume via Range headers", async () => {
    const filename = "resumable-model.gguf"
    const job = await downloadService.startDownload({
      modelId: "test/resumable-model",
      modelName: "Resumable Model",
      source: "huggingface",
      filename,
      downloadUrl: `${serverUrl}/slow-model.gguf`,
      totalBytes: totalTestSize,
    })

    // Wait 25ms so streaming is underway
    await new Promise((r) => setTimeout(r, 25))
    const pausedJob = await downloadService.pauseDownload(job.id)
    expect(pausedJob.status).toBe("paused")

    // Resume the download
    const resumedJob = await downloadService.resumeDownload(job.id)
    expect(resumedJob.status).toMatch(/downloading|completed/)

    // Wait for completion
    let finalJob = resumedJob
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 60))
      finalJob = downloadService.getJob(job.id)!
      if (finalJob.status === "completed" || finalJob.status === "failed") {
        break
      }
    }

    expect(finalJob.status).toBe("completed")
    expect(finalJob.downloadedBytes).toBe(totalTestSize)

    const finalPath = path.join(tmpDir, filename)
    expect(fs.existsSync(finalPath)).toBe(true)
    expect(fs.statSync(finalPath).size).toBe(totalTestSize)
  })

  it("cancelling a download halts the transfer and cleans up temp files", async () => {
    const filename = "cancelled-model.gguf"
    const job = await downloadService.startDownload({
      modelId: "test/cancelled-model",
      modelName: "Cancelled Model",
      source: "huggingface",
      filename,
      downloadUrl: `${serverUrl}/slow-model.gguf`,
      totalBytes: totalTestSize,
    })

    await downloadService.cancelDownload(job.id)

    const updatedJob = downloadService.getJob(job.id)!
    expect(updatedJob.status).toBe("cancelled")

    const tempPath = storage.resolveTempPath(job.id)
    expect(fs.existsSync(tempPath)).toBe(false)

    const finalPath = path.join(tmpDir, filename)
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it("notifies progress listeners of download state changes", async () => {
    const events: string[] = []
    const unsubscribe = downloadService.onProgress((j) => {
      events.push(j.status)
    })

    const filename = "monitored-model.gguf"
    const job = await downloadService.startDownload({
      modelId: "test/monitored-model",
      modelName: "Monitored Model",
      source: "huggingface",
      filename,
      downloadUrl: `${serverUrl}/test-model.gguf`,
      totalBytes: totalTestSize,
    })

    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 50))
      const current = downloadService.getJob(job.id)!
      if (current.status === "completed" || current.status === "failed") {
        break
      }
    }

    unsubscribe()
    expect(events.length).toBeGreaterThan(0)
    expect(events).toContain("completed")
  })
})
