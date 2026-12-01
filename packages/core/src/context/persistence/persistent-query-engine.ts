/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Persistent Storage Query Engine
 */

import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import type {
  CodeSymbol,
  SymbolKind,
  SymbolVisibility,
  SymbolQueryOptions,
  ImportStatement,
  ExportStatement,
  ImportedSymbolItem,
  ExportedSymbolItem,
} from "../symbols/types.js"
import type {
  OcieProjectRecord,
  OcieFileRecord,
  OcieSymbolRecord,
  OcieImportRecord,
  OcieExportRecord,
} from "./schema.js"

export interface IndexStatusResult {
  projectId: string
  name: string
  rootPath: string
  status: "unindexed" | "indexing" | "ready" | "error"
  totalFiles: number
  totalSymbols: number
  schemaVersion: number
  lastIndexed: number | null
}

export class PersistentQueryEngine {
  constructor(private readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase) {}

  /**
   * Retrieves a project record by ID.
   */
  public getProject(projectId: string): Effect.Effect<OcieProjectRecord | undefined, unknown> {
    const self = this
    return Effect.gen(function* () {
      const row = yield* self.db.get<any>(sql`
        SELECT * FROM ocie_projects WHERE id = ${projectId};
      `)
      if (!row) return undefined
      return mapRowToProjectRecord(row)
    })
  }

  /**
   * Retrieves file metadata for a specific workspace-relative file path.
   */
  public getFile(projectId: string, relPath: string): Effect.Effect<OcieFileRecord | undefined, unknown> {
    const self = this
    return Effect.gen(function* () {
      const row = yield* self.db.get<any>(sql`
        SELECT * FROM ocie_files WHERE project_id = ${projectId} AND rel_path = ${relPath};
      `)
      if (!row) return undefined
      return mapRowToFileRecord(row)
    })
  }

