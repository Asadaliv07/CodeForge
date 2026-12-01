/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — In-Memory Symbol Index
 */

import type {
  CodeSymbol,
  FileStructuralInfo,
  ImportStatement,
  ExportStatement,
  SymbolKind,
  FileParseStatus,
  SymbolIndexStats,
} from "./types.js"

export class SymbolIndex {
  private readonly files = new Map<string, FileStructuralInfo>()
  private readonly symbolsById = new Map<string, CodeSymbol>()
  private readonly symbolsByName = new Map<string, Set<CodeSymbol>>()
  private readonly symbolsByFilePath = new Map<string, CodeSymbol[]>()
  private readonly symbolsByKind = new Map<SymbolKind, Set<CodeSymbol>>()
  private readonly symbolsByParentId = new Map<string, CodeSymbol[]>()
  private readonly symbolsByQualifiedName = new Map<string, Set<CodeSymbol>>()
  private readonly exportedSymbols = new Set<CodeSymbol>()
  private readonly importsByFile = new Map<string, ImportStatement[]>()
  private readonly exportsByFile = new Map<string, ExportStatement[]>()
  private readonly reverseImports = new Map<string, Set<string>>() // resolvedPath -> Set<sourceFile>

  /**
   * Adds or updates a parsed file's structural information in the index.
   */
  public addFile(fileInfo: FileStructuralInfo): void {
    // If file was previously indexed, remove its existing symbols first
    if (this.files.has(fileInfo.filePath)) {
      this.removeFile(fileInfo.filePath)
    }

    this.files.set(fileInfo.filePath, fileInfo)
    this.symbolsByFilePath.set(fileInfo.filePath, [...fileInfo.symbols])
    this.importsByFile.set(fileInfo.filePath, [...fileInfo.imports])
    this.exportsByFile.set(fileInfo.filePath, [...fileInfo.exports])

    // Index reverse imports
    for (const imp of fileInfo.imports) {
      if (imp.resolvedPath) {
        if (!this.reverseImports.has(imp.resolvedPath)) {
          this.reverseImports.set(imp.resolvedPath, new Set())
        }
        this.reverseImports.get(imp.resolvedPath)!.add(fileInfo.filePath)
      }
    }

    // Index individual symbols
    for (const symbol of fileInfo.symbols) {
      this.symbolsById.set(symbol.id, symbol)

      // By Name
      if (!this.symbolsByName.has(symbol.name)) {
        this.symbolsByName.set(symbol.name, new Set())
      }
      this.symbolsByName.get(symbol.name)!.add(symbol)

      // By Qualified Name
      if (!this.symbolsByQualifiedName.has(symbol.qualifiedName)) {
        this.symbolsByQualifiedName.set(symbol.qualifiedName, new Set())
      }
      this.symbolsByQualifiedName.get(symbol.qualifiedName)!.add(symbol)

      // By Kind
      if (!this.symbolsByKind.has(symbol.kind)) {
        this.symbolsByKind.set(symbol.kind, new Set())
      }
      this.symbolsByKind.get(symbol.kind)!.add(symbol)

      // By Parent ID
      if (symbol.parentId) {
        if (!this.symbolsByParentId.has(symbol.parentId)) {
          this.symbolsByParentId.set(symbol.parentId, [])
        }
        this.symbolsByParentId.get(symbol.parentId)!.push(symbol)
      }

      // Exported Set
      if (symbol.isExported) {
        this.exportedSymbols.add(symbol)
      }
    }
  }

  /**
   * Removes all symbol, import, and export associations for a specific file.
   */
  public removeFile(filePath: string): void {
    const existing = this.files.get(filePath)
    if (!existing) return

    // Clean up reverse imports
    for (const imp of existing.imports) {
      if (imp.resolvedPath) {
        const importers = this.reverseImports.get(imp.resolvedPath)
        if (importers) {
          importers.delete(filePath)
          if (importers.size === 0) {
            this.reverseImports.delete(imp.resolvedPath)
          }
        }
      }
    }

    // Clean up symbols
    for (const symbol of existing.symbols) {
      this.symbolsById.delete(symbol.id)

      const nameSet = this.symbolsByName.get(symbol.name)
      if (nameSet) {
        nameSet.delete(symbol)
        if (nameSet.size === 0) this.symbolsByName.delete(symbol.name)
      }

      const qNameSet = this.symbolsByQualifiedName.get(symbol.qualifiedName)
      if (qNameSet) {
        qNameSet.delete(symbol)
        if (qNameSet.size === 0) this.symbolsByQualifiedName.delete(symbol.qualifiedName)
      }

      const kindSet = this.symbolsByKind.get(symbol.kind)
      if (kindSet) {
        kindSet.delete(symbol)
        if (kindSet.size === 0) this.symbolsByKind.delete(symbol.kind)
      }

      if (symbol.parentId) {
        const children = this.symbolsByParentId.get(symbol.parentId)
        if (children) {
          const idx = children.indexOf(symbol)
          if (idx !== -1) children.splice(idx, 1)
          if (children.length === 0) this.symbolsByParentId.delete(symbol.parentId)
        }
      }

      this.exportedSymbols.delete(symbol)
    }

    this.files.delete(filePath)
    this.symbolsByFilePath.delete(filePath)
    this.importsByFile.delete(filePath)
    this.exportsByFile.delete(filePath)
  }

