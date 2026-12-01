/**
 * OpenForge Context Intelligence Engine (OCIE) - Monorepo & Package Topology Detector
 * Discovers workspace package structures, extracts manifest dependencies and scripts,
 * and builds a validated workspace dependency graph with cycle detection.
 */

import type { Dirent } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import type { DependencyEdge, DependencyGraph, PackageInfo } from "./types.js"
import type { ParsedManifest } from "./technology-detector.js"

export interface WorkspacePackagesResult {
  readonly packages: readonly PackageInfo[]
  readonly dependencyGraph: DependencyGraph
  readonly parsedManifests: readonly ParsedManifest[]
}

/**
 * Discovers and analyzes all workspace packages within a repository.
 */
export async function detectWorkspacePackages(rootPath: string): Promise<WorkspacePackagesResult> {
  const canonicalRoot = await getCanonicalPath(path.resolve(rootPath))
  const packages: PackageInfo[] = []
  const parsedManifests: ParsedManifest[] = []

  // Check root manifest
  const rootManifest = await readPackageJson(canonicalRoot)
  if (rootManifest) {
    const rootPkg = createPackageInfoFromNpm(canonicalRoot, "", rootManifest, true)
    packages.push(rootPkg)
    parsedManifests.push({
      path: "package.json",
      type: "npm",
      dependencies: rootPkg.dependencies,
      devDependencies: rootPkg.devDependencies,
    })
  }

  // Check root Cargo.toml (only if it declares a named package, not just a virtual workspace)
  const rootCargo = await readCargoToml(canonicalRoot)
  if (rootCargo && rootCargo.name && !packages.some((p) => p.isRoot && p.packageManager === "cargo")) {
    const rootPkg = createPackageInfoFromCargo(canonicalRoot, "", rootCargo)
    ;(rootPkg as any).isRoot = true
    packages.push(rootPkg)
    parsedManifests.push({
      path: "Cargo.toml",
      type: "cargo",
      dependencies: rootPkg.dependencies,
      devDependencies: rootPkg.devDependencies,
    })
  }

  // Check root go.mod
  const rootGo = await readGoMod(canonicalRoot)
  if (rootGo && !packages.some((p) => p.isRoot && p.packageManager === "go")) {
    const rootPkg = createPackageInfoFromGo(canonicalRoot, "", rootGo)
    ;(rootPkg as any).isRoot = true
    packages.push(rootPkg)
    parsedManifests.push({
      path: "go.mod",
      type: "go",
      dependencies: rootPkg.dependencies,
      devDependencies: rootPkg.devDependencies,
    })
  }

  // Detect workspace glob patterns
  const workspaceGlobs = await extractWorkspaceGlobs(canonicalRoot, rootManifest)

  // Expand workspace globs to find package directories
  let packageDirs = await expandWorkspaceGlobs(canonicalRoot, workspaceGlobs)

  // Also check for Cargo workspace members if Cargo.toml exists
  const cargoWorkspace = await extractCargoWorkspaceMembers(canonicalRoot)
  for (const cDir of cargoWorkspace.members) {
    if (!packageDirs.includes(cDir)) packageDirs.push(cDir)
  }
  if (cargoWorkspace.excludes.length > 0) {
    packageDirs = packageDirs.filter((d) => !cargoWorkspace.excludes.includes(d))
  }

  // Also check for Go workspace modules if go.work exists
  const goDirs = await extractGoWorkModules(canonicalRoot)
  for (const gDir of goDirs) {
    if (!packageDirs.includes(gDir)) packageDirs.push(gDir)
  }

  // Inspect each discovered package directory
  for (const relDir of packageDirs) {
    if (!relDir || relDir === ".") continue
    const absDir = path.join(canonicalRoot, relDir)

    // 1. Try package.json (npm/bun/yarn/pnpm)
    const pkgJson = await readPackageJson(absDir)
    if (pkgJson) {
      const pkgInfo = createPackageInfoFromNpm(canonicalRoot, relDir, pkgJson, false)
      packages.push(pkgInfo)
      parsedManifests.push({
        path: path.join(relDir, "package.json"),
        type: "npm",
        dependencies: pkgInfo.dependencies,
        devDependencies: pkgInfo.devDependencies,
      })
      continue
    }

    // 2. Try Cargo.toml (Rust)
    const cargoToml = await readCargoToml(absDir)
    if (cargoToml) {
      const pkgInfo = createPackageInfoFromCargo(canonicalRoot, relDir, cargoToml)
      packages.push(pkgInfo)
      parsedManifests.push({
        path: path.join(relDir, "Cargo.toml"),
        type: "cargo",
        dependencies: pkgInfo.dependencies,
        devDependencies: pkgInfo.devDependencies,
      })
      continue
    }

    // 3. Try go.mod (Go)
    const goMod = await readGoMod(absDir)
    if (goMod) {
      const pkgInfo = createPackageInfoFromGo(canonicalRoot, relDir, goMod)
      packages.push(pkgInfo)
      parsedManifests.push({
        path: path.join(relDir, "go.mod"),
        type: "go",
        dependencies: pkgInfo.dependencies,
        devDependencies: pkgInfo.devDependencies,
      })
    }
  }

  // Build the workspace dependency graph
  const dependencyGraph = buildDependencyGraph(packages)

  // Update internalDependencies and externalDependencies lists on packages
  const updatedPackages = packages.map((pkg) => {
    const internal = dependencyGraph.edges.filter((e) => e.from === pkg.name && e.type === "internal").map((e) => e.to)
    const external = dependencyGraph.edges.filter((e) => e.from === pkg.name && e.type === "external").map((e) => e.to)
    return {
      ...pkg,
      internalDependencies: internal,
      externalDependencies: external,
    }
  })

  return {
    packages: updatedPackages,
    dependencyGraph,
    parsedManifests,
  }
}

