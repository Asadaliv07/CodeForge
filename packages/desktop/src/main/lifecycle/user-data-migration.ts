import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs"
import path from "node:path"

/**
 * Safely and non-destructively migrates existing user data (e.g. SQLite databases,
 * window states, drafts, settings) from legacy application data directories
 * into the CodeForge data directory on first launch.
 */
export function migrateUserDataIfMissing(targetPath: string, legacyPaths: readonly string[]): boolean {
  try {
    // If target directory already exists and contains sqlite database or stores, skip migration.
    if (existsSync(targetPath)) {
      const files = readdirSync(targetPath)
      if (files.some((f) => f === "drafts.sqlite" || f.endsWith(".dat") || f.endsWith(".json"))) {
        return false
      }
    }

    // Find the first legacy directory that actually has user data
    const sourceDir = legacyPaths.find((dir) => {
      if (!existsSync(dir)) return false
      try {
        const entries = readdirSync(dir)
        return entries.some((f) => f === "drafts.sqlite" || f.endsWith(".dat") || f.endsWith(".json"))
      } catch {
        return false
      }
    })

    if (!sourceDir) return false

    mkdirSync(targetPath, { recursive: true })

    const entries = readdirSync(sourceDir)
    for (const entry of entries) {
      // Skip cache and socket files, focus on databases, drafts, and user preferences
      if (entry === "compile-cache" || entry === "Cache" || entry === "GPUCache" || entry === "Crashpad") {
        continue
      }

      const src = path.join(sourceDir, entry)
      const dst = path.join(targetPath, entry)

      if (existsSync(dst)) continue

      const stat = statSync(src)
      if (stat.isDirectory()) {
        cpSync(src, dst, { recursive: true })
      } else if (stat.isFile()) {
        copyFileSync(src, dst)
      }
    }

    return true
  } catch (error) {
    // Never fail application startup on migration error
    console.error("CodeForge user data migration notice:", error)
    return false
  }
}
