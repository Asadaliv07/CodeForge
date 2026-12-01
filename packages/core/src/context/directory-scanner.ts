/**
 * OpenForge Context Intelligence Engine (OCIE) - Directory Scanner
 * Safe, bounded, concurrent directory scanner that classifies files and directories,
 * enforces strict workspace boundary confinement on symlinks, respects .gitignore,
 * and shields secret credentials and environment files from being accessed.
 */

import type { Dirent } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import type {
  DirectoryCategory,
  DirectoryNode,
  ExclusionInfo,
  FileCategory,
  FileNode,
  TopologyScanOptions,
} from "./types.js"

// Binary file extensions
const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".webp",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".7z",
  ".rar",
  ".wasm",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".dmg",
  ".iso",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".mp3",
  ".mp4",
  ".wav",
  ".mov",
  ".db",
  ".sqlite",
  ".sqlite3",
])

// Sensitive files that MUST NEVER have their contents read or be indexed
const SENSITIVE_FILE_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.test",
  ".env.staging",
  ".env.production",
  "id_rsa",
  "id_ed25519",
  "id_dsa",
  "id_ecdsa",
  "credentials.json",
  "secrets.json",
  "auth.json",
  ".netrc",
  ".npmrc",
])

const SENSITIVE_EXTENSIONS = new Set([".pem", ".key", ".pfx", ".pkcs12"])

// Safe template files that are allowed to be noted as configuration (not secrets)
const SAFE_ENV_TEMPLATES = new Set([".env.example", ".env.sample", ".env.template", ".env.defaults"])

// Default directory exclusions
const DEFAULT_EXCLUDED_DIRS = new Set([
  "node_modules",
  "vendor",
  ".venv",
  "venv",
  "env",
  ".pnpm-store",
  ".git",
  ".hg",
  ".svn",
  ".openforge",
  ".opencode",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".output",
  ".turbo",
  "target",
  "coverage",
  ".cache",
  ".parcel-cache",
])

export interface ScanResult {
  readonly files: readonly FileNode[]
  readonly directories: readonly DirectoryNode[]
  readonly exclusions: ExclusionInfo
}

/**
 * Scans a project directory structure safely and produces classified file and directory nodes.
 */
