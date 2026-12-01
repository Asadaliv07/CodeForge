/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — AST Source Parser Dispatcher
 */

import ts from "typescript"
import path from "node:path"
import type { FileStructuralInfo, FileParseStatus } from "./types.js"
import { extractSymbolsFromSourceFile } from "./extractor.js"
import { extractImportsAndExports, type ResolutionContext } from "./imports.js"
import { isSensitiveFile } from "../directory-scanner.js"

export interface ParseSourceOptions {
  /** Relative file path within the project workspace */
  relFilePath: string
  /** UTF-8 source file contents */
  content: string
  /** Optional resolution context for resolving relative imports against workspace files */
  resolutionContext?: ResolutionContext
}

/**
 * Parses a single source code file using the TypeScript AST parser where supported.
 * For unsupported languages, preserves language metadata and returns an explicit status.
 */
export function parseSourceFile(options: ParseSourceOptions): FileStructuralInfo {
  const { relFilePath, content, resolutionContext } = options
  const ext = path.extname(relFilePath).toLowerCase()
  const linesOfCode = countLinesOfCode(content)

  // 1. Security check: strictly shield sensitive/secret files
  if (isSensitiveFile(relFilePath)) {
    return {
      filePath: relFilePath,
      language: detectLanguageFromExtension(ext),
      status: "skipped_excluded",
      symbols: [],
      imports: [],
      exports: [],
      error: "File excluded due to security policy (credential/secret protection)",
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode,
      },
    }
  }

  // 2. Safety check: reject oversized files (> 2 MB) to prevent OOM
  const MAX_SOURCE_BYTES = 2 * 1024 * 1024
  const byteLength = Buffer.byteLength(content, "utf8")
  if (byteLength > MAX_SOURCE_BYTES) {
    return {
      filePath: relFilePath,
      language: detectLanguageFromExtension(ext),
      status: "skipped_oversized",
      symbols: [],
      imports: [],
      exports: [],
      error: `File size (${byteLength} bytes) exceeds maximum parse ceiling (2 MB)`,
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode,
      },
    }
  }

  // 3. Determine ScriptKind and language
  const { language, scriptKind, isSupported } = resolveParserTarget(ext)

  if (!isSupported || scriptKind === undefined) {
    return {
      filePath: relFilePath,
      language,
      status: "unsupported_language",
      symbols: [],
      imports: [],
      exports: [],
      error: `Language '${language}' does not have an active AST parser in Phase 7.2`,
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode,
      },
    }
  }

  // 3. Handle empty source files
  if (!content.trim()) {
    return {
      filePath: relFilePath,
      language,
      status: "success",
      symbols: [],
      imports: [],
      exports: [],
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode: 0,
      },
    }
  }

  // 4. Parse using TypeScript Compiler API
  try {
    const sourceFile = ts.createSourceFile(
      relFilePath,
      content,
      ts.ScriptTarget.Latest,
      true, // setParentNodes
      scriptKind,
    )

    // Check if source file has parse diagnostics (syntax errors)
    const diagnostics = (sourceFile as any).parseDiagnostics as readonly ts.Diagnostic[] | undefined
    const hasSyntaxErrors = diagnostics !== undefined && diagnostics.length > 0

    // Extract imports and exports
    const { imports, exports } = extractImportsAndExports(sourceFile, relFilePath, resolutionContext)

    // Extract hierarchical symbols
    const symbols = extractSymbolsFromSourceFile(sourceFile, {
      relFilePath,
      language,
    })

    const status: FileParseStatus = hasSyntaxErrors ? "partial" : "success"
    const errorMessage = hasSyntaxErrors
      ? `Encountered ${diagnostics!.length} syntax diagnostics during AST parsing`
      : undefined

    return {
      filePath: relFilePath,
      language,
      status,
      symbols,
      imports,
      exports,
      error: errorMessage,
      stats: {
        symbolCount: symbols.length,
        importCount: imports.length,
        exportCount: exports.length,
        linesOfCode,
      },
    }
  } catch (err: any) {
    // Parser must never crash the engine on malformed or binary inputs
    return {
      filePath: relFilePath,
      language,
      status: "error",
      symbols: [],
      imports: [],
      exports: [],
      error: err?.message ? `AST parser error: ${err.message}` : "Unknown AST parsing error",
      stats: {
        symbolCount: 0,
        importCount: 0,
        exportCount: 0,
        linesOfCode,
      },
    }
  }
}

/**
 * Resolves the TypeScript ScriptKind and language classification from a file extension.
 */
function resolveParserTarget(ext: string): {
  language: string
  scriptKind?: ts.ScriptKind
  isSupported: boolean
} {
  switch (ext) {
    case ".ts":
    case ".mts":
    case ".cts":
      return { language: "TypeScript", scriptKind: ts.ScriptKind.TS, isSupported: true }
    case ".tsx":
      return { language: "TSX", scriptKind: ts.ScriptKind.TSX, isSupported: true }
    case ".js":
    case ".mjs":
    case ".cjs":
      return { language: "JavaScript", scriptKind: ts.ScriptKind.JS, isSupported: true }
    case ".jsx":
      return { language: "JSX", scriptKind: ts.ScriptKind.JSX, isSupported: true }
    default:
      return {
        language: detectLanguageFromExtension(ext),
        isSupported: false,
      }
  }
}

/**
 * Identifies language name for non-JS/TS files to preserve topology attribution.
 */
function detectLanguageFromExtension(ext: string): string {
  switch (ext) {
    case ".py":
      return "Python"
    case ".go":
      return "Go"
    case ".rs":
      return "Rust"
    case ".java":
      return "Java"
    case ".kt":
    case ".kts":
      return "Kotlin"
    case ".c":
    case ".h":
      return "C"
    case ".cpp":
    case ".cc":
    case ".cxx":
    case ".hpp":
      return "C++"
    case ".cs":
      return "C#"
    case ".rb":
      return "Ruby"
    case ".php":
      return "PHP"
    case ".swift":
      return "Swift"
    case ".json":
      return "JSON"
    case ".yaml":
    case ".yml":
      return "YAML"
    case ".toml":
      return "TOML"
    case ".md":
      return "Markdown"
    case ".html":
      return "HTML"
    case ".css":
      return "CSS"
    case ".scss":
      return "SCSS"
    case ".sql":
      return "SQL"
    case ".sh":
    case ".bash":
    case ".zsh":
      return "Shell"
    default:
      return "Unknown"
  }
}

function countLinesOfCode(content: string): number {
  if (!content) return 0
  let lines = 1
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) lines++
  }
  return lines
}
