import fs from "node:fs"
import path from "node:path"
import { Writable } from "node:stream"
import type { DownloadJobRecord, StartDownloadInput } from "@opencode/schema/model-library"
import type { ModelStorageService } from "./storage.js"
import type { ModelIntegrityService } from "./integrity.js"

export interface DownloadProgressCallback {
  (job: DownloadJobRecord): void
}

type MutableJob = {
  -readonly [K in keyof DownloadJobRecord]: DownloadJobRecord[K]
}

export class ModelDownloadService {
  private jobs = new Map<string, MutableJob>()
  private abortControllers = new Map<string, AbortController>()
  private activeCount = 0
  private maxConcurrency = 2
  private listeners: DownloadProgressCallback[] = []

  constructor(
    private storage: ModelStorageService,
    private integrity: ModelIntegrityService,
  ) {
    this.restoreIncompleteDownloads()
  }

  onProgress(callback: DownloadProgressCallback): () => void {
    this.listeners.push(callback)
    return () => {
      this.listeners = this.listeners.filter((cb) => cb !== callback)
    }
  }

  private notify(job: DownloadJobRecord) {
    this.saveJobManifest(job)
    for (const listener of this.listeners) {
      try {
        listener(job)
      } catch {
        // ignore listener errors
      }
    }
  }

  private saveJobManifest(job: DownloadJobRecord) {
    if (job.status === "completed" || job.status === "cancelled") {
      this.deleteJobManifest(job.id)
      return
    }
    try {
      const manifestPath = this.storage.resolveJobManifestPath(job.id)
      fs.writeFileSync(manifestPath, JSON.stringify(job, null, 2), "utf8")
    } catch {
      // ignore write errors
    }
  }

  private deleteJobManifest(jobId: string) {
    try {
      const manifestPath = this.storage.resolveJobManifestPath(jobId)
      if (fs.existsSync(manifestPath)) {
        fs.unlinkSync(manifestPath)
      }
    } catch {
      // ignore
    }
  }

  private restoreIncompleteDownloads() {
    try {
      const incompleteDir = this.storage.getIncompleteDirectory()
      if (!fs.existsSync(incompleteDir)) return

      const entries = fs.readdirSync(incompleteDir)
      for (const entry of entries) {
        if (entry.endsWith(".json")) {
          const manifestPath = path.join(incompleteDir, entry)
          try {
            const raw = fs.readFileSync(manifestPath, "utf8")
            const jobData = JSON.parse(raw) as MutableJob

            // Strict manifest validation to prevent corrupted/tampered manifests
            if (
              !jobData ||
              typeof jobData !== "object" ||
              typeof jobData.id !== "string" ||
              !/^[a-zA-Z0-9_-]+$/.test(jobData.id) ||
              typeof jobData.filename !== "string" ||
              typeof jobData.downloadUrl !== "string"
            ) {
              fs.unlinkSync(manifestPath)
              continue
            }

            // Re-derive safe filesystem paths; NEVER trust path strings stored inside the manifest
            const safeTempPath = this.storage.resolveTempPath(jobData.id)
            const safeDestinationPath = this.storage.resolveDestinationPath(jobData.filename)
            jobData.tempPath = safeTempPath
            jobData.destinationPath = safeDestinationPath

            // Validate download URL
            const urlValidation = this.integrity.validateDownloadUrl(jobData.downloadUrl)
            if (!urlValidation.valid) {
              fs.unlinkSync(manifestPath)
              continue
            }

            if (fs.existsSync(safeTempPath)) {
              const stat = fs.statSync(safeTempPath)
              jobData.downloadedBytes = stat.size
              if (jobData.status === "downloading" || jobData.status === "pending") {
                jobData.status = "paused"
              }
              jobData.speedBytesPerSec = 0
              jobData.estimatedRemainingSeconds = 0
              this.jobs.set(jobData.id, jobData)
            } else {
              fs.unlinkSync(manifestPath)
            }
          } catch {
            try {
              fs.unlinkSync(manifestPath)
            } catch {}
          }
        } else if (entry.endsWith(".tmp")) {
          const tmpPath = path.join(incompleteDir, entry)
          const id = entry.replace(/\.tmp$/, "")
          const manifestPath = path.join(incompleteDir, `${id}.json`)
          if (!fs.existsSync(manifestPath)) {
            try {
              const stat = fs.statSync(tmpPath)
              if (Date.now() - stat.mtimeMs > 48 * 3600 * 1000) {
                fs.unlinkSync(tmpPath)
              }
            } catch {}
          }
        }
      }
    } catch {
      // ignore readdir errors
    }
  }