export async function scanDirectoryTopology(rootPath: string, options?: TopologyScanOptions): Promise<ScanResult> {
  const canonicalRoot = await getCanonicalPath(path.resolve(rootPath))
  const maxDepth = options?.maxDepth ?? 12
  const maxFiles = options?.maxFiles ?? 50_000
  const additionalExclusions = new Set(options?.additionalExclusions ?? [])

  // Read .gitignore if requested (default true)
  const respectGitignore = options?.respectGitignore !== false
  const gitignoreEngine = new GitignoreEngine()
  if (respectGitignore) {
    try {
      const rootContent = await fs.readFile(path.join(canonicalRoot, ".gitignore"), "utf8")
      gitignoreEngine.addRules(rootContent, "")
    } catch {}
  }

  const files: FileNode[] = []
  const directories: DirectoryNode[] = []
  const sensitiveFilesExcluded: string[] = []
  const escapedSymlinksExcluded: string[] = []
  let excludedDirectoriesCount = 0
  let excludedFilesCount = 0

  // Track visited canonical directory paths to prevent infinite loops (e.g. cyclic symlinks)
  const visitedCanonicalDirs = new Set<string>()

  // Queue-based BFS traversal to keep concurrency and memory bounded
  interface QueueItem {
    readonly dirPath: string
    readonly relativeDir: string
    readonly depth: number
  }

  const queue: QueueItem[] = [
    {
      dirPath: canonicalRoot,
      relativeDir: "",
      depth: 0,
    },
  ]

  // Add root directory node
  directories.push({
    relativePath: "",
    category: "root",
    fileCount: 0,
    subDirectoryCount: 0,
  })

  while (queue.length > 0 && files.length < maxFiles) {
    const item = queue.shift()!
    const canonicalDir = await getCanonicalPath(item.dirPath)

    if (visitedCanonicalDirs.has(canonicalDir)) {
      continue
    }
    visitedCanonicalDirs.add(canonicalDir)

    let entries: Dirent[]
    try {
      entries = await fs.readdir(item.dirPath, { withFileTypes: true })
    } catch {
      // Inaccessible directory (EACCES, ENOENT, EPERM) - skip safely
      continue
    }

    // Check for scoped nested .gitignore in this directory
    if (respectGitignore) {
      const hasGitignore = entries.some((e) => e.name === ".gitignore" && (e.isFile() || e.isSymbolicLink()))
      if (hasGitignore) {
        try {
          const content = await fs.readFile(path.join(item.dirPath, ".gitignore"), "utf8")
          gitignoreEngine.addRules(content, item.relativeDir)
        } catch {}
      }
    }

    let dirFileCount = 0
    let dirSubDirCount = 0

    for (const entry of entries) {
      const entryName = entry.name
      const entryRelPath = item.relativeDir ? `${item.relativeDir}/${entryName}` : entryName
      const fullPath = path.join(item.dirPath, entryName)

      // 1. Check for sensitive files (passwords, private keys, .env)
      if (isSensitiveFile(entryName)) {
        sensitiveFilesExcluded.push(entryRelPath)
        excludedFilesCount++
        continue
      }

      // 2. Handle Symlinks (strict workspace confinement)
      if (entry.isSymbolicLink()) {
        try {
          const targetCanonical = await fs.realpath(fullPath)
          if (!isWithinWorkspace(targetCanonical, canonicalRoot)) {
            escapedSymlinksExcluded.push(entryRelPath)
            continue
          }
        } catch {
          // Broken or unreadable symlink - skip
          continue
        }
      }

      // 3. Check gitignore and directory exclusion filters
      const isDir = entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(fullPath)))

      if (isDir) {
        if (
          DEFAULT_EXCLUDED_DIRS.has(entryName) ||
          additionalExclusions.has(entryName) ||
          gitignoreEngine.isIgnored(entryRelPath, true)
        ) {
          excludedDirectoriesCount++
          continue
        }

        dirSubDirCount++
        const category = classifyDirectory(entryName, entryRelPath)
        directories.push({
          relativePath: entryRelPath,
          category,
          fileCount: 0,
          subDirectoryCount: 0,
        })

        if (item.depth < maxDepth) {
          queue.push({
            dirPath: fullPath,
            relativeDir: entryRelPath,
            depth: item.depth + 1,
          })
        }
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (gitignoreEngine.isIgnored(entryRelPath, false)) {
          excludedFilesCount++
          continue
        }

        dirFileCount++
        try {
          const stat = await fs.stat(fullPath)
          const ext = path.extname(entryName).toLowerCase()
          const isBinary = BINARY_EXTENSIONS.has(ext)
          const category = classifyFile(entryName, entryRelPath, ext)

          files.push({
            relativePath: entryRelPath,
            extension: ext,
            size: stat.size,
            mtimeMs: stat.mtimeMs,
            isIgnored: false,
            isBinary,
            category,
          })

          if (files.length >= maxFiles) {
            break
          }
        } catch {
          // Inaccessible file - skip
          excludedFilesCount++
        }
      }
    }

    // Update directory counts on the matching directory node
    const matchingDir = directories.find((d) => d.relativePath === item.relativeDir)
    if (matchingDir) {
      ;(matchingDir as any).fileCount = dirFileCount
      ;(matchingDir as any).subDirectoryCount = dirSubDirCount
    }
  }

  return {
    files,
    directories,
    exclusions: {
      ignoredPatterns: respectGitignore ? ["read from .gitignore"] : [],
      excludedDirectoriesCount,
      excludedFilesCount,
      sensitiveFilesExcluded,
      escapedSymlinksExcluded,
    },
  }
}

