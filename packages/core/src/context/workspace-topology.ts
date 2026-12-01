/**
 * OpenForge Context Intelligence Engine (OCIE) - Workspace Topology Service
 * Coordinates project root discovery, directory scanning, monorepo package graph resolution,
 * language/framework identification, and configuration/entrypoint mapping.
 */

import { Context, Effect, Layer } from "effect"
import path from "node:path"
import { discoverProjectRoot } from "./root-discovery.js"
import { scanDirectoryTopology } from "./directory-scanner.js"
import { detectWorkspacePackages } from "./monorepo-detector.js"
import { detectFrameworks, detectLanguages } from "./technology-detector.js"
import { discoverConfigFiles, discoverEntryPoints } from "./entrypoint-discovery.js"
import type { ProjectTopology, TopologyScanOptions, TopologyStats } from "./types.js"

export const SCANNER_VERSION = "1.0.0"

// In-memory cache with 30-second TTL to avoid repetitive disk traversal during active sessions
const TOPOLOGY_CACHE = new Map<string, { topology: ProjectTopology; timestamp: number }>()
const CACHE_TTL_MS = 30_000

/**
 * Scans a project repository and produces a complete, structured ProjectTopology.
 */
export async function scanProjectTopology(startPath: string, options?: TopologyScanOptions): Promise<ProjectTopology> {
  const startTime = Date.now()
  const normalizedStart = path.resolve(startPath)

  // 1. Discover Project Root
  const rootInfo = await discoverProjectRoot(normalizedStart, {
    explicitRoot: options?.explicitRoot,
  })

  // Check cache for this root
  const cached = TOPOLOGY_CACHE.get(rootInfo.rootPath)
  if (cached && !options?.forceRefresh && startTime - cached.timestamp < CACHE_TTL_MS) {
    return cached.topology
  }

  // 2. Scan Directory Structure (files, directories, exclusions, symlink protection)
  const dirScan = await scanDirectoryTopology(rootInfo.rootPath, options)

  // 3. Detect Workspace Packages and Build Dependency Graph
  const packageScan = await detectWorkspacePackages(rootInfo.rootPath)

  // 4. Discover Entry Points
  const entryPoints = discoverEntryPoints(dirScan.files, packageScan.packages)

  // 5. Discover and Classify Configuration Files
  const configFiles = discoverConfigFiles(dirScan.files, packageScan.packages)

  // 6. Detect Languages
  const configPaths = configFiles.map((c) => path.basename(c.path))
  const languages = detectLanguages(dirScan.files, configPaths, packageScan.parsedManifests)

  // 7. Detect Frameworks
  const frameworks = detectFrameworks(packageScan.parsedManifests, configPaths)

  // 8. Compile Statistics
  let totalDependencies = 0
  for (const pkg of packageScan.packages) {
    totalDependencies += Object.keys(pkg.dependencies).length
  }

  const primaryLanguage = languages.find((l) => l.isPrimary)?.name ?? "Unknown"
  const sourceLinesEstimate = dirScan.files.reduce((acc, f) => {
    return f.category === "source" ? acc + Math.round(f.size / 35) : acc
  }, 0)

  const stats: TopologyStats = {
    totalFilesScanned: dirScan.files.length,
    totalDirectoriesScanned: dirScan.directories.length,
    totalPackages: packageScan.packages.length,
    totalDependencies,
    primaryLanguage,
    sourceLinesEstimate,
  }

  const durationMs = Date.now() - startTime

  const topology: ProjectTopology = {
    version: SCANNER_VERSION,
    metadata: {
      scannedAt: startTime,
      scanDurationMs: durationMs,
      scannerVersion: SCANNER_VERSION,
    },
    root: rootInfo,
    packages: packageScan.packages,
    dependencyGraph: packageScan.dependencyGraph,
    languages,
    frameworks,
    entryPoints,
    configFiles,
    directories: dirScan.directories,
    files: dirScan.files,
    exclusions: dirScan.exclusions,
    stats,
  }

  TOPOLOGY_CACHE.set(rootInfo.rootPath, { topology, timestamp: startTime })
  return topology
}

/**
 * Clears the in-memory topology cache for a specific root or all roots.
 */
export function clearTopologyCache(rootPath?: string): void {
  if (rootPath) {
    TOPOLOGY_CACHE.delete(path.resolve(rootPath))
  } else {
    TOPOLOGY_CACHE.clear()
  }
}

// Effect-TS Service Definition
export interface Interface {
  readonly getTopology: (startPath: string, options?: TopologyScanOptions) => Effect.Effect<ProjectTopology, Error>
  readonly clearCache: (rootPath?: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@openforge/context/WorkspaceTopology") {}

export const layer = Layer.succeed(
  Service,
  Service.of({
    getTopology: (startPath, options) =>
      Effect.tryPromise({
        try: () => scanProjectTopology(startPath, options),
        catch: (error) => new Error(`Workspace topology scan failed: ${error}`),
      }),
    clearCache: (rootPath) =>
      Effect.sync(() => {
        clearTopologyCache(rootPath)
      }),
  }),
)

export * as WorkspaceTopology from "./workspace-topology.js"
