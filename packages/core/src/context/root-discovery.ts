/**
 * OpenForge Context Intelligence Engine (OCIE) - Project Root Discovery
 * Deterministically locates the workspace root across single packages,
 * multi-package monorepos, git and non-git projects.
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { ProjectRootInfo } from "./types.js"

// Markers indicating a monorepo root
export const MONOREPO_MARKERS = ["pnpm-workspace.yaml", "lerna.json", "go.work", "turbo.json", "nx.json"] as const

// Markers indicating general project boundaries
export const GENERAL_PROJECT_MARKERS = [
  "package.json",
  "bun.lock",
  "bun.lockb",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "pyproject.toml",
  "requirements.txt",
  "setup.py",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "composer.json",
  "Gemfile",
  ".git",
  ".hg",
] as const

interface DirectoryCandidate {
  readonly path: string
  readonly markers: readonly string[]
  readonly isGit: boolean
  readonly isMonorepo: boolean
  readonly monorepoType?: ProjectRootInfo["monorepoType"]
}

/**
 * Discovers the project root for a given starting directory.
 */
export async function discoverProjectRoot(
  startPath: string,
  options?: { explicitRoot?: string },
): Promise<ProjectRootInfo> {
  // If an explicit root is provided and exists, honor it
  if (options?.explicitRoot) {
    const explicit = path.resolve(options.explicitRoot)
    try {
      const stat = await fs.stat(explicit)
      if (stat.isDirectory()) {
        const candidate = await inspectDirectory(explicit)
        return {
          rootPath: explicit,
          isGit: candidate.isGit,
          isMonorepo: candidate.isMonorepo,
          markers: candidate.markers,
          rootMarker: candidate.markers[0] ?? "explicit",
          monorepoType: candidate.monorepoType,
          confidence: "confirmed",
        }
      }
    } catch {
      // Fall through to standard discovery if explicit root is invalid
    }
  }

  // Canonicalize start path
  const normalizedStart = path.resolve(startPath)
  let current = normalizedStart
  try {
    const stat = await fs.stat(current)
    if (!stat.isDirectory()) {
      current = path.dirname(current)
    }
  } catch {
    // If start path does not exist, return normalized start path as fallback
    return {
      rootPath: normalizedStart,
      isGit: false,
      isMonorepo: false,
      markers: [],
      rootMarker: "unknown",
      confidence: "inferred",
    }
  }

  // Traverse upward to gather candidates from startPath to filesystem root
  const candidates: DirectoryCandidate[] = []
  let dir = current
  const visited = new Set<string>()

  const homeDir = os.homedir()
  while (dir && !visited.has(dir)) {
    visited.add(dir)
    const candidate = await inspectDirectory(dir)
    if (candidate.markers.length > 0) {
      candidates.push(candidate)
    }

    // Boundary protection: If current search did not start at user home directory,
    // do not ascend beyond the user home directory.
    if (dir === homeDir && current !== homeDir) {
      break
    }

    const parent = path.dirname(dir)
    if (parent === dir) {
      break
    }
    dir = parent
  }

  if (candidates.length === 0) {
    // No markers found anywhere; return starting directory
    return {
      rootPath: current,
      isGit: false,
      isMonorepo: false,
      markers: [],
      rootMarker: "none",
      confidence: "inferred",
    }
  }

  // Selection Logic:
  // 1. If any candidate is an explicit monorepo root, choose the highest monorepo root.
  const monorepoCandidate = [...candidates].reverse().find((c) => c.isMonorepo)
  if (monorepoCandidate) {
    return {
      rootPath: monorepoCandidate.path,
      isGit: candidates.some((c) => c.isGit),
      isMonorepo: true,
      markers: monorepoCandidate.markers,
      rootMarker: monorepoCandidate.markers[0] ?? "monorepo",
      monorepoType: monorepoCandidate.monorepoType,
      confidence: "confirmed",
    }
  }

  // 2. If any candidate has a VCS root (.git), choose the git root candidate.
  const gitCandidate = candidates.find((c) => c.isGit)
  if (gitCandidate) {
    return {
      rootPath: gitCandidate.path,
      isGit: true,
      isMonorepo: gitCandidate.isMonorepo,
      markers: gitCandidate.markers,
      rootMarker: ".git",
      monorepoType: gitCandidate.monorepoType,
      confidence: "confirmed",
    }
  }

  // 3. Otherwise, pick the topmost directory with recognized project markers
  // (avoiding accidentally selecting a deeply nested sub-package when parent is the project).
  const topCandidate = candidates[candidates.length - 1]
  return {
    rootPath: topCandidate.path,
    isGit: false,
    isMonorepo: false,
    markers: topCandidate.markers,
    rootMarker: topCandidate.markers[0] ?? "manifest",
    confidence: candidates.length === 1 ? "confirmed" : "inferred",
  }
}