/**
 * Checks if a filename matches sensitive credentials or secret-bearing patterns.
 */
export function isSensitiveFile(filename: string): boolean {
  const base = path.basename(filename)
  if (SAFE_ENV_TEMPLATES.has(base) || SAFE_ENV_TEMPLATES.has(filename)) {
    return false
  }
  if (SENSITIVE_FILE_NAMES.has(base) || SENSITIVE_FILE_NAMES.has(filename)) {
    return true
  }
  const ext = path.extname(base).toLowerCase()
  if (SENSITIVE_EXTENSIONS.has(ext)) {
    return true
  }
  if ((base.startsWith(".env.") || filename.startsWith(".env.")) && !SAFE_ENV_TEMPLATES.has(base)) {
    return true
  }
  return false
}

/**
 * Confirms that a canonical target path is located strictly within canonical root.
 */
export function isWithinWorkspace(target: string, root: string): boolean {
  const relative = path.relative(root, target)
  return !relative.startsWith("..") && !path.isAbsolute(relative)
}

/**
 * Resolves the canonical real path of a directory or file.
 */
async function getCanonicalPath(p: string): Promise<string> {
  try {
    return await fs.realpath(p)
  } catch {
    return path.resolve(p)
  }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    const st = await fs.stat(p)
    return st.isDirectory()
  } catch {
    return false
  }
}

/**
 * Classifies a directory into a standard structural category.
 */
function classifyDirectory(dirName: string, relPath: string): DirectoryCategory {
  const lower = dirName.toLowerCase()
  if (lower === "src" || lower === "lib" || lower === "app" || lower === "core" || lower === "internal") {
    return "source"
  }
  if (lower === "test" || lower === "tests" || lower === "__tests__" || lower === "spec" || lower === "e2e") {
    return "test"
  }
  if (lower === "packages" || lower === "apps" || lower === "crates" || lower === "modules" || lower === "libs") {
    return "packages"
  }
  if (lower === "docs" || lower === "doc" || lower === "documentation") {
    return "documentation"
  }
  if (lower === ".github" || lower === ".vscode" || lower === "config" || lower === ".openforge") {
    return "config"
  }
  if (DEFAULT_EXCLUDED_DIRS.has(lower)) {
    return lower === "node_modules" || lower === "vendor" ? "dependency" : "generated"
  }
  return "other"
}

/**
 * Classifies a file into a functional category.
 */
function classifyFile(fileName: string, relPath: string, ext: string): FileCategory {
  const lower = fileName.toLowerCase()
  const lowerRel = relPath.toLowerCase()

  if (
    lowerRel.includes(".test.") ||
    lowerRel.includes(".spec.") ||
    lowerRel.includes("_test.") ||
    lowerRel.includes("_spec.") ||
    lowerRel.startsWith("test/") ||
    lowerRel.startsWith("tests/") ||
    lowerRel.startsWith("__tests__/")
  ) {
    return "test"
  }

  if (
    ext === ".md" ||
    ext === ".markdown" ||
    ext === ".rst" ||
    lower.startsWith("readme") ||
    lower.startsWith("license") ||
    lower.startsWith("notice") ||
    lower.startsWith("contributing") ||
    lower.startsWith("changelog")
  ) {
    return "documentation"
  }

  if (
    lower.includes("config") ||
    lower === "package.json" ||
    lower === "cargo.toml" ||
    lower === "go.mod" ||
    lower === "pyproject.toml" ||
    lower === "dockerfile" ||
    lower.startsWith("docker-compose") ||
    ext === ".json" ||
    ext === ".yaml" ||
    ext === ".yml" ||
    ext === ".toml" ||
    SAFE_ENV_TEMPLATES.has(lower)
  ) {
    return "config"
  }

  if (
    ext === ".ts" ||
    ext === ".tsx" ||
    ext === ".js" ||
    ext === ".jsx" ||
    ext === ".py" ||
    ext === ".go" ||
    ext === ".rs" ||
    ext === ".java" ||
    ext === ".kt" ||
    ext === ".c" ||
    ext === ".cpp" ||
    ext === ".cs" ||
    ext === ".php" ||
    ext === ".rb" ||
    ext === ".swift" ||
    ext === ".dart" ||
    ext === ".sh" ||
    ext === ".sql" ||
    ext === ".html" ||
    ext === ".css" ||
    ext === ".scss"
  ) {
    return "source"
  }

  if (BINARY_EXTENSIONS.has(ext)) {
    return "asset"
  }

  return "unknown"
}

