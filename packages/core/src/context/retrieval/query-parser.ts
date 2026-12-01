/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Deterministic Query Parser
 */

import type { SymbolKind } from "../symbols/types.js"
import type { ParsedQuery, QueryIntent } from "./types.js"

// Common file extensions in modern software projects
const FILE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".md",
  ".mdx",
  ".txt",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".c",
  ".cpp",
  ".h",
  ".css",
  ".scss",
  ".less",
  ".html",
  ".sql",
])

// Keyword-to-SymbolKind resolver function
export function getKindForKeyword(kw: string): SymbolKind | undefined {
  switch (kw) {
    case "function":
    case "fn":
    case "def":
      return "function"
    case "class":
      return "class"
    case "interface":
      return "interface"
    case "type":
    case "type_alias":
      return "type_alias"
    case "enum":
      return "enum"
    case "method":
      return "method"
    case "constructor":
      return "constructor"
    case "namespace":
    case "module":
      return "namespace"
    case "property":
      return "property"
    case "variable":
      return "variable"
    case "const":
    case "constant":
      return "constant"
    case "struct":
      return "struct"
    case "trait":
      return "trait"
    default:
      return undefined
  }
}

// Structural terms indicating relationship / topology search
const STRUCTURAL_KEYWORDS = new Set([
  "test",
  "tests",
  "spec",
  "specs",
  "testing",
  "import",
  "imports",
  "importers",
  "export",
  "exports",
  "dependency",
  "dependencies",
  "dependents",
  "callers",
  "references",
  "referencing",
  "entrypoint",
  "entrypoints",
  "main",
  "config",
  "configuration",
  "settings",
])

// Error tokens indicating error message search
const ERROR_INDICATORS = [
  "enoent",
  "typeerror",
  "syntaxerror",
  "referenceerror",
  "rangeerror",
  "cannot find module",
  "cannot read property",
  "is not a function",
  "uncaught",
  "failed with code",
  "null pointer",
  "exception",
  "unhandled rejection",
  "stack trace",
  "segmentation fault",
]

/**
 * Splits camelCase, PascalCase, snake_case, and kebab-case into constituent subwords.
 * Examples:
 *   "UserService" -> ["user", "service"]
 *   "retryRequest" -> ["retry", "request"]
 *   "XMLHTTPRequest" -> ["xml", "http", "request"]
 *   "MAX_RETRY_COUNT" -> ["max", "retry", "count"]
 *   "user_by_id" -> ["user", "by", "id"]
 */
export function splitIdentifier(identifier: string): string[] {
  if (!identifier || typeof identifier !== "string") return []

  // Replace separators (underscores, dashes, dots) with spaces
  const cleaned = identifier.replace(/[._-]+/g, " ")

  // Split on camelCase / PascalCase boundaries
  // 1) Between lowercase and uppercase (e.g. "user" and "Service")
  // 2) Between multiple uppercase and a lowercase (e.g. "XML" and "Http")
  const withSpaces = cleaned.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z0-9])/g, "$1 $2")

  return withSpaces
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0)
}

/**
 * Checks if a string is a valid single programming identifier.
 */
export function isProgrammingIdentifier(token: string): boolean {
  if (!token) return false
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(token)
}

/**
 * Deterministically parses, normalizes, and classifies a search query for code retrieval.
 */
