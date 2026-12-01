import { existsSync, realpathSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { type ImportPreview } from "./types.js"
import { parseGgufFile } from "./parser.js"
import { normalizeGgufMetadata } from "./normalizer.js"
import { GgufFileNotFoundError, GgufPermissionError } from "./errors.js"

export interface CreateImportPreviewOptions {
  existingModelChecker?: (canonicalPath: string) => { isDuplicate: boolean; existingModelId?: string }
}

export function createImportPreview(rawFilePath: string, options: CreateImportPreviewOptions = {}): ImportPreview {
  if (!rawFilePath || typeof rawFilePath !== "string" || rawFilePath.trim().length === 0) {
    throw new GgufFileNotFoundError({
      filePath: rawFilePath,
      message: "Model file path cannot be empty",
    })
  }

  const resolved = path.resolve(rawFilePath.trim())
  if (!existsSync(resolved)) {
    throw new GgufFileNotFoundError({
      filePath: resolved,
      message: `Model file does not exist on disk: ${resolved}`,
    })
  }

  let canonicalPath: string
  try {
    canonicalPath = realpathSync(resolved)
  } catch (e) {
    throw new GgufPermissionError({
      filePath: resolved,
      message: `Failed to resolve canonical path: ${e instanceof Error ? e.message : String(e)}`,
    })
  }

  const stats = statSync(canonicalPath)
  const fileName = path.basename(canonicalPath)

  const parsed = parseGgufFile(canonicalPath, {
    readTensorInfo: true,
  })

  const normalized = normalizeGgufMetadata(parsed, {
    fileName,
    canonicalPath,
    fileSizeBytes: stats.size,
  })

  // Build a suggested user display name
  const suggestedName = `${normalized.name.value} (${normalized.quantization.tag})`

  // Recommend optimal thread count (physical cores or half logical)
  const logicalCpus = os.cpus().length || 4
  const recommendedThreads = Math.max(1, Math.min(8, Math.floor(logicalCpus / 2) || 4))

  // Recommended GPU layers: "auto" or total block count + 1
  const blockCount = normalized.architectureDetails.blockCount
  const recommendedGpuLayers: number | "auto" = blockCount ? blockCount + 1 : "auto"

  let isDuplicate = false
  let existingModelId: string | undefined

  if (options.existingModelChecker) {
    const dupCheck = options.existingModelChecker(canonicalPath)
    isDuplicate = dupCheck.isDuplicate
    existingModelId = dupCheck.existingModelId
  }

  return {
    canonicalPath,
    fileName,
    fileSizeBytes: stats.size,
    fileSizeBytesFormatted: normalized.general.fileSizeBytesFormatted,
    headerSha256: parsed.headerSha256,
    format: "gguf",
    version: parsed.version,
    suggestedName,
    metadata: normalized,
    recommendedRuntimeSettings: {
      gpuLayers: recommendedGpuLayers,
      customContextLimit: normalized.contextLength.recommendedLimit,
      temperature: 0.7,
      threads: recommendedThreads,
    },
    isDuplicate,
    existingModelId,
  }
}