export interface GitignoreRule {
  readonly scope: string
  readonly pattern: RegExp
  readonly isNegated: boolean
  readonly directoryOnly: boolean
}

/**
 * Hierarchical gitignore engine supporting root and nested .gitignore files,
 * directory-only patterns, anchoring, wildcards, negation re-inclusions, and escaped spaces.
 */
export class GitignoreEngine {
  private readonly rules: GitignoreRule[] = []

  addRules(content: string, scope: string = ""): void {
    const cleanScope = scope ? scope.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") : ""
    const lines = content.split("\n")

    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, "")
      if (!line || line.startsWith("#")) continue

      // Trailing spaces are ignored unless escaped with backslash
      let trimmed = line.replace(/([^\\])\s+$/, "$1")
      trimmed = trimmed.replace(/\\ /g, " ")
      if (!trimmed) continue

      let isNegated = false
      let patternStr = trimmed
      if (patternStr.startsWith("!")) {
        isNegated = true
        patternStr = patternStr.slice(1).trim()
      } else if (patternStr.startsWith("\\!")) {
        patternStr = patternStr.slice(1)
      } else if (patternStr.startsWith("\\#")) {
        patternStr = patternStr.slice(1)
      }
      if (!patternStr) continue

      let directoryOnly = false
      if (patternStr.endsWith("/")) {
        directoryOnly = true
        patternStr = patternStr.slice(0, -1)
      }

      // In Git: if there is a slash at beginning or middle, pattern is anchored to .gitignore scope.
      // If no slash, pattern matches any basename/subpath within scope.
      const hasSlash = patternStr.includes("/")
      const isAnchored = hasSlash || patternStr.startsWith("/")

      const cleanPattern = patternStr.startsWith("/") ? patternStr.slice(1) : patternStr

      // Convert glob to regex
      let regexStr = cleanPattern
        .replace(/[.+^${}()|[\]\\]/g, "\\$&")
        .replace(/\/\*\*\//g, "/(?:.*/)?")
        .replace(/^\*\*\//g, "(?:.*/)?")
        .replace(/\/\*\*$/g, "(?:/.*)?")
        .replace(/\*\*/g, ".*")
        .replace(/\*/g, "[^/]*")
        .replace(/\?/g, "[^/]")

      if (isAnchored) {
        regexStr = `^${regexStr}(?:/.*)?$`
      } else {
        regexStr = `(?:^|/)${regexStr}(?:/.*)?$`
      }

      try {
        this.rules.push({
          scope: cleanScope,
          pattern: new RegExp(regexStr),
          isNegated,
          directoryOnly,
        })
      } catch {
        // Ignore invalid regex patterns
      }
    }
  }

  isIgnored(relPath: string, isDirectory: boolean): boolean {
    const normalized = relPath.replace(/\\/g, "/")
    let ignored = false

    for (const rule of this.rules) {
      if (rule.directoryOnly && !isDirectory) {
        continue
      }

      let testPath = normalized
      if (rule.scope) {
        if (normalized === rule.scope) {
          testPath = ""
        } else if (normalized.startsWith(rule.scope + "/")) {
          testPath = normalized.slice(rule.scope.length + 1)
        } else {
          // Path is outside this rule's scope
          continue
        }
      }

      if (rule.pattern.test(testPath)) {
        ignored = !rule.isNegated
      }
    }

    return ignored
  }
}
