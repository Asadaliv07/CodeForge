/**
 * OpenForge Context Intelligence Engine (OCIE) - Project Topology Types
 * Defines the strict, typed data models for repository organization,
 * workspaces, packages, languages, frameworks, entrypoints, and configurations.
 */

export interface ProjectRootInfo {
  readonly rootPath: string
  readonly isGit: boolean
  readonly isMonorepo: boolean
  readonly markers: readonly string[]
  readonly rootMarker: string
  readonly monorepoType?: "bun" | "pnpm" | "npm" | "yarn" | "lerna" | "cargo" | "go" | "turbo"
  readonly confidence: "confirmed" | "inferred"
}

export type DirectoryCategory =
  | "source"
  | "test"
  | "config"
  | "generated"
  | "dependency"
  | "packages"
  | "documentation"
  | "root"
  | "other"

export type FileCategory = "source" | "test" | "config" | "documentation" | "build" | "asset" | "unknown"

export interface FileNode {
  readonly relativePath: string
  readonly extension: string
  readonly size: number
  readonly mtimeMs: number
  readonly isIgnored: boolean
  readonly isBinary: boolean
  readonly language?: string
  readonly category: FileCategory
}

export interface DirectoryNode {
  readonly relativePath: string
  readonly category: DirectoryCategory
  readonly fileCount: number
  readonly subDirectoryCount: number
}

export interface LanguageDetection {
  readonly name: string
  readonly extension: string
  readonly fileCount: number
  readonly percentage: number
  readonly isPrimary: boolean
  readonly confidence: "confirmed" | "inferred"
  readonly evidence: string
}

export interface FrameworkDetection {
  readonly name: string
  readonly category: "frontend" | "backend" | "fullstack" | "desktop" | "mobile" | "tooling" | "styling" | "other"
  readonly version?: string
  readonly confidence: "confirmed" | "inferred"
  readonly evidence: string
}

export interface PackageInfo {
  readonly name: string
  readonly relativePath: string
  readonly manifestPath: string
  readonly version?: string
  readonly language?: string
  readonly dependencies: Readonly<Record<string, string>>
  readonly devDependencies: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly scripts: Readonly<Record<string, string>>
  readonly packageManager?: "bun" | "pnpm" | "npm" | "yarn" | "cargo" | "go"
  readonly isRoot: boolean
  readonly internalDependencies: readonly string[]
  readonly externalDependencies: readonly string[]
}

export interface DependencyEdge {
  readonly from: string
  readonly to: string
  readonly type: "internal" | "external"
  readonly version?: string
}

export interface DependencyGraph {
  readonly nodes: readonly string[]
  readonly edges: readonly DependencyEdge[]
  readonly cycles: readonly (readonly string[])[]
  readonly isAcyclic: boolean
  readonly topologicalOrder: readonly string[]
  readonly unresolvedDependencies: readonly string[]
}

export type EntryPointKind = "main" | "cli" | "server" | "frontend" | "test" | "export"

export interface EntryPointInfo {
  readonly path: string
  readonly kind: EntryPointKind
  readonly confidence: "confirmed" | "inferred"
  readonly evidence: string
  readonly package?: string
}

export type ConfigKind =
  | "build"
  | "language"
  | "linter"
  | "formatter"
  | "test"
  | "container"
  | "vcs"
  | "environment"
  | "framework"
  | "other"

export interface ConfigFileInfo {
  readonly path: string
  readonly kind: ConfigKind
  readonly scope: "workspace" | "package"
  readonly format: "json" | "yaml" | "toml" | "js" | "ts" | "other"
  readonly package?: string
}

export interface ExclusionInfo {
  readonly ignoredPatterns: readonly string[]
  readonly excludedDirectoriesCount: number
  readonly excludedFilesCount: number
  readonly sensitiveFilesExcluded: readonly string[]
  readonly escapedSymlinksExcluded: readonly string[]
}

export interface TopologyStats {
  readonly totalFilesScanned: number
  readonly totalDirectoriesScanned: number
  readonly totalPackages: number
  readonly totalDependencies: number
  readonly primaryLanguage: string
  readonly sourceLinesEstimate: number
}

export interface ScanMetadata {
  readonly scannedAt: number
  readonly scanDurationMs: number
  readonly scannerVersion: string
}

export interface ProjectTopology {
  readonly version: string
  readonly metadata: ScanMetadata
  readonly root: ProjectRootInfo
  readonly packages: readonly PackageInfo[]
  readonly dependencyGraph: DependencyGraph
  readonly languages: readonly LanguageDetection[]
  readonly frameworks: readonly FrameworkDetection[]
  readonly entryPoints: readonly EntryPointInfo[]
  readonly configFiles: readonly ConfigFileInfo[]
  readonly directories: readonly DirectoryNode[]
  readonly files: readonly FileNode[]
  readonly exclusions: ExclusionInfo
  readonly stats: TopologyStats
}

export interface TopologyScanOptions {
  readonly explicitRoot?: string
  readonly maxDepth?: number
  readonly maxFiles?: number
  readonly respectGitignore?: boolean
  readonly additionalExclusions?: readonly string[]
  readonly includeFileDetails?: boolean
  readonly includeDirectoryDetails?: boolean
  readonly forceRefresh?: boolean
}
