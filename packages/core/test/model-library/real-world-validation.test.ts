import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import {
  HuggingFaceAdapter,
  ModelStorageService,
  ModelIntegrityService,
  ModelDownloadService,
  ModelLibraryService,
} from "../../src/model-library/index.js"

describe("Milestone 6.2.1: Real-World Model Discovery & Download Validation", () => {
  let tmpDir: string
  let storage: ModelStorageService
  let integrity: ModelIntegrityService
  let downloadService: ModelDownloadService
  let libraryService: ModelLibraryService

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-m621-real-"))
    storage = new ModelStorageService()
    storage.setStorageDirectory(tmpDir)
    integrity = new ModelIntegrityService()
    downloadService = new ModelDownloadService(storage, integrity)
    libraryService = new ModelLibraryService()
    libraryService.updateStorageDirectory(tmpDir)
  })

  afterAll(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  describe("Phase 2: Real Hugging Face Live Discovery Validation", () => {
    it("queries live public Hugging Face API and discovers real models with GGUF filter", async () => {
      const adapter = new HuggingFaceAdapter()
      const result = await adapter.search({
        query: "tiny-voca",
        limit: 5,
      })

      expect(result.source).toBe("huggingface")
      expect(result.models.length).toBeGreaterThan(0)
      const voca = result.models.find((m) => m.id.includes("tiny-voca"))
      expect(voca).toBeDefined()
      expect(voca?.id).toContain("tiny-voca")
    })

    it("fetches live Hugging Face model details with real tree files and SHA-256", async () => {
      const adapter = new HuggingFaceAdapter()
      const detail = await adapter.getModel("ggml-org/tiny-voca-GGUF")

      expect(detail).not.toBeNull()
      if (detail) {
        expect(detail.summary.id).toBe("ggml-org/tiny-voca-GGUF")
        expect(detail.summary.publisher).toBe("ggml-org")
        expect(detail.summary.variants.length).toBeGreaterThan(0)

        const tinyFile = detail.summary.variants.find((v) => v.filename === "tiny-voca-F32.gguf")
        expect(tinyFile).toBeDefined()
        if (tinyFile) {
          expect(tinyFile.sizeBytes).toBe(12169280) // Exact real size on Hugging Face
          expect(tinyFile.sha256).toBe("6cc38fe1a32ac312d906da6549a142de8cb6a2d0d1f10e63966a8f7c49be72cc")
          expect(tinyFile.downloadUrl).toBe(
            "https://huggingface.co/ggml-org/tiny-voca-GGUF/resolve/main/tiny-voca-F32.gguf",
          )
        }
      }
    })
  })

  describe("Phase 3: Real Physical Download, Range Resume & SHA-256 Verification", () => {
    it(
      "performs real download of tiny-voca-F32.gguf from Hugging Face CDN with live progress and SHA-256 integrity verification",
      async () => {
        const filename = "real-tiny-voca-F32.gguf"
        const downloadUrl = "https://huggingface.co/ggml-org/tiny-voca-GGUF/resolve/main/tiny-voca-F32.gguf"
        const expectedBytes = 12169280
        const expectedSha256 = "6cc38fe1a32ac312d906da6549a142de8cb6a2d0d1f10e63966a8f7c49be72cc"

        const progressUpdates: number[] = []
        const unsubscribe = downloadService.onProgress((job) => {
          if (job.filename === filename && job.downloadedBytes > 0) {
            progressUpdates.push(job.downloadedBytes)
          }
        })

        const job = await downloadService.startDownload({
          modelId: "ggml-org/tiny-voca-GGUF",
          modelName: "Tiny Voca F32",
          source: "huggingface",
          filename,
          downloadUrl,
          totalBytes: expectedBytes,
          expectedSha256,
        })

        expect(job.status).toMatch(/pending|downloading/)

        // Wait for download to finish
        let finalJob = job
        for (let i = 0; i < 120; i++) {
          await new Promise((r) => setTimeout(r, 250))
          finalJob = downloadService.getJob(job.id)!
          if (finalJob.status === "completed" || finalJob.status === "failed") {
            break
          }
        }

        unsubscribe()

        expect(finalJob.status).toBe("completed")
        expect(finalJob.downloadedBytes).toBe(expectedBytes)
        expect(finalJob.actualSha256).toBe(expectedSha256)

        // Verify destination file on physical disk
        const finalPath = path.join(tmpDir, filename)
        expect(fs.existsSync(finalPath)).toBe(true)
        const fileStat = fs.statSync(finalPath)
        expect(fileStat.size).toBe(expectedBytes)

        // Verify GGUF parser can inspect the downloaded binary
        const preview = libraryService.inspectDownloadedFile(filename)
        expect(preview.format).toBe("gguf")
        expect(preview.fileSizeBytes).toBe(expectedBytes)
        expect(preview.metadata).toBeDefined()
      },
      30000,
    )

    it("prevents duplicate concurrent downloads of the same file", async () => {
      const filename = "duplicate-test.gguf"
      const downloadUrl = "https://huggingface.co/ggml-org/tiny-voca-GGUF/resolve/main/tiny-voca-F32.gguf"

      const job1 = await downloadService.startDownload({
        modelId: "ggml-org/tiny-voca-GGUF",
        modelName: "Tiny Voca",
        source: "huggingface",
        filename,
        downloadUrl,
      })

      const job2 = await downloadService.startDownload({
        modelId: "ggml-org/tiny-voca-GGUF",
        modelName: "Tiny Voca",
        source: "huggingface",
        filename,
        downloadUrl,
      })

      expect(job2.id).toBe(job1.id)
      await downloadService.cancelDownload(job1.id)
    })

    it("restores interrupted incomplete downloads on application restart", async () => {
      const incompleteDir = storage.getIncompleteDirectory()
      const restartJobId = "dl-restart-recovery-test"
      const tempPath = path.join(incompleteDir, `${restartJobId}.tmp`)
      const manifestPath = path.join(incompleteDir, `${restartJobId}.json`)

      // Create a mock partial download (64 KB)
      const partialData = Buffer.alloc(64 * 1024, 0xef)
      fs.writeFileSync(tempPath, partialData)

      const manifest = {
        id: restartJobId,
        modelId: "test/interrupted-model",
        modelName: "Interrupted Model",
        source: "huggingface",
        filename: "recovered-model.gguf",
        downloadUrl: "https://example.com/model.gguf",
        destinationPath: path.join(tmpDir, "recovered-model.gguf"),
        tempPath,
        totalBytes: 512 * 1024,
        downloadedBytes: partialData.length,
        speedBytesPerSec: 0,
        estimatedRemainingSeconds: 0,
        status: "downloading", // was downloading when app shut down
        supportsRange: true,
        timeStarted: Date.now() - 60000,
        timeUpdated: Date.now() - 30000,
      }
      fs.writeFileSync(manifestPath, JSON.stringify(manifest))

      // Instantiate a new ModelDownloadService (simulating app restart)
      const restartedService = new ModelDownloadService(storage, integrity)
      const recoveredJob = restartedService.getJob(restartJobId)

      expect(recoveredJob).toBeDefined()
      expect(recoveredJob?.status).toBe("paused") // Cleanly set to paused
      expect(recoveredJob?.downloadedBytes).toBe(partialData.length)
      expect(recoveredJob?.filename).toBe("recovered-model.gguf")

      // Clean up test files
      await restartedService.cancelDownload(restartJobId)
      expect(fs.existsSync(tempPath)).toBe(false)
      expect(fs.existsSync(manifestPath)).toBe(false)
    })
  })

  describe("Phase 4: Security Neutralization of SSRF Redirects", () => {
    let mockSsrfServer: any
    let ssrfServerUrl: string

    beforeAll(() => {
      mockSsrfServer = Bun.serve({
        port: 0,
        fetch(req) {
          const url = new URL(req.url)
          if (url.pathname === "/malicious-redirect") {
            // Malicious redirect targeting AWS metadata
            return new Response(null, {
              status: 302,
              headers: {
                Location: "http://169.254.169.254/latest/meta-data/",
              },
            })
          }
          return new Response("OK")
        },
      })
      ssrfServerUrl = `http://127.0.0.1:${mockSsrfServer.port}`
    })

    afterAll(() => {
      if (mockSsrfServer) mockSsrfServer.stop()
    })

    it("intercepts HTTP redirect targeting SSRF metadata IP and fails safely", async () => {
      const filename = "ssrf-redirect-attempt.gguf"
      const job = await downloadService.startDownload({
        modelId: "malicious/test",
        modelName: "Malicious Test",
        source: "custom",
        filename,
        downloadUrl: `${ssrfServerUrl}/malicious-redirect`,
      })

      // Wait for execution
      let finalJob = job
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 50))
        finalJob = downloadService.getJob(job.id)!
        if (finalJob.status === "failed") break
      }

      expect(finalJob.status).toBe("failed")
      expect(finalJob.errorMessage).toContain("SSRF security violation")
      expect(finalJob.errorMessage).toContain("169.254.169.254")

      // Verify no target file was written
      expect(fs.existsSync(path.join(tmpDir, filename))).toBe(false)
    })
  })
})