  /**
   * Clears the entire symbol index.
   */
  public clear(): void {
    this.files.clear()
    this.symbolsById.clear()
    this.symbolsByName.clear()
    this.symbolsByFilePath.clear()
    this.symbolsByKind.clear()
    this.symbolsByParentId.clear()
    this.symbolsByQualifiedName.clear()
    this.exportedSymbols.clear()
    this.importsByFile.clear()
    this.exportsByFile.clear()
    this.reverseImports.clear()
  }

  public getFile(filePath: string): FileStructuralInfo | undefined {
    return this.files.get(filePath)
  }

  public getAllFiles(): FileStructuralInfo[] {
    return Array.from(this.files.values())
  }

  public getSymbolById(id: string): CodeSymbol | undefined {
    return this.symbolsById.get(id)
  }

  public getSymbolsByName(name: string): CodeSymbol[] {
    const set = this.symbolsByName.get(name)
    return set ? Array.from(set) : []
  }

  public getSymbolsByQualifiedName(qualifiedName: string): CodeSymbol[] {
    const set = this.symbolsByQualifiedName.get(qualifiedName)
    return set ? Array.from(set) : []
  }

  public getSymbolsByFilePath(filePath: string): CodeSymbol[] {
    return this.symbolsByFilePath.get(filePath) ?? []
  }

  public getSymbolsByKind(kind: SymbolKind): CodeSymbol[] {
    const set = this.symbolsByKind.get(kind)
    return set ? Array.from(set) : []
  }

  public getChildSymbols(parentId: string): CodeSymbol[] {
    return this.symbolsByParentId.get(parentId) ?? []
  }

  public getExportedSymbols(filePath?: string): CodeSymbol[] {
    if (filePath) {
      const fileSymbols = this.symbolsByFilePath.get(filePath) ?? []
      return fileSymbols.filter((s) => s.isExported)
    }
    return Array.from(this.exportedSymbols)
  }

  public getImports(filePath: string): ImportStatement[] {
    return this.importsByFile.get(filePath) ?? []
  }

  public getExports(filePath: string): ExportStatement[] {
    return this.exportsByFile.get(filePath) ?? []
  }

  public getFilesImporting(targetFilePath: string): string[] {
    const importers = this.reverseImports.get(targetFilePath)
    return importers ? Array.from(importers).sort() : []
  }

  public getAllSymbols(): CodeSymbol[] {
    return Array.from(this.symbolsById.values())
  }

  /**
   * Computes comprehensive statistics for the current index.
   */
  public getStats(): SymbolIndexStats {
    const symbolsByKind: Record<SymbolKind, number> = {
      function: 0,
      class: 0,
      method: 0,
      constructor: 0,
      interface: 0,
      type_alias: 0,
      enum: 0,
      enum_member: 0,
      variable: 0,
      constant: 0,
      property: 0,
      accessor: 0,
      namespace: 0,
      module: 0,
      struct: 0,
      trait: 0,
      other: 0,
    }

    const symbolsByLanguage: Record<string, number> = {}
    const filesByStatus: Record<FileParseStatus, number> = {
      success: 0,
      partial: 0,
      unsupported_language: 0,
      skipped_excluded: 0,
      skipped_oversized: 0,
      error: 0,
    }

    let totalImports = 0
    let totalExports = 0

    for (const file of this.files.values()) {
      filesByStatus[file.status] = (filesByStatus[file.status] ?? 0) + 1
      totalImports += file.imports.length
      totalExports += file.exports.length
    }

    for (const sym of this.symbolsById.values()) {
      symbolsByKind[sym.kind] = (symbolsByKind[sym.kind] ?? 0) + 1
      symbolsByLanguage[sym.language] = (symbolsByLanguage[sym.language] ?? 0) + 1
    }

    return {
      totalFiles: this.files.size,
      totalSymbols: this.symbolsById.size,
      totalImports,
      totalExports,
      symbolsByKind,
      symbolsByLanguage,
      filesByStatus,
    }
  }
}