  getJob(id: string): DownloadJobRecord | undefined {
    return this.jobs.get(id)
  }

  listJobs(): DownloadJobRecord[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.timeStarted - a.timeStarted)
  }

  async startDownload(input: StartDownloadInput): Promise<DownloadJobRecord> {
    const isOllamaPull = input.downloadUrl.startsWith("ollama:")
    let normalizedUrl = input.downloadUrl

    if (isOllamaPull) {
      const tag = input.downloadUrl.slice("ollama:".length).trim()
      if (!tag || !/^[a-zA-Z0-9._:/-]+$/.test(tag)) {
        throw new Error(`Invalid Ollama model tag: ${tag || input.downloadUrl}`)
      }
    } else {
      // 1. Validate URL
      const urlValidation = this.integrity.validateDownloadUrl(input.downloadUrl)
      if (!urlValidation.valid) {
        throw new Error(`Invalid download URL: ${urlValidation.error}`)
      }
      normalizedUrl = urlValidation.normalizedUrl || input.downloadUrl
    }

    // 2. Resolve paths
    const destinationPath = this.storage.resolveDestinationPath(input.filename)
    if (!isOllamaPull && fs.existsSync(destinationPath)) {
      throw new Error(`File '${input.filename}' already exists in storage directory.`)
    }

    // Check if an active download already exists for this filename
    const activeJob = Array.from(this.jobs.values()).find(
      (j) =>
        j.filename === input.filename &&
        (j.status === "downloading" || j.status === "pending" || j.status === "paused"),
    )
    if (activeJob) {
      return activeJob
    }

    const id = `dl-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
    const tempPath = this.storage.resolveTempPath(id)

    // 3. Storage check
    const storageMetrics = this.storage.getStorageMetrics()
    if (input.totalBytes && input.totalBytes > storageMetrics.freeSpaceBytes) {
      const neededGb = (input.totalBytes / 1024 ** 3).toFixed(1)
      const freeGb = (storageMetrics.freeSpaceBytes / 1024 ** 3).toFixed(1)
      throw new Error(`Insufficient disk space: model requires ${neededGb} GB, only ${freeGb} GB available.`)
    }

    const now = Date.now()
    const record: MutableJob = {
      id,
      modelId: input.modelId,
      modelName: input.modelName,
      source: input.source,
      filename: input.filename,
      downloadUrl: normalizedUrl,
      destinationPath,
      tempPath,
      totalBytes: input.totalBytes ?? 0,
      downloadedBytes: 0,
      speedBytesPerSec: 0,
      estimatedRemainingSeconds: 0,
      status: "pending",
      supportsRange: !isOllamaPull,
      expectedSha256: input.expectedSha256,
      timeStarted: now,
      timeUpdated: now,
    }

    this.jobs.set(id, record)
    this.notify(record)
    this.processQueue()

    return record
  }

  async pauseDownload(id: string): Promise<DownloadJobRecord> {
    const job = this.jobs.get(id)
    if (!job) throw new Error(`Download job '${id}' not found.`)

    if (job.status === "downloading") {
      const controller = this.abortControllers.get(id)
      if (controller) {
        controller.abort("paused")
        this.abortControllers.delete(id)
      }
      job.status = "paused"
      job.speedBytesPerSec = 0
      job.timeUpdated = Date.now()
      this.jobs.set(id, job)
      this.activeCount = Math.max(0, this.activeCount - 1)
      this.notify(job)
      this.processQueue()
    }

    return job
  }

  async resumeDownload(id: string): Promise<DownloadJobRecord> {
    const job = this.jobs.get(id)
    if (!job) throw new Error(`Download job '${id}' not found.`)

    if (job.status === "paused" || job.status === "failed") {
      job.status = "pending"
      job.errorMessage = undefined
      job.timeUpdated = Date.now()
      this.jobs.set(id, job)
      this.notify(job)
      this.processQueue()
    }

    return job
  }

  async cancelDownload(id: string): Promise<void> {
    const job = this.jobs.get(id)
    if (!job) return

    if (job.status === "downloading") {
      const controller = this.abortControllers.get(id)
      if (controller) {
        controller.abort("cancelled")
        this.abortControllers.delete(id)
      }
      this.activeCount = Math.max(0, this.activeCount - 1)
    }

    job.status = "cancelled"
    job.timeUpdated = Date.now()

    // Safely delete incomplete temp file & manifest
    this.deleteJobManifest(job.id)
    if (fs.existsSync(job.tempPath)) {
      try {
        fs.unlinkSync(job.tempPath)
      } catch {
        // ignore
      }
    }

    this.jobs.set(id, job)
    this.notify(job)
    this.processQueue()
  }

  async retryDownload(id: string): Promise<DownloadJobRecord> {
    const job = this.jobs.get(id)
    if (!job) throw new Error(`Download job '${id}' not found.`)

    job.status = "pending"
    job.errorMessage = undefined
    job.downloadedBytes = 0
    job.timeUpdated = Date.now()

    // Clean up partial temp file on clean retry
    if (fs.existsSync(job.tempPath)) {
      try {
        fs.unlinkSync(job.tempPath)
      } catch {
        // ignore
      }
    }

    this.jobs.set(id, job)
    this.notify(job)
    this.processQueue()

    return job
  }

  private processQueue() {
    if (this.activeCount >= this.maxConcurrency) return

    for (const job of this.jobs.values()) {
      if (this.activeCount >= this.maxConcurrency) break
      if (job.status === "pending") {
        this.activeCount++
        job.status = "downloading"
        job.timeUpdated = Date.now()
        this.notify(job)
        this.executeDownload(job).finally(() => {
          this.activeCount = Math.max(0, this.activeCount - 1)
          this.processQueue()
        })
      }
    }
  }

  private async fetchWithSafeRedirects(
    initialUrl: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    maxRedirects = 5,
  ): Promise<Response> {
    let currentUrl = initialUrl
    let currentHeaders = { ...headers }
    let redirects = 0

    while (redirects <= maxRedirects) {
      const res = await fetch(currentUrl, {
        headers: currentHeaders,
        signal,
        redirect: "manual",
      })

      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get("location")
        if (!location) throw new Error(`HTTP ${res.status} redirect missing Location header`)
        const nextUrl = new URL(location, currentUrl).toString()

        // Validate redirect target with isRedirect = true (blocks loopback, private RFC1918, link-local, and metadata)
        const check = this.integrity.validateDownloadUrl(nextUrl, { isRedirect: true })
        if (!check.valid) {
          throw new Error(`SSRF security violation: redirect to '${nextUrl}' is blocked: ${check.error}`)
        }

        // Cross-origin redirect defense: strip sensitive authentication headers
        if (new URL(currentUrl).origin !== new URL(nextUrl).origin) {
          delete currentHeaders["Authorization"]
          delete currentHeaders["authorization"]
        }

        currentUrl = nextUrl
        redirects++
        continue
      }

      return res
    }

    throw new Error(`Exceeded maximum redirect limit of ${maxRedirects}`)
  }

  private async executeOllamaPull(job: MutableJob, controller: AbortController): Promise<void> {
    const tag = job.downloadUrl.slice("ollama:".length).trim()
    const endpoint = (process.env.OLLAMA_HOST || "http://127.0.0.1:11434").replace(/\/+$/, "")
    const pullUrl = `${endpoint}/api/pull`
    let lastProgressTime = Date.now()
    let lastBytesSample = 0

    const res = await fetch(pullUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "OpenForge/1.0 (Desktop Model Downloader)",
      },
      body: JSON.stringify({ name: tag, stream: true }),
      signal: controller.signal,
    }).catch((err: any) => {
      throw new Error(
        `Could not connect to Ollama at ${endpoint}: ${err?.message ?? String(err)}. Ensure the Ollama daemon is running ('ollama serve').`,
      )
    })

    if (!res.ok) {
      const body = await res.text().catch(() => "")
      throw new Error(`Ollama pull failed HTTP ${res.status}: ${body || res.statusText}`)
    }
    if (!res.body) {
      throw new Error("Ollama pull response stream is empty.")
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ""
    let succeeded = false

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed) continue
        let parsed: any
        try {
          parsed = JSON.parse(trimmed)
        } catch {
          continue
        }
        if (parsed.error) {
          throw new Error(`Ollama pull error: ${parsed.error}`)
        }
        if (typeof parsed.total === "number" && parsed.total > 0) {
          job.totalBytes = parsed.total
        }
        if (typeof parsed.completed === "number") {
          job.downloadedBytes = parsed.completed
          const now = Date.now()
          const elapsed = (now - lastProgressTime) / 1000
          if (elapsed >= 0.5) {
            job.speedBytesPerSec = Math.max(0, Math.round((job.downloadedBytes - lastBytesSample) / elapsed))
            if (job.totalBytes > 0 && job.speedBytesPerSec > 0) {
              job.estimatedRemainingSeconds = Math.round(
                Math.max(0, job.totalBytes - job.downloadedBytes) / job.speedBytesPerSec,
              )
            }
            lastProgressTime = now
            lastBytesSample = job.downloadedBytes
            job.timeUpdated = now
            this.notify(job)
          }
        }
        if (parsed.status === "success") {
          succeeded = true
        }
      }
    }

    if (!succeeded && job.downloadedBytes === 0 && !buffer.includes('"success"')) {
      throw new Error(`Ollama pull did not report completion for '${tag}'.`)
    }

    this.deleteJobManifest(job.id)
    job.status = "completed"
    job.speedBytesPerSec = 0
    job.estimatedRemainingSeconds = 0
    if (job.totalBytes > 0) job.downloadedBytes = job.totalBytes
    job.timeCompleted = Date.now()
    job.timeUpdated = Date.now()
    this.jobs.set(job.id, job)
    this.notify(job)
  }

  private async executeDownload(job: MutableJob): Promise<void> {
    const controller = new AbortController()
    this.abortControllers.set(job.id, controller)

    if (job.downloadUrl.startsWith("ollama:")) {
      try {
        await this.executeOllamaPull(job, controller)
      } catch (err: any) {
        if (controller.signal.aborted) return
        job.status = "failed"
        job.errorMessage = err?.message ?? String(err)
        job.speedBytesPerSec = 0
        job.timeUpdated = Date.now()
        this.jobs.set(job.id, job)
        this.notify(job)
      } finally {
        this.abortControllers.delete(job.id)
      }
      return
    }

    let existingBytes = 0
    if (fs.existsSync(job.tempPath)) {
      try {
        existingBytes = fs.statSync(job.tempPath).size
      } catch {
        existingBytes = 0
      }
    }

    job.downloadedBytes = existingBytes
    const headers: Record<string, string> = {
      "User-Agent": "OpenForge/1.0 (Desktop Model Downloader)",
    }

    let isResume = false
    if (existingBytes > 0 && job.supportsRange) {
      headers["Range"] = `bytes=${existingBytes}-`
      isResume = true
    }

    let lastProgressTime = Date.now()
    let lastBytesSample = existingBytes

    try {
      const res = await this.fetchWithSafeRedirects(job.downloadUrl, headers, controller.signal)

      if (!res.ok) {
        if (isResume && (res.status === 416 || res.status === 400)) {
          // Range not satisfiable -> restart from 0
          job.downloadedBytes = 0
          if (fs.existsSync(job.tempPath)) fs.unlinkSync(job.tempPath)
          this.abortControllers.delete(job.id)
          return this.executeDownload(job)
        }
        throw new Error(`Download HTTP ${res.status}: ${res.statusText}`)
      }

      if (res.status === 206) {
        job.supportsRange = true
      } else if (res.status === 200) {
        // Server ignored Range header, restarted from beginning
        if (isResume && existingBytes > 0) {
          existingBytes = 0
          job.downloadedBytes = 0
        }
      }

      const contentLengthHeader = res.headers.get("content-length")
      if (contentLengthHeader) {
        const length = parseInt(contentLengthHeader, 10)
        if (!isNaN(length) && length > 0) {
          job.totalBytes = isResume && res.status === 206 ? existingBytes + length : length
        }
      }

      if (!res.body) {
        throw new Error("Response body is empty.")
      }

      const fileStream = fs.createWriteStream(job.tempPath, { flags: isResume && res.status === 206 ? "a" : "w" })

      const nodeReader = res.body.getReader()
      const progressWritable = new Writable({
        write: (chunk, _encoding, callback) => {
          job.downloadedBytes += chunk.length
          const now = Date.now()
          const timeElapsed = (now - lastProgressTime) / 1000

          if (timeElapsed >= 0.5) {
            const bytesSinceLast = job.downloadedBytes - lastBytesSample
            const currentSpeed = bytesSinceLast / timeElapsed
            job.speedBytesPerSec = Math.round(currentSpeed)

            if (job.totalBytes > 0 && job.speedBytesPerSec > 0) {
              const remainingBytes = Math.max(0, job.totalBytes - job.downloadedBytes)
              job.estimatedRemainingSeconds = Math.round(remainingBytes / job.speedBytesPerSec)
            }

            job.timeUpdated = now
            lastProgressTime = now
            lastBytesSample = job.downloadedBytes
            this.notify(job)
          }

          fileStream.write(chunk, callback)
        },
      })

      // Pipe WebStream into progressWritable
      while (true) {
        const { done, value } = await nodeReader.read()
        if (done) break
        if (value) {
          await new Promise<void>((resolve, reject) => {
            progressWritable.write(value, (err) => {
              if (err) reject(err)
              else resolve()
            })
          })
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.end((err: any) => {
          if (err) reject(err)
          else resolve()
        })
      })

      // Verification before finalization
      const verification = await this.integrity.verifyFile(
        job.tempPath,
        job.totalBytes > 0 ? job.totalBytes : undefined,
        job.expectedSha256,
      )

      if (!verification.valid) {
        throw new Error(`Integrity check failed: ${verification.error}`)
      }

      // Atomic rename to final destination
      fs.renameSync(job.tempPath, job.destinationPath)
      this.deleteJobManifest(job.id)

      job.status = "completed"
      job.actualSha256 = verification.actualSha256
      job.speedBytesPerSec = 0
      job.estimatedRemainingSeconds = 0
      job.timeCompleted = Date.now()
      job.timeUpdated = Date.now()
      this.jobs.set(job.id, job)
      this.notify(job)
    } catch (err: any) {
      if (controller.signal.aborted) {
        // Paused or cancelled handled in respective methods
        return
      }
      job.status = "failed"
      job.errorMessage = err?.message ?? String(err)
      job.speedBytesPerSec = 0
      job.timeUpdated = Date.now()
      this.jobs.set(job.id, job)
      this.notify(job)
    } finally {
      this.abortControllers.delete(job.id)
    }
  }
}
