import type { Dirent } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import type { ProjectTopology } from "../context/types.js"
import { scanProjectTopology } from "../context/workspace-topology.js"

export interface LanguageInfo {
  readonly name: string
  readonly extension: string
  readonly isPrimary: boolean
}

export interface ProjectMetadata {
  readonly name: string
  readonly rootPath: string
  readonly languages: readonly LanguageInfo[]
  readonly frameworks: readonly string[]
  readonly packageManagers: readonly string[]
  readonly dependencies: Readonly<Record<string, string>>
  readonly devDependencies: Readonly<Record<string, string>>
  readonly configFiles: readonly string[]
  readonly entryPoints: readonly string[]
  readonly testDirectories: readonly string[]
  readonly buildScripts: Readonly<Record<string, string>>
  readonly documentationFiles: readonly string[]
  readonly collectedAt: number
  readonly topology?: ProjectTopology
}

// In-memory cache with 60-second TTL to avoid costly repeated disk traversals
const METADATA_CACHE = new Map<string, { metadata: ProjectMetadata; timestamp: number }>()
const CACHE_TTL_MS = 60_000

/**
 * Collects project metadata in a read-only, non-destructive manner.
 */
export async function collectProjectMetadata(rootPath: string): Promise<ProjectMetadata> {
  const cached = METADATA_CACHE.get(rootPath)
  const now = Date.now()
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.metadata
  }

  const projectName = path.basename(rootPath)
  const rootEntries = await safeReadDir(rootPath)
  const entryNames = new Set(rootEntries.map((e) => e.name))

  // Configuration files detection
  const KNOWN_CONFIGS = [
    "package.json",
    "tsconfig.json",
    "turbo.json",
    "vite.config.ts",
    "vite.config.js",
    "vite.config.mjs",
    "electron.vite.config.ts",
    "electron-builder.config.ts",
    "Cargo.toml",
    "pyproject.toml",
    "requirements.txt",
    "go.mod",
    "pom.xml",
    "build.gradle",
    "docker-compose.yml",
    "Dockerfile",
    ".gitignore",
    ".editorconfig",
    "biome.json",
    "eslint.config.js",
    "eslint.config.mjs",
  ]
  const configFiles = KNOWN_CONFIGS.filter((cfg) => entryNames.has(cfg))

  // Documentation detection
  const KNOWN_DOCS = [
    "README.md",
    "README",
    "CONTRIBUTING.md",
    "CHANGELOG.md",
    "LICENSE",
    "NOTICE.md",
    "ARCHITECTURE.md",
  ]
  const documentationFiles = KNOWN_DOCS.filter((doc) => entryNames.has(doc))

  // Package managers detection
  const packageManagers: string[] = []
  if (entryNames.has("bun.lock") || entryNames.has("bun.lockb")) packageManagers.push("bun")
  if (entryNames.has("pnpm-lock.yaml")) packageManagers.push("pnpm")
  if (entryNames.has("package-lock.json")) packageManagers.push("npm")
  if (entryNames.has("yarn.lock")) packageManagers.push("yarn")
  if (entryNames.has("Cargo.lock")) packageManagers.push("cargo")
  if (entryNames.has("poetry.lock")) packageManagers.push("poetry")
  if (entryNames.has("uv.lock")) packageManagers.push("uv")

  // Dependencies and scripts from package.json
  let dependencies: Record<string, string> = {}
  let devDependencies: Record<string, string> = {}
  let buildScripts: Record<string, string> = {}
  let manifestName = projectName

  if (entryNames.has("package.json")) {
    try {
      const pkgRaw = await fs.readFile(path.join(rootPath, "package.json"), "utf8")
      const pkg = JSON.parse(pkgRaw)
      if (pkg.name && typeof pkg.name === "string") manifestName = pkg.name
      if (pkg.dependencies && typeof pkg.dependencies === "object") dependencies = { ...pkg.dependencies }
      if (pkg.devDependencies && typeof pkg.devDependencies === "object") devDependencies = { ...pkg.devDependencies }
      if (pkg.scripts && typeof pkg.scripts === "object") buildScripts = { ...pkg.scripts }
    } catch {
      // Ignore malformed json
    }
  }

  // Frameworks detection
  const allDeps = { ...dependencies, ...devDependencies }
  const frameworks: string[] = []
  const FRAMEWORK_MATCHERS: Record<string, string[]> = {
    Solid: ["solid-js", "@solidjs/router"],
    React: ["react", "react-dom"],
    Next: ["next"],
    Vue: ["vue", "nuxt"],
    Svelte: ["svelte"],
    Express: ["express"],
    Fastify: ["fastify"],
    Effect: ["effect", "@effect/platform"],
    Electron: ["electron", "electron-builder", "electron-vite"],
    TailwindCSS: ["tailwindcss", "@tailwindcss/vite"],
    Turbo: ["turbo"],
    Vite: ["vite"],
  }

  for (const [name, depList] of Object.entries(FRAMEWORK_MATCHERS)) {
    if (depList.some((d) => allDeps[d] !== undefined)) {
      frameworks.push(name)
    }
  }

  // Languages detection
  const languages: LanguageInfo[] = []
  const hasTs = entryNames.has("tsconfig.json") || Object.keys(allDeps).some((d) => d.includes("typescript"))
  if (hasTs) {
    languages.push({ name: "TypeScript", extension: ".ts", isPrimary: true })
  }
  if (entryNames.has("package.json")) {
    languages.push({ name: "JavaScript", extension: ".js", isPrimary: !hasTs })
  }
  if (entryNames.has("Cargo.toml")) {
    languages.push({ name: "Rust", extension: ".rs", isPrimary: languages.length === 0 })
  }
  if (entryNames.has("pyproject.toml") || entryNames.has("requirements.txt")) {
    languages.push({ name: "Python", extension: ".py", isPrimary: languages.length === 0 })
  }
  if (entryNames.has("go.mod")) {
    languages.push({ name: "Go", extension: ".go", isPrimary: languages.length === 0 })
  }

  // Test directories detection
  const KNOWN_TEST_DIRS = ["test", "tests", "__tests__", "spec", "src/test", "packages/app/test"]
  const testDirectories: string[] = []
  for (const tDir of KNOWN_TEST_DIRS) {
    if (await safeDirectoryExists(path.join(rootPath, tDir))) {
      testDirectories.push(tDir)
    }
  }

  // Entry points detection
  const KNOWN_ENTRY_POINTS = [
    "src/index.ts",
    "src/main.ts",
    "src/entry.tsx",
    "src/app.tsx",
    "index.ts",
    "index.js",
    "main.py",
    "app.py",
    "src/main.rs",
    "src/lib.rs",
  ]
  const entryPoints: string[] = []
  for (const ep of KNOWN_ENTRY_POINTS) {
    if (await safeFileExists(path.join(rootPath, ep))) {
      entryPoints.push(ep)
    }
  }

  const metadata: ProjectMetadata = {
    name: manifestName,
    rootPath,
    languages,
    frameworks,
    packageManagers,
    dependencies,
    devDependencies,
    configFiles,
    entryPoints,
    testDirectories,
    buildScripts,
    documentationFiles,
    collectedAt: now,
  }

  METADATA_CACHE.set(rootPath, { metadata, timestamp: now })
  return metadata
}

/**
 * Collects project metadata enriched with full workspace topology information.
 */
export async function collectEnrichedProjectMetadata(
  rootPath: string,
): Promise<ProjectMetadata & { topology: ProjectTopology }> {
  const base = await collectProjectMetadata(rootPath)
  const topology = await scanProjectTopology(rootPath)
  return {
    ...base,
    topology,
  }
}

/**
 * Clears the metadata cache for a given directory or clears all.
 */
export function clearProjectMetadataCache(rootPath?: string): void {
  if (rootPath) {
    METADATA_CACHE.delete(rootPath)
  } else {
    METADATA_CACHE.clear()
  }
}

async function safeReadDir(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

async function safeDirectoryExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p)
    return st.isDirectory()
  } catch {
    return false
  }
}

async function safeFileExists(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p)
    return st.isFile()
  } catch {
    return false
  }
}
