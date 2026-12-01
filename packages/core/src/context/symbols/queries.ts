/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — Structured Symbol Query Engine
 */

import type { CodeSymbol, SymbolKind, SymbolQueryOptions, ImportStatement, ExportStatement } from "./types.js"
import type { SymbolIndex } from "./symbol-index.js"

/**
 * Searches symbols in the index matching the specified filter criteria.
 * Results are sorted deterministically by filePath, startLine, startColumn, and name.
 */
export function findSymbols(index: SymbolIndex, options: SymbolQueryOptions = {}): CodeSymbol[] {
  let candidates: CodeSymbol[]

  // Fast path: use indexed lookup if high-selectivity criteria are provided
  if (options.id) {
    const sym = index.getSymbolById(options.id)
    candidates = sym ? [sym] : []
  } else if (options.name) {
    candidates = index.getSymbolsByName(options.name)
  } else if (options.qualifiedName) {
    candidates = index.getSymbolsByQualifiedName(options.qualifiedName)
  } else if (options.filePath) {
    candidates = index.getSymbolsByFilePath(options.filePath)
  } else if (options.parentId) {
    candidates = index.getChildSymbols(options.parentId)
  } else if (options.kind && !Array.isArray(options.kind)) {
    candidates = index.getSymbolsByKind(options.kind as SymbolKind)
  } else if (options.isExported) {
    candidates = index.getExportedSymbols()
  } else {
    candidates = index.getAllSymbols()
  }

  // Apply remaining filters
  let filtered = candidates.filter((sym) => {
    if (options.filePath && sym.location.filePath !== options.filePath) {
      return false
    }

    if (options.name && sym.name !== options.name) {
      return false
    }

    if (options.namePrefix && !sym.name.startsWith(options.namePrefix)) {
      return false
    }

    if (options.nameRegex && !options.nameRegex.test(sym.name)) {
      return false
    }

    if (options.qualifiedName && sym.qualifiedName !== options.qualifiedName) {
      return false
    }

    if (options.parentId !== undefined && sym.parentId !== options.parentId) {
      return false
    }

    if (options.kind) {
      if (Array.isArray(options.kind)) {
        if (!options.kind.includes(sym.kind)) return false
      } else {
        if (sym.kind !== options.kind) return false
      }
    }

    if (options.isExported !== undefined && sym.isExported !== options.isExported) {
      return false
    }

    if (options.language && sym.language !== options.language) {
      return false
    }

    return true
  })

  // Deterministic sorting
  filtered.sort((a, b) => {
    if (a.location.filePath !== b.location.filePath) {
      return a.location.filePath.localeCompare(b.location.filePath)
    }
    if (a.location.startLine !== b.location.startLine) {
      return a.location.startLine - b.location.startLine
    }
    if (a.location.startColumn !== b.location.startColumn) {
      return a.location.startColumn - b.location.startColumn
    }
    return a.name.localeCompare(b.name)
  })

  if (options.limit !== undefined && options.limit > 0) {
    filtered = filtered.slice(0, options.limit)
  }

  return filtered
}

/**
 * Retrieves a single symbol by its stable unique identifier.
 */
export function getSymbolById(index: SymbolIndex, id: string): CodeSymbol | undefined {
  return index.getSymbolById(id)
}

/**
 * Retrieves all symbols matching a specific unqualified declaration name.
 */
export function getSymbolsByName(index: SymbolIndex, name: string): CodeSymbol[] {
  return findSymbols(index, { name })
}

/**
 * Retrieves all symbols declared within a specific relative file path.
 */
export function getSymbolsByFilePath(index: SymbolIndex, filePath: string): CodeSymbol[] {
  return findSymbols(index, { filePath })
}

/**
 * Retrieves all symbols of a specific kind (e.g. "class", "function", "interface").
 */
export function getSymbolsByKind(index: SymbolIndex, kind: SymbolKind): CodeSymbol[] {
  return findSymbols(index, { kind })
}

/**
 * Retrieves all exported symbols, optionally restricted to a specific file.
 */
export function getExportedSymbols(index: SymbolIndex, filePath?: string): CodeSymbol[] {
  return findSymbols(index, { isExported: true, filePath })
}

/**
 * Retrieves direct child symbols of a parent symbol (e.g. methods of a class).
 */
export function getChildSymbols(index: SymbolIndex, parentId: string): CodeSymbol[] {
  return findSymbols(index, { parentId })
}

/**
 * Retrieves all import statements in a specific file.
 */
export function getFileImports(index: SymbolIndex, filePath: string): ImportStatement[] {
  return index.getImports(filePath)
}

/**
 * Retrieves all export statements in a specific file.
 */
export function getFileExports(index: SymbolIndex, filePath: string): ExportStatement[] {
  return index.getExports(filePath)
}

/**
 * Retrieves all files that import a given target file path.
 */
export function findReferencingFiles(index: SymbolIndex, targetFilePath: string): string[] {
  return index.getFilesImporting(targetFilePath)
}
