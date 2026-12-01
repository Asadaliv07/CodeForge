/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — AST-Based Code Structure & Symbol Extraction Types
 */

export type SymbolKind =
  | "function"
  | "class"
  | "method"
  | "constructor"
  | "interface"
  | "type_alias"
  | "enum"
  | "enum_member"
  | "variable"
  | "constant"
  | "property"
  | "accessor"
  | "namespace"
  | "module"
  | "struct"
  | "trait"
  | "other"

export type SymbolVisibility = "public" | "protected" | "private" | "internal"

export interface SourceLocation {
  /** Relative file path from workspace root */
  filePath: string
  /** 1-based start line */
  startLine: number
  /** 1-based start column */
  startColumn: number
  /** 1-based end line */
  endLine: number
  /** 1-based end column */
  endColumn: number
}

export interface CodeSymbol {
  /** Stable unique identifier: `${filePath}#${qualifiedName}:${kind}` */
  id: string
  /** Unqualified declaration name, e.g. "authenticate" */
  name: string
  /** Full qualified hierarchy name, e.g. "UserService.authenticate" */
  qualifiedName: string
  /** Classification of the declaration */
  kind: SymbolKind
  /** Source location bounding coordinates */
  location: SourceLocation
  /** Parent symbol identifier if enclosed (e.g. method inside class) */
  parentId?: string
  /** Whether declaration is exported from its file module */
  isExported: boolean
  /** Whether declaration is the default export */
  isDefaultExport?: boolean
  /** Member visibility (public, protected, private, internal) */
  visibility?: SymbolVisibility
  /** Whether the symbol is static */
  isStatic?: boolean
  /** Whether the symbol is abstract */
  isAbstract?: boolean
  /** Whether the symbol is async (for functions/methods) */
  isAsync?: boolean
  /** Clean function or method signature without complete implementation body */
  signature?: string
  /** Leading documentation comment (JSDoc or block doc) stripped of delimiters */
  docComment?: string
  /** Source language identified */
  language: string
  /** Extraction confidence level */
  confidence: "confirmed" | "inferred" | "partial"
}

export type ImportKind = "named" | "default" | "namespace" | "side_effect" | "type_only"

export interface ImportedSymbolItem {
  /** Name of the imported symbol as exported by the module, or "default" / "*" */
  name: string
  /** Local binding alias in the current file, if renamed */
  alias?: string
  /** Whether this individual specifier is marked as type-only */
  isTypeOnly?: boolean
}

export interface ImportStatement {
  /** Stable statement identifier: `${filePath}#import:${index}` */
  id: string
  /** Relative file path where import occurs */
  sourceFile: string
  /** Raw module specifier string (e.g. "./utils", "@opencode/core", "react") */
  moduleSpecifier: string
  /** Classification of import syntax */
  kind: ImportKind
  /** Symbols imported by this statement */
  importedSymbols: ImportedSymbolItem[]
  /** Whether the entire import statement is type-only (`import type { ... }`) */
  isTypeOnly: boolean
  /** Source location coordinate */
  location: SourceLocation
  /** Resolved relative path within workspace, if found */
  resolvedPath?: string
  /** Whether module specifier was successfully resolved */
  isResolved: boolean
  /** Resolution category */
  resolutionStatus: "resolved_workspace" | "external_package" | "unresolved"
}

export type ExportKind = "named" | "default" | "re_export" | "re_export_all" | "type_only"

export interface ExportedSymbolItem {
  /** Exported symbol identifier name */
  name: string
  /** Local symbol name if aliased (`export { local as exported }`) */
  localName?: string
  /** Whether the export item is type-only */
  isTypeOnly?: boolean
}

export interface ExportStatement {
  /** Stable statement identifier: `${filePath}#export:${index}` */
  id: string
  /** Relative file path where export occurs */
  sourceFile: string
  /** Classification of export statement */
  kind: ExportKind
  /** Symbols exported by this statement */
  exportedSymbols: ExportedSymbolItem[]
  /** Source module specifier for re-exports (`export * from './module'`) */
  reExportModuleSpecifier?: string
  /** Resolved relative path within workspace for re-exports */
  resolvedReExportPath?: string
  /** Whether the export statement is type-only (`export type { ... }`) */
  isTypeOnly: boolean
  /** Source location coordinate */
  location: SourceLocation
}

export type FileParseStatus =
  | "success"
  | "partial"
  | "unsupported_language"
  | "skipped_excluded"
  | "skipped_oversized"
  | "error"

export interface FileStructuralInfo {
  /** Relative file path from workspace root */
  filePath: string
  /** Language detected for the file */
  language: string
  /** Parsing status result */
  status: FileParseStatus
  /** Extracted symbol records */
  symbols: CodeSymbol[]
  /** Extracted import statements */
  imports: ImportStatement[]
  /** Extracted export statements */
  exports: ExportStatement[]
  /** Diagnostics or error messages encountered during parsing */
  error?: string
  /** Metrics and counters for this file */
  stats: {
    symbolCount: number
    importCount: number
    exportCount: number
    linesOfCode: number
  }
}

export interface SymbolQueryOptions {
  /** Exact symbol name to match */
  name?: string
  /** Prefix of symbol name to match */
  namePrefix?: string
  /** Regular expression for matching symbol names */
  nameRegex?: RegExp
  /** Exact symbol identifier */
  id?: string
  /** Match symbols in a specific relative file path */
  filePath?: string
  /** Match specific symbol kind or kinds */
  kind?: SymbolKind | readonly SymbolKind[]
  /** Match exact qualified name */
  qualifiedName?: string
  /** Filter by export status */
  isExported?: boolean
  /** Match direct children of a parent symbol ID */
  parentId?: string
  /** Filter by source language */
  language?: string
  /** Maximum number of results to return */
  limit?: number
}

export interface SymbolIndexStats {
  totalFiles: number
  totalSymbols: number
  totalImports: number
  totalExports: number
  symbolsByKind: Record<SymbolKind, number>
  symbolsByLanguage: Record<string, number>
  filesByStatus: Record<FileParseStatus, number>
}

export interface SymbolExtractionOptions {
  /** Maximum file size in bytes to parse (default 2 MB) */
  maxFileSizeBytes?: number
  /** Specific files to parse; if omitted, parses all source files in topology */
  files?: string[]
  /** Languages to parse (default: TypeScript, TSX, JavaScript, JSX) */
  languages?: string[]
  /** Concurrency limit for parsing files */
  concurrency?: number
}
