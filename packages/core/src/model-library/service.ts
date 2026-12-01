import path from "node:path"
import type {
  DiscoveredModelDetail,
  DiscoverySearchQuery,
  DiscoverySearchResult,
  DownloadJobRecord,
  HardwareCompatibilityReport,
  ModelSource,
  StartDownloadInput,
  StorageSettingsRecord,
} from "@opencode/schema/model-library"
import { ModelDiscoveryService } from "./discovery.js"
import { ModelCompatibilityService } from "./compatibility.js"
import { ModelStorageService } from "./storage.js"
import { ModelIntegrityService } from "./integrity.js"
import { ModelDownloadService } from "./download.js"
import { createImportPreview } from "../local-models/gguf/preview.js"
import type { ImportPreview } from "../local-models/gguf/types.js"

export class ModelLibraryService {
  readonly discovery: ModelDiscoveryService
  readonly compatibility: ModelCompatibilityService
  readonly storage: ModelStorageService
  readonly integrity: ModelIntegrityService
  readonly download: ModelDownloadService

  constructor() {
    this.discovery = new ModelDiscoveryService()
    this.compatibility = new ModelCompatibilityService()
    this.storage = new ModelStorageService()
    this.integrity = new ModelIntegrityService()
    this.download = new ModelDownloadService(this.storage, this.integrity)
  }

  async search(query: DiscoverySearchQuery, signal?: AbortSignal): Promise<DiscoverySearchResult> {
    return this.discovery.search(query, signal)
  }

  async getModelDetail(
    sourceId: ModelSource,
    modelId: string,
    signal?: AbortSignal,
  ): Promise<DiscoveredModelDetail | null> {
    return this.discovery.getModel(sourceId, modelId, signal)
  }

  evaluateCompatibility(
    fileSizeBytes: number,
    parameterCount: string = "7B",
    contextLength: number = 4096,
  ): HardwareCompatibilityReport {
    return this.compatibility.evaluateCompatibility(fileSizeBytes, parameterCount, contextLength)
  }

  async startDownload(input: StartDownloadInput): Promise<DownloadJobRecord> {
    return this.download.startDownload(input)
  }

  async pauseDownload(id: string): Promise<DownloadJobRecord> {
    return this.download.pauseDownload(id)
  }

  async resumeDownload(id: string): Promise<DownloadJobRecord> {
    return this.download.resumeDownload(id)
  }

  async cancelDownload(id: string): Promise<void> {
    return this.download.cancelDownload(id)
  }

  async retryDownload(id: string): Promise<DownloadJobRecord> {
    return this.download.retryDownload(id)
  }

  listDownloads(): DownloadJobRecord[] {
    return this.download.listJobs()
  }

  getStorageSettings(): StorageSettingsRecord {
    return this.storage.getStorageMetrics()
  }

  updateStorageDirectory(newPath: string): StorageSettingsRecord {
    return this.storage.setStorageDirectory(newPath)
  }

  deleteModelFile(filenameOrPath: string): boolean {
    return this.storage.deleteModelFile(filenameOrPath)
  }

  listDownloadedFiles(): Array<{
    filename: string
    filePath: string
    sizeBytes: number
    modifiedAt: number
    preview?: ImportPreview
  }> {
    const files = this.storage.listDownloadedFiles()
    return files.map((f) => {
      try {
        const preview = createImportPreview(f.filePath)
        return { ...f, preview }
      } catch {
        return f
      }
    })
  }

  inspectFile(filePath: string): ImportPreview {
    return createImportPreview(filePath)
  }

  inspectDownloadedFile(filename: string): ImportPreview {
    const resolvedPath = path.resolve(this.storage.getStorageDirectory(), this.storage.sanitizeFilename(filename))
    return createImportPreview(resolvedPath)
  }
}

// Global singleton instance for service consumers
export const modelLibraryService = new ModelLibraryService()