/**
 * Inspects a directory to find markers and determine if it represents a monorepo.
 */
async function inspectDirectory(dirPath: string): Promise<DirectoryCandidate> {
  const discoveredMarkers: string[] = []
  let isGit = false
  let isMonorepo = false
  let monorepoType: ProjectRootInfo["monorepoType"] | undefined

  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true })
    const entryNames = new Set(entries.map((e) => e.name))

    if (entryNames.has(".git")) {
      isGit = true
      discoveredMarkers.push(".git")
    }
    if (entryNames.has(".hg")) {
      discoveredMarkers.push(".hg")
    }

    // Check specific monorepo files
    if (entryNames.has("pnpm-workspace.yaml")) {
      isMonorepo = true
      monorepoType = "pnpm"
      discoveredMarkers.push("pnpm-workspace.yaml")
    }
    if (entryNames.has("lerna.json")) {
      isMonorepo = true
      monorepoType = "lerna"
      discoveredMarkers.push("lerna.json")
    }
    if (entryNames.has("go.work")) {
      isMonorepo = true
      monorepoType = "go"
      discoveredMarkers.push("go.work")
    }
    if (entryNames.has("turbo.json")) {
      discoveredMarkers.push("turbo.json")
      if (!isMonorepo) {
        isMonorepo = true
        monorepoType = "turbo"
      }
    }
    if (entryNames.has("nx.json")) {
      discoveredMarkers.push("nx.json")
      if (!isMonorepo) {
        isMonorepo = true
      }
    }

    // Check package.json for workspaces
    if (entryNames.has("package.json")) {
      discoveredMarkers.push("package.json")
      try {
        const pkgContent = await fs.readFile(path.join(dirPath, "package.json"), "utf8")
        const parsed = JSON.parse(pkgContent)
        if (parsed.workspaces) {
          isMonorepo = true
          if (entryNames.has("bun.lock") || entryNames.has("bun.lockb")) {
            monorepoType = "bun"
          } else if (entryNames.has("yarn.lock")) {
            monorepoType = "yarn"
          } else if (!monorepoType) {
            monorepoType = "npm"
          }
        }
      } catch {
        // Ignore JSON parse errors for corrupt manifests
      }
    }

    // Check Cargo.toml for workspace definition
    if (entryNames.has("Cargo.toml")) {
      discoveredMarkers.push("Cargo.toml")
      try {
        const cargoContent = await fs.readFile(path.join(dirPath, "Cargo.toml"), "utf8")
        if (/^\[workspace\]/m.test(cargoContent)) {
          isMonorepo = true
          monorepoType = "cargo"
        }
      } catch {
        // Ignore read errors
      }
    }

    // Other markers
    for (const marker of GENERAL_PROJECT_MARKERS) {
      if (!discoveredMarkers.includes(marker) && entryNames.has(marker)) {
        discoveredMarkers.push(marker)
      }
    }
  } catch {
    // If directory cannot be read, return empty candidate
  }

  return {
    path: dirPath,
    markers: discoveredMarkers,
    isGit,
    isMonorepo,
    monorepoType,
  }
}