export function parseQuery(rawQuery: string): ParsedQuery {
  const queryText = (rawQuery ?? "").trim()
  if (queryText.length === 0) {
    return {
      rawQuery: "",
      normalizedQuery: "",
      identifiers: [],
      subwords: [],
      paths: [],
      extensions: [],
      phrases: [],
      keywords: [],
      targetKinds: [],
      intent: "general",
      isExactIdentifier: false,
    }
  }

  // 1. Extract quoted phrases
  const phrases: string[] = []
  const phraseRegex = /["']([^"']+)["']/g
  let phraseMatch: RegExpExecArray | null
  while ((phraseMatch = phraseRegex.exec(queryText)) !== null) {
    if (phraseMatch[1].trim().length > 0) {
      phrases.push(phraseMatch[1].trim())
    }
  }

  // Text with phrases extracted
  const unquotedText = queryText.replace(phraseRegex, " ").trim()

  // 2. Tokenize raw tokens
  const rawTokens = unquotedText.split(/\s+/).filter((t) => t.length > 0)

  const identifiers: string[] = []
  const subwordSet = new Set<string>()
  const paths: string[] = []
  const extensions: string[] = []
  const keywords: string[] = []
  const targetKindSet = new Set<SymbolKind>()

  // 3. Process each token
  for (const token of rawTokens) {
    const cleanToken = token.replace(/^[^\w./\\-]+|[^\w./\\-]+$/g, "")
    if (!cleanToken) continue

    const lower = cleanToken.toLowerCase()

    // A. Check for file path patterns (contains slash or dot followed by known extension)
    const hasSlash = cleanToken.includes("/") || cleanToken.includes("\\")
    const extMatch = cleanToken.match(/\.([a-zA-Z0-9]+)$/)
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : null

    if (hasSlash || (ext && FILE_EXTENSIONS.has(ext))) {
      paths.push(cleanToken.replace(/\\/g, "/"))
      if (ext && FILE_EXTENSIONS.has(ext)) {
        extensions.push(ext)
      }
      // Also extract the filename without extension as an identifier candidate
      const basename = cleanToken
        .split(/[/\\]/)
        .pop()
        ?.replace(/\.[^.]+$/, "")
      if (basename && isProgrammingIdentifier(basename)) {
        identifiers.push(basename)
        for (const sub of splitIdentifier(basename)) {
          subwordSet.add(sub)
        }
      }
      continue
    }

    // B. Check for explicit file extension token (e.g. ".ts", "ts")
    if (cleanToken.startsWith(".") && FILE_EXTENSIONS.has(lower)) {
      extensions.push(lower)
      continue
    }

    // C. Check for structural or kind keywords
    const matchedKind = getKindForKeyword(lower)
    if (matchedKind) {
      keywords.push(lower)
      targetKindSet.add(matchedKind)
      continue
    }
    if (STRUCTURAL_KEYWORDS.has(lower)) {
      keywords.push(lower)
      continue
    }

    // D. Check for code identifier (camelCase, PascalCase, snake_case, etc.)
    if (isProgrammingIdentifier(cleanToken) && /[a-zA-Z0-9]/.test(cleanToken)) {
      identifiers.push(cleanToken)
      for (const sub of splitIdentifier(cleanToken)) {
        subwordSet.add(sub)
      }
    } else {
      // Natural language word or punctuated token
      const subwords = splitIdentifier(cleanToken)
      for (const sub of subwords) {
        if (/[a-zA-Z0-9]/.test(sub)) {
          subwordSet.add(sub)
        }
      }
    }
  }

  // Also split terms from phrases
  for (const phrase of phrases) {
    for (const sub of splitIdentifier(phrase)) {
      subwordSet.add(sub)
    }
  }

  // 4. Intent Classification
  let intent: QueryIntent = "general"
  const lowerQuery = queryText.toLowerCase()

  const ERROR_CODE_REGEX = /^(?:E|TS|ERR|RUSTC)\d{3,5}$/i
  const ERR_SYMBOL_REGEX = /^ERR_[A-Z0-9_]+$/
  const isErrorCode = rawTokens.length === 1 && (ERROR_CODE_REGEX.test(queryText) || ERR_SYMBOL_REGEX.test(queryText))

  const isSingleId =
    rawTokens.length === 1 &&
    isProgrammingIdentifier(queryText) &&
    /[a-zA-Z0-9]/.test(queryText) &&
    !getKindForKeyword(lowerQuery) &&
    !STRUCTURAL_KEYWORDS.has(lowerQuery) &&
    !isErrorCode

  const isKindQualifiedId =
    rawTokens.length === 2 && targetKindSet.size === 1 && identifiers.length === 1 && paths.length === 0

  const isExactId = isSingleId || isKindQualifiedId

  const hasErrorPattern = isErrorCode || ERROR_INDICATORS.some((indicator) => lowerQuery.includes(indicator))
  const hasActionVerb =
    /^(?:retry|validate|authenticate|handle|calculate|convert|format|process|run|execute|connect|parse|build|check)\b/i.test(
      lowerQuery,
    )

  if (hasErrorPattern) {
    intent = "error_message"
  } else if (isExactId) {
    intent = "exact_symbol"
  } else if (paths.length > 0 && rawTokens.length <= 3) {
    intent = "path"
  } else if (
    keywords.some((k) =>
      ["test", "tests", "spec", "specs", "import", "imports", "importers", "dependency", "dependencies"].includes(k),
    )
  ) {
    intent = "structural"
  } else if (
    lowerQuery.startsWith("where ") ||
    lowerQuery.startsWith("how ") ||
    lowerQuery.startsWith("find ") ||
    lowerQuery.startsWith("locate ") ||
    (lowerQuery.includes("?") && rawTokens.length >= 2) ||
    (hasActionVerb && rawTokens.length >= 3 && paths.length === 0)
  ) {
    intent = "conceptual"
  }

  // 5. Normalized query string
  const normalizedQuery = [
    ...identifiers,
    ...paths,
    ...phrases.map((p) => `"${p}"`),
    ...Array.from(subwordSet).filter((s) => !identifiers.includes(s)),
  ].join(" ")

  return {
    rawQuery: queryText,
    normalizedQuery: normalizedQuery || queryText,
    identifiers: Array.from(new Set(identifiers)),
    subwords: Array.from(subwordSet),
    paths: Array.from(new Set(paths)),
    extensions: Array.from(new Set(extensions)),
    phrases,
    keywords: Array.from(new Set(keywords)),
    targetKinds: Array.from(targetKindSet),
    intent,
    isExactIdentifier: isExactId,
  }
}