  /**
   * Lists all indexed file records for a project.
   */
  public listFiles(projectId: string): Effect.Effect<OcieFileRecord[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<any>(sql`
        SELECT * FROM ocie_files WHERE project_id = ${projectId} ORDER BY rel_path ASC;
      `)
      return rows.map(mapRowToFileRecord)
    })
  }

  /**
   * Retrieves all symbol records declared within a specific file.
   */
  public getSymbolsForFile(projectId: string, relPath: string): Effect.Effect<CodeSymbol[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<OcieSymbolRecord>(sql`
        SELECT * FROM ocie_symbols
        WHERE project_id = ${projectId} AND file_path = ${relPath}
        ORDER BY start_line ASC, start_column ASC, name ASC;
      `)
      return rows.map(mapRowToCodeSymbol)
    })
  }

  /**
   * Queries persisted symbols matching criteria, returning them sorted deterministically.
   */
  public querySymbols(projectId: string, options: SymbolQueryOptions = {}): Effect.Effect<CodeSymbol[], unknown> {
    const self = this
    return Effect.gen(function* () {
      // Build dynamic parameterized SQL query
      let queryStr = `SELECT * FROM ocie_symbols WHERE project_id = ${JSON.stringify(projectId)}`

      if (options.id) {
        const pref = `${projectId}#${options.id}`
        queryStr += ` AND (id = ${JSON.stringify(options.id)} OR id = ${JSON.stringify(pref)})`
      }
      if (options.filePath) {
        queryStr += ` AND file_path = ${JSON.stringify(options.filePath)}`
      }
      if (options.name) {
        queryStr += ` AND name = ${JSON.stringify(options.name)}`
      }
      if (options.namePrefix) {
        queryStr += ` AND name LIKE ${JSON.stringify(options.namePrefix + "%")}`
      }
      if (options.qualifiedName) {
        queryStr += ` AND qualified_name = ${JSON.stringify(options.qualifiedName)}`
      }
      if (options.kind) {
        if (Array.isArray(options.kind)) {
          const kinds = options.kind.map((k) => `'${k}'`).join(", ")
          queryStr += ` AND kind IN (${kinds})`
        } else {
          queryStr += ` AND kind = ${JSON.stringify(options.kind)}`
        }
      }
      if (options.parentId !== undefined) {
        if (options.parentId === null) {
          queryStr += ` AND parent_id IS NULL`
        } else {
          const pref = `${projectId}#${options.parentId}`
          queryStr += ` AND (parent_id = ${JSON.stringify(options.parentId)} OR parent_id = ${JSON.stringify(pref)})`
        }
      }
      if (options.isExported !== undefined) {
        queryStr += ` AND is_exported = ${options.isExported ? 1 : 0}`
      }
      if (options.language) {
        queryStr += ` AND language = ${JSON.stringify(options.language)}`
      }

      queryStr += ` ORDER BY file_path ASC, start_line ASC, start_column ASC, name ASC`

      if (options.limit && options.limit > 0) {
        queryStr += ` LIMIT ${options.limit}`
      }

      const rows = yield* self.db.all<OcieSymbolRecord>(sql.raw(queryStr))
      let symbols = rows.map(mapRowToCodeSymbol)

      // Apply in-memory regex if provided
      if (options.nameRegex) {
        symbols = symbols.filter((s) => options.nameRegex!.test(s.name))
      }

      return symbols
    })
  }

  /**
   * Queries persisted imports for a project or specific file.
   */
  public queryImports(projectId: string, relPath?: string): Effect.Effect<ImportStatement[], unknown> {
    const self = this
    return Effect.gen(function* () {
      let rows: OcieImportRecord[]
      if (relPath) {
        rows = yield* self.db.all<OcieImportRecord>(sql`
          SELECT * FROM ocie_imports
          WHERE project_id = ${projectId} AND source_file = ${relPath}
          ORDER BY start_line ASC, start_column ASC;
        `)
      } else {
        rows = yield* self.db.all<OcieImportRecord>(sql`
          SELECT * FROM ocie_imports
          WHERE project_id = ${projectId}
          ORDER BY source_file ASC, start_line ASC;
        `)
      }
      return rows.map(mapRowToImportStatement)
    })
  }

  /**
   * Queries persisted exports for a project or specific file.
   */
  public queryExports(projectId: string, relPath?: string): Effect.Effect<ExportStatement[], unknown> {
    const self = this
    return Effect.gen(function* () {
      let rows: OcieExportRecord[]
      if (relPath) {
        rows = yield* self.db.all<OcieExportRecord>(sql`
          SELECT * FROM ocie_exports
          WHERE project_id = ${projectId} AND source_file = ${relPath}
          ORDER BY start_line ASC, start_column ASC;
        `)
      } else {
        rows = yield* self.db.all<OcieExportRecord>(sql`
          SELECT * FROM ocie_exports
          WHERE project_id = ${projectId}
          ORDER BY source_file ASC, start_line ASC;
        `)
      }
      return rows.map(mapRowToExportStatement)
    })
  }

  /**
   * Finds all workspace files that import or re-export a target file (reverse dependencies).
   */
  public findReferencingFiles(projectId: string, targetFilePath: string): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<{ importer_path: string }>(sql`
        SELECT DISTINCT importer_path
        FROM ocie_file_relations
        WHERE project_id = ${projectId} AND target_path = ${targetFilePath}
        ORDER BY importer_path ASC;
      `)
      return rows.map((r) => r.importer_path)
    })
  }

  /**
   * Gets the current indexing and status summary for a project.
   */
  public getIndexStatus(projectId: string): Effect.Effect<IndexStatusResult | undefined, unknown> {
    const self = this
    return Effect.gen(function* () {
      const project = yield* self.getProject(projectId)
      if (!project) return undefined

      return {
        projectId: project.id,
        name: project.name,
        rootPath: project.rootPath,
        status: project.status,
        totalFiles: project.totalFiles,
        totalSymbols: project.totalSymbols,
        schemaVersion: project.schemaVersion,
        lastIndexed: project.timeIndexed,
      }
    })
  }
}

// =========================================================================
// ROW MAPPERS
// =========================================================================

function mapRowToCodeSymbol(row: any): CodeSymbol {
  const rawId = row.id ?? ""
  const proj = row.project_id ?? row.projectId
  const prefix = proj ? `${proj}#` : ""
  const id = prefix && rawId.startsWith(prefix) ? rawId.slice(prefix.length) : rawId

  const rawParent = (row.parent_id ?? row.parentId) || undefined
  const parentId = rawParent && prefix && rawParent.startsWith(prefix) ? rawParent.slice(prefix.length) : rawParent

  return {
    id,
    name: row.name,
    qualifiedName: row.qualified_name ?? row.qualifiedName,
    kind: row.kind as SymbolKind,
    location: {
      filePath: row.file_path ?? row.filePath,
      startLine: row.start_line ?? row.startLine,
      startColumn: row.start_column ?? row.startColumn,
      endLine: row.end_line ?? row.endLine,
      endColumn: row.end_column ?? row.endColumn,
    },
    parentId,
    isExported: (row.is_exported ?? row.isExported) === 1,
    isDefaultExport: (row.is_default_export ?? row.isDefaultExport) === 1,
    visibility: (row.visibility as SymbolVisibility) || undefined,
    signature: row.signature || undefined,
    docComment: (row.doc_comment ?? row.docComment) || undefined,
    language: row.language,
    confidence: "confirmed",
  }
}