/**
 * Extracts package glob patterns from pnpm-workspace.yaml, package.json workspaces, or lerna.json.
 */
async function extractWorkspaceGlobs(root: string, rootPkgJson?: Record<string, any> | null): Promise<string[]> {
  const globs: string[] = []

  // 1. pnpm-workspace.yaml
  try {
    const pnpmContent = await fs.readFile(path.join(root, "pnpm-workspace.yaml"), "utf8")
    const lines = pnpmContent.split("\n")
    let inPackages = false
    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (line.startsWith("packages:")) {
        inPackages = true
        continue
      }
      if (inPackages) {
        if (line.startsWith("-")) {
          const pattern = line.replace(/^-\s*/, "").replace(/['"]/g, "").trim()
          if (pattern) globs.push(pattern)
        } else if (line && !line.startsWith("#")) {
          inPackages = false
        }
      }
    }
  } catch {}

  // 2. package.json workspaces
  if (rootPkgJson?.workspaces) {
    if (Array.isArray(rootPkgJson.workspaces)) {
      for (const w of rootPkgJson.workspaces) {
        if (typeof w === "string" && !globs.includes(w)) globs.push(w)
      }
    } else if (typeof rootPkgJson.workspaces === "object" && Array.isArray(rootPkgJson.workspaces.packages)) {
      for (const w of rootPkgJson.workspaces.packages) {
        if (typeof w === "string" && !globs.includes(w)) globs.push(w)
      }
    }
  }

  // 3. lerna.json
  try {
    const lernaContent = await fs.readFile(path.join(root, "lerna.json"), "utf8")
    const parsed = JSON.parse(lernaContent)
    if (Array.isArray(parsed.packages)) {
      for (const p of parsed.packages) {
        if (typeof p === "string" && !globs.includes(p)) globs.push(p)
      }
    }
  } catch {}

  // Defaults if common directories exist
  if (globs.length === 0) {
    let hasCargoWorkspace = false
    try {
      const cargoRaw = await fs.readFile(path.join(root, "Cargo.toml"), "utf8")
      if (cargoRaw.includes("[workspace]")) {
        hasCargoWorkspace = true
      }
    } catch {}

    const defaultGlobs = hasCargoWorkspace ? ["packages/*", "apps/*"] : ["packages/*", "apps/*", "crates/*"]
    for (const common of defaultGlobs) {
      const parentDir = common.split("/")[0]
      try {
        const stat = await fs.stat(path.join(root, parentDir))
        if (stat.isDirectory()) {
          globs.push(common)
        }
      } catch {}
    }
  }

  return globs
}

/**
 * Expands glob patterns to concrete relative package directory paths.
 * Supports single wildcards (packages/*), recursive wildcards (packages/**),
 * direct paths (apps/web), negation exclusions (!packages/legacy), and symlink boundary checks.
 */
async function expandWorkspaceGlobs(root: string, globs: readonly string[]): Promise<string[]> {
  const inclusionGlobs: string[] = []
  const exclusionGlobs: string[] = []

  for (const glob of globs) {
    const clean = glob.replace(/\\/g, "/").trim()
    if (!clean) continue
    if (clean.startsWith("!")) {
      exclusionGlobs.push(clean.slice(1).trim())
    } else {
      inclusionGlobs.push(clean)
    }
  }

  const candidateDirs = new Set<string>()

  for (const pattern of inclusionGlobs) {
    if (pattern.endsWith("/**")) {
      // Recursive workspace search for directories containing package manifests
      const parent = pattern.slice(0, -3)
      await findManifestDirsRecursively(root, parent, candidateDirs, 0, 5)
    } else if (pattern.endsWith("/*")) {
      // Single-level wildcard
      const parent = pattern.slice(0, -2)
      const absParent = path.join(root, parent)
      try {
        const entries = await fs.readdir(absParent, { withFileTypes: true })
        for (const e of entries) {
          if (e.isDirectory() && !e.name.startsWith(".")) {
            candidateDirs.add(`${parent}/${e.name}`)
          }
        }
      } catch {}
    } else {
      // Direct directory path
      const absDir = path.join(root, pattern)
      try {
        const stat = await fs.stat(absDir)
        if (stat.isDirectory()) {
          candidateDirs.add(pattern)
        }
      } catch {}
    }
  }

  // Filter against exclusions and verify canonical symlink safety
  const validDirs: string[] = []
  const seenCanonicalPaths = new Set<string>()

  for (const relDir of candidateDirs) {
    // Check negation patterns
    const isExcluded = exclusionGlobs.some((excl) => {
      const cleanExcl = excl.replace(/\/\*+$/, "")
      return relDir === cleanExcl || relDir.startsWith(`${cleanExcl}/`)
    })
    if (isExcluded) continue

    // Symlink confinement and existence check
    const absDir = path.join(root, relDir)
    try {
      const canonical = await fs.realpath(absDir)
      const relToRoot = path.relative(root, canonical)
      if (relToRoot.startsWith("..") || path.isAbsolute(relToRoot)) {
        // Escaped symlink! Skip this package directory
        continue
      }
      if (seenCanonicalPaths.has(canonical)) {
        // Duplicate package directory via overlapping globs or symlinks
        continue
      }
      seenCanonicalPaths.add(canonical)
      validDirs.push(relDir)
    } catch {
      // Directory missing or inaccessible
      continue
    }
  }

  return validDirs
}

/**
 * Recursively discovers directories under a base directory that contain a package manifest.
 */
async function findManifestDirsRecursively(
  root: string,
  currentRelDir: string,
  results: Set<string>,
  depth: number,
  maxDepth: number,
): Promise<void> {
  if (depth > maxDepth) return
  const absDir = path.join(root, currentRelDir)

  let entries: Dirent[]
  try {
    entries = await fs.readdir(absDir, { withFileTypes: true })
  } catch {
    return
  }

  const entryNames = new Set(entries.map((e) => e.name))
  const hasManifest = entryNames.has("package.json") || entryNames.has("Cargo.toml") || entryNames.has("go.mod")

  if (hasManifest && currentRelDir) {
    results.add(currentRelDir)
  }

  const EXCLUDED_SCAN_DIRS = new Set([
    "node_modules",
    "dist",
    "build",
    "out",
    "target",
    ".git",
    ".next",
    ".turbo",
    "coverage",
    ".openforge",
  ])

  for (const e of entries) {
    if (e.isDirectory() && !e.name.startsWith(".") && !EXCLUDED_SCAN_DIRS.has(e.name)) {
      const subRel = currentRelDir ? `${currentRelDir}/${e.name}` : e.name
      await findManifestDirsRecursively(root, subRel, results, depth + 1, maxDepth)
    }
  }
}

/**
 * Discovers Cargo workspace member paths, respecting exclude lists.
 */
async function extractCargoWorkspaceMembers(root: string): Promise<{ members: string[]; excludes: string[] }> {
  const members: string[] = []
  const excludes: string[] = []
  try {
    const cargoRaw = await fs.readFile(path.join(root, "Cargo.toml"), "utf8")
    const match = cargoRaw.match(/members\s*=\s*\[([\s\S]*?)\]/)
    if (match?.[1]) {
      const rawEntries = match[1].match(/"([^"]+)"|'([^']+)'/g)
      if (rawEntries) {
        for (const entry of rawEntries) {
          const memberGlob = entry.replace(/['"]/g, "").trim()
          if (memberGlob.endsWith("/*")) {
            const parent = memberGlob.slice(0, -2)
            try {
              const subEntries = await fs.readdir(path.join(root, parent), { withFileTypes: true })
              for (const se of subEntries) {
                if (se.isDirectory() && !se.name.startsWith(".")) {
                  members.push(`${parent}/${se.name}`)
                }
              }
            } catch {}
          } else {
            members.push(memberGlob)
          }
        }
      }
    }

    // Parse exclude members
    const excludeMatch = cargoRaw.match(/exclude\s*=\s*\[([\s\S]*?)\]/)
    if (excludeMatch?.[1]) {
      const rawExcludes = excludeMatch[1].match(/"([^"]+)"|'([^']+)'/g)
      if (rawExcludes) {
        for (const ex of rawExcludes) {
          excludes.push(ex.replace(/['"]/g, "").trim())
        }
      }
    }
  } catch {}

  // Filter out excludes
  const filtered = members.filter((m) => !excludes.includes(m))
  return { members: filtered, excludes }
}

/**
 * Discovers Go workspace module directories from go.work.
 */
async function extractGoWorkModules(root: string): Promise<string[]> {
  const modules: string[] = []
  try {
    const goWorkRaw = await fs.readFile(path.join(root, "go.work"), "utf8")
    const match = goWorkRaw.match(/use\s*\(([\s\S]*?)\)/)
    if (match?.[1]) {
      for (const line of match[1].split("\n")) {
        const trimmed = line.trim().replace(/^\.\//, "")
        if (trimmed && !trimmed.startsWith("//")) {
          modules.push(trimmed)
        }
      }
    }
  } catch {}
  return modules
}

function createPackageInfoFromNpm(
  root: string,
  relDir: string,
  pkg: Record<string, any>,
  isRoot: boolean,
): PackageInfo {
  const name = typeof pkg.name === "string" ? pkg.name : relDir ? path.basename(relDir) : "root"
  const version = typeof pkg.version === "string" ? pkg.version : undefined
  const dependencies = typeof pkg.dependencies === "object" && pkg.dependencies ? { ...pkg.dependencies } : {}
  const devDependencies =
    typeof pkg.devDependencies === "object" && pkg.devDependencies ? { ...pkg.devDependencies } : {}
  const peerDependencies =
    typeof pkg.peerDependencies === "object" && pkg.peerDependencies ? { ...pkg.peerDependencies } : {}
  const scripts = typeof pkg.scripts === "object" && pkg.scripts ? { ...pkg.scripts } : {}

  const manifestPath = relDir ? `${relDir}/package.json` : "package.json"

  const info: PackageInfo = {
    name,
    relativePath: relDir || ".",
    manifestPath,
    version,
    language: "TypeScript", // refined later by file scanning
    dependencies,
    devDependencies,
    peerDependencies,
    scripts,
    packageManager: "npm",
    isRoot,
    internalDependencies: [],
    externalDependencies: [],
  }
  ;(info as any)._rawManifest = pkg
  return info
}

function createPackageInfoFromCargo(
  root: string,
  relDir: string,
  cargo: { name?: string; version?: string; dependencies: Record<string, string> },
): PackageInfo {
  const name = cargo.name || path.basename(relDir)
  return {
    name,
    relativePath: relDir,
    manifestPath: `${relDir}/Cargo.toml`,
    version: cargo.version,
    language: "Rust",
    dependencies: cargo.dependencies,
    devDependencies: {},
    scripts: {},
    packageManager: "cargo",
    isRoot: false,
    internalDependencies: [],
    externalDependencies: [],
  }
}

function createPackageInfoFromGo(
  root: string,
  relDir: string,
  go: { module: string; dependencies: Record<string, string> },
): PackageInfo {
  return {
    name: go.module || path.basename(relDir),
    relativePath: relDir,
    manifestPath: `${relDir}/go.mod`,
    language: "Go",
    dependencies: go.dependencies,
    devDependencies: {},
    scripts: {},
    packageManager: "go",
    isRoot: false,
    internalDependencies: [],
    externalDependencies: [],
  }
}

/**
 * Builds the workspace dependency graph and identifies cycles and unresolved packages.
 */
export function buildDependencyGraph(packages: readonly PackageInfo[]): DependencyGraph {
  const nodes = packages.map((p) => p.name)
  const knownNodes = new Set(nodes)
  const edges: DependencyEdge[] = []
  const unresolvedDependencies = new Set<string>()

  for (const pkg of packages) {
    const allDeps = {
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...(pkg.peerDependencies ?? {}),
    }

    for (const [depName, versionSpec] of Object.entries(allDeps)) {
      if (knownNodes.has(depName)) {
        edges.push({
          from: pkg.name,
          to: depName,
          type: "internal",
          version: versionSpec,
        })
      } else if (
        typeof versionSpec === "string" &&
        (versionSpec.startsWith("workspace:") || versionSpec.includes("link:"))
      ) {
        unresolvedDependencies.add(depName)
      } else {
        edges.push({
          from: pkg.name,
          to: depName,
          type: "external",
          version: versionSpec,
        })
      }
    }
  }

  // Cycle detection on internal dependencies using DFS
  const internalEdges = edges.filter((e) => e.type === "internal")
  const adjacency = new Map<string, string[]>()
  for (const node of nodes) {
    adjacency.set(node, [])
  }
  for (const e of internalEdges) {
    adjacency.get(e.from)?.push(e.to)
  }

  const cycles: string[][] = []
  const visited = new Set<string>()
  const recursionStack: string[] = []
  const inStack = new Set<string>()

  function dfs(node: string) {
    visited.add(node)
    recursionStack.push(node)
    inStack.add(node)

    for (const neighbor of adjacency.get(node) ?? []) {
      if (!visited.has(neighbor)) {
        dfs(neighbor)
      } else if (inStack.has(neighbor)) {
        // Cycle detected: slice from neighbor to end of stack
        const cycleStartIndex = recursionStack.indexOf(neighbor)
        if (cycleStartIndex !== -1) {
          const cyclePath = recursionStack.slice(cycleStartIndex)
          cyclePath.push(neighbor) // Close cycle loop
          cycles.push(cyclePath)
        }
      }
    }

    recursionStack.pop()
    inStack.delete(node)
  }

  for (const node of nodes) {
    if (!visited.has(node)) {
      dfs(node)
    }
  }

  // Topological sorting (Kahn's Algorithm on internal graph)
  const inDegree = new Map<string, number>()
  for (const n of nodes) inDegree.set(n, 0)
  for (const e of internalEdges) {
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1)
  }

  const queue: string[] = []
  for (const [node, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(node)
  }

  const topologicalOrder: string[] = []
  while (queue.length > 0) {
    const curr = queue.shift()!
    topologicalOrder.push(curr)
    for (const neighbor of adjacency.get(curr) ?? []) {
      const newDeg = (inDegree.get(neighbor) ?? 1) - 1
      inDegree.set(neighbor, newDeg)
      if (newDeg === 0) queue.push(neighbor)
    }
  }

  return {
    nodes,
    edges,
    cycles,
    isAcyclic: cycles.length === 0,
    topologicalOrder,
    unresolvedDependencies: Array.from(unresolvedDependencies),
  }
}

async function readPackageJson(dir: string): Promise<Record<string, any> | null> {
  try {
    const raw = await fs.readFile(path.join(dir, "package.json"), "utf8")
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function readCargoToml(
  dir: string,
): Promise<{ name?: string; version?: string; dependencies: Record<string, string> } | null> {
  try {
    const raw = await fs.readFile(path.join(dir, "Cargo.toml"), "utf8")
    const nameMatch = raw.match(/^\s*name\s*=\s*["']([^"']+)["']/m)
    const versionMatch = raw.match(/^\s*version\s*=\s*["']([^"']+)["']/m)
    const deps: Record<string, string> = {}

    // Lightweight parsing of dependencies section
    const depsSection = raw.match(/\[dependencies\]([\s\S]*?)(?=\n\[|$)/)
    if (depsSection?.[1]) {
      for (const line of depsSection[1].split("\n")) {
        const trimmed = line.trim()
        if (trimmed && !trimmed.startsWith("#")) {
          const depMatch = trimmed.match(/^([a-zA-Z0-9_-]+)\s*=\s*(.*)$/)
          if (depMatch) {
            deps[depMatch[1]] = depMatch[2].replace(/['"]/g, "").trim()
          }
        }
      }
    }

    return {
      name: nameMatch?.[1],
      version: versionMatch?.[1],
      dependencies: deps,
    }
  } catch {
    return null
  }
}

async function readGoMod(dir: string): Promise<{ module: string; dependencies: Record<string, string> } | null> {
  try {
    const raw = await fs.readFile(path.join(dir, "go.mod"), "utf8")
    const moduleMatch = raw.match(/^\s*module\s+([^\s]+)/m)
    const deps: Record<string, string> = {}

    const requireMatch = raw.match(/require\s*\(([\s\S]*?)\)/)
    if (requireMatch?.[1]) {
      for (const line of requireMatch[1].split("\n")) {
        const parts = line.trim().split(/\s+/)
        if (parts.length >= 2 && !parts[0].startsWith("//")) {
          deps[parts[0]] = parts[1]
        }
      }
    }

    return {
      module: moduleMatch?.[1] || path.basename(dir),
      dependencies: deps,
    }
  } catch {
    return null
  }
}

async function getCanonicalPath(p: string): Promise<string> {
  try {
    return await fs.realpath(p)
  } catch {
    return path.resolve(p)
  }
}
