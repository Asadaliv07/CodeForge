import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import type { StorageSettingsRecord } from "@opencode/schema/model-library"

export function isPathWithinStorage(targetPath: string, storageDir: string): boolean {
  const resolvedTarget = path.resolve(targetPath)
  const resolvedStorage = path.resolve(storageDir)

  // 1. Lexical boundary check
  if (resolvedTarget !== resolvedStorage && !resolvedTarget.startsWith(resolvedStorage + path.sep)) {
    return false
  }

  // 2. Physical symlink boundary check (canonical realpath)
  try {
    if (fs.existsSync(resolvedStorage)) {
      const realStorage = fs.realpathSync(resolvedStorage)
      if (fs.existsSync(resolvedTarget)) {
        const realTarget = fs.realpathSync(resolvedTarget)
        if (realTarget !== realStorage && !realTarget.startsWith(realStorage + path.sep)) {
          return false
        }
      } else {
        // If target file doesn't exist yet, check its parent directory
        const parentDir = path.dirname(resolvedTarget)
        if (fs.existsSync(parentDir)) {
          const realParent = fs.realpathSync(parentDir)
          if (realParent !== realStorage && !realParent.startsWith(realStorage + path.sep)) {
            return false
          }
        }
      }
    }
  } catch {
    // If realpath check fails for any filesystem permission issue, reject for safety
    return false
  }

  return true
}

export class ModelStorageService {
  private customStoragePath: string | null = null

  getStorageDirectory(): string {
    const dir = this.customStoragePath || path.join(os.homedir(), ".openforge", "models")
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    const incompleteDir = path.join(dir, ".incomplete")
    if (!fs.existsSync(incompleteDir)) {
      fs.mkdirSync(incompleteDir, { recursive: true })
    }
    return dir
  }

  getIncompleteDirectory(): string {
    const dir = path.join(this.getStorageDirectory(), ".incomplete")
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    return dir
  }

  setStorageDirectory(newPath: string): StorageSettingsRecord {
    const resolved = path.resolve(newPath)
    if (!fs.existsSync(resolved)) {
      fs.mkdirSync(resolved, { recursive: true })
    }
    this.customStoragePath = resolved
    return this.getStorageMetrics()
  }

  getStorageMetrics(): StorageSettingsRecord {
    const storagePath = this.getStorageDirectory()

    let totalSpaceBytes = 500_000_000_000 // 500 GB fallback
    let freeSpaceBytes = 250_000_000_000 // 250 GB fallback

    try {
      if (typeof fs.statfsSync === "function") {
        const stats = fs.statfsSync(storagePath)
        totalSpaceBytes = stats.bsize * stats.blocks
        freeSpaceBytes = stats.bsize * stats.bavail
      }
    } catch {
      // Ignore if statfs is unavailable on older kernels
    }

    let usedSpaceBytes = 0
    let modelCount = 0

    try {
      const files = fs.readdirSync(storagePath)
      for (const file of files) {
        if (file.startsWith(".")) continue
        const fullPath = path.join(storagePath, file)
        try {
          const stat = fs.statSync(fullPath)
          if (stat.isFile() && file.toLowerCase().endsWith(".gguf")) {
            usedSpaceBytes += stat.size
            modelCount++
          }
        } catch {
          // ignore stat errors
        }
      }
    } catch {
      // ignore readdir errors
    }

    return {
      storagePath,
      totalSpaceBytes,
      freeSpaceBytes,
      usedSpaceBytes,
      modelCount,
    }
  }

  sanitizeFilename(filename: string): string {
    if (!filename || typeof filename !== "string") {
      return `model_${Date.now()}.gguf`
    }
    // Remove null bytes first
    const withoutNulls = filename.replace(/\0/g, "")
    // Extract basename first to defeat path traversal sequences like ../../
    const base = path.basename(withoutNulls)
    // Strip leading and trailing dots
    const withoutDots = base.replace(/^\.+/, "").replace(/\.+$/, "")
    // Replace invalid filesystem characters
    const sanitized = withoutDots.replace(/[^a-zA-Z0-9._-]/g, "_")
    if (!sanitized || sanitized === "_" || !/[a-zA-Z0-9]/.test(sanitized)) {
      return `model_${Date.now()}.gguf`
    }
    return sanitized.substring(0, 255)
  }

  resolveDestinationPath(filename: string): string {
    const sanitized = this.sanitizeFilename(filename)
    const storageDir = this.getStorageDirectory()
    const target = path.resolve(storageDir, sanitized)

    if (!isPathWithinStorage(target, storageDir)) {
      throw new Error(`Path traversal or symlink escape detected: ${filename}`)
    }

    return target
  }

  resolveTempPath(jobId: string): string {
    const incompleteDir = this.getIncompleteDirectory()
    const sanitizedJob = this.sanitizeFilename(jobId)
    const target = path.join(incompleteDir, `${sanitizedJob}.tmp`)

    if (!isPathWithinStorage(target, this.getStorageDirectory())) {
      throw new Error(`Path traversal attempt in temp path: ${jobId}`)
    }

    return target
  }

  resolveJobManifestPath(jobId: string): string {
    const incompleteDir = this.getIncompleteDirectory()
    const sanitizedJob = this.sanitizeFilename(jobId)
    const target = path.join(incompleteDir, `${sanitizedJob}.json`)

    if (!isPathWithinStorage(target, this.getStorageDirectory())) {
      throw new Error(`Path traversal attempt in manifest path: ${jobId}`)
    }

    return target
  }

  deleteModelFile(filenameOrPath: string): boolean {
    const storageDir = this.getStorageDirectory()
    let target = filenameOrPath
    if (!path.isAbsolute(target)) {
      target = path.resolve(storageDir, this.sanitizeFilename(filenameOrPath))
    }

    if (!isPathWithinStorage(target, storageDir)) {
      throw new Error(`Cannot delete file outside storage boundary: ${target}`)
    }

    try {
      if (fs.existsSync(target) || (fs.lstatSync(target) && true)) {
        const lstat = fs.lstatSync(target)
        if (lstat.isSymbolicLink() || lstat.isFile()) {
          fs.unlinkSync(target)
          return true
        }
      }
    } catch {
      // File may not exist
    }
    return false
  }

  listDownloadedFiles(): Array<{ filename: string; filePath: string; sizeBytes: number; modifiedAt: number }> {
    const storageDir = this.getStorageDirectory()
    const results: Array<{ filename: string; filePath: string; sizeBytes: number; modifiedAt: number }> = []

    try {
      const entries = fs.readdirSync(storageDir)
      for (const file of entries) {
        if (file.startsWith(".")) continue
        if (!file.toLowerCase().endsWith(".gguf")) continue

        const fullPath = path.join(storageDir, file)
        try {
          const lstat = fs.lstatSync(fullPath)
          // Refuse symlinks in downloaded files list
          if (lstat.isSymbolicLink()) continue
          if (lstat.isFile()) {
            results.push({
              filename: file,
              filePath: fullPath,
              sizeBytes: lstat.size,
              modifiedAt: Math.round(lstat.mtimeMs),
            })
          }
        } catch {
          // ignore stat errors
        }
      }
    } catch {
      // ignore readdir errors
    }

    return results.sort((a, b) => b.modifiedAt - a.modifiedAt)
  }
}