function mapRowToImportStatement(row: any): ImportStatement {
  let importedSymbols: ImportedSymbolItem[] = []
  try {
    const raw = row.imported_symbols ?? row.importedSymbols
    importedSymbols = typeof raw === "string" ? JSON.parse(raw) : (raw ?? [])
  } catch {}

  const rawId = row.id ?? ""
  const proj = row.project_id ?? row.projectId
  const prefix = proj ? `${proj}#` : ""
  const id = prefix && rawId.startsWith(prefix) ? rawId.slice(prefix.length) : rawId

  return {
    id,
    sourceFile: row.source_file ?? row.sourceFile,
    moduleSpecifier: row.module_specifier ?? row.moduleSpecifier,
    kind: row.kind,
    importedSymbols,
    isTypeOnly: (row.is_type_only ?? row.isTypeOnly) === 1,
    location: {
      filePath: row.source_file ?? row.sourceFile,
      startLine: row.start_line ?? row.startLine,
      startColumn: row.start_column ?? row.startColumn,
      endLine: row.end_line ?? row.endLine,
      endColumn: row.end_column ?? row.endColumn,
    },
    resolvedPath: (row.resolved_path ?? row.resolvedPath) || undefined,
    isResolved: (row.is_resolved ?? row.isResolved) === 1,
    resolutionStatus: row.resolution_status ?? row.resolutionStatus,
  }
}

function mapRowToExportStatement(row: any): ExportStatement {
  let exportedSymbols: ExportedSymbolItem[] = []
  try {
    const raw = row.exported_symbols ?? row.exportedSymbols
    exportedSymbols = typeof raw === "string" ? JSON.parse(raw) : (raw ?? [])
  } catch {}

  const rawId = row.id ?? ""
  const proj = row.project_id ?? row.projectId
  const prefix = proj ? `${proj}#` : ""
  const id = prefix && rawId.startsWith(prefix) ? rawId.slice(prefix.length) : rawId

  return {
    id,
    sourceFile: row.source_file ?? row.sourceFile,
    kind: row.kind,
    exportedSymbols,
    reExportModuleSpecifier: (row.re_export_specifier ?? row.reExportSpecifier) || undefined,
    resolvedReExportPath: (row.resolved_re_export_path ?? row.resolvedReExportPath) || undefined,
    isTypeOnly: (row.is_type_only ?? row.isTypeOnly) === 1,
    location: {
      filePath: row.source_file ?? row.sourceFile,
      startLine: row.start_line ?? row.startLine,
      startColumn: row.start_column ?? row.startColumn,
      endLine: row.end_line ?? row.endLine,
      endColumn: row.end_column ?? row.endColumn,
    },
  }
}

function mapRowToProjectRecord(row: any): OcieProjectRecord {
  return {
    id: row.id,
    rootPath: row.root_path ?? row.rootPath,
    name: row.name,
    schemaVersion: row.schema_version ?? row.schemaVersion,
    status: row.status,
    totalFiles: row.total_files ?? row.totalFiles ?? 0,
    totalSymbols: row.total_symbols ?? row.totalSymbols ?? 0,
    metadata: typeof row.metadata === "string" ? JSON.parse(row.metadata) : (row.metadata ?? null),
    timeCreated: row.time_created ?? row.timeCreated,
    timeIndexed: row.time_indexed ?? row.timeIndexed ?? null,
  }
}

function mapRowToFileRecord(row: any): OcieFileRecord {
  return {
    id: row.id,
    projectId: row.project_id ?? row.projectId,
    relPath: row.rel_path ?? row.relPath,
    contentHash: row.content_hash ?? row.contentHash,
    sizeBytes: row.size_bytes ?? row.sizeBytes ?? 0,
    mtimeMs: row.mtime_ms ?? row.mtimeMs ?? 0,
    language: row.language ?? "Unknown",
    status: row.status ?? "success",
    symbolCount: row.symbol_count ?? row.symbolCount ?? 0,
    importCount: row.import_count ?? row.importCount ?? 0,
    exportCount: row.export_count ?? row.exportCount ?? 0,
    linesOfCode: row.lines_of_code ?? row.linesOfCode ?? 0,
    errorMessage: row.error_message ?? row.errorMessage ?? null,
    timeIndexed: row.time_indexed ?? row.timeIndexed ?? 0,
  }
}
