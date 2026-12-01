/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Persistent Storage Database Schema (SQLite / Drizzle)
 */

import { sqliteTable, text, integer, index } from "drizzle-orm/sqlite-core"
import type {
  SymbolKind,
  SymbolVisibility,
  ImportKind,
  ExportKind,
  ImportedSymbolItem,
  ExportedSymbolItem,
  FileParseStatus,
} from "../symbols/types.js"

// ============================================================================
// 1. PROJECT METADATA TABLE (`ocie_projects`)
// ============================================================================

export const OcieProjectTable = sqliteTable(
  "ocie_projects",
  {
    /** Canonical project identifier (e.g. hash of canonical root path or UUID) */
    id: text("id").primaryKey(),
    /** Absolute canonical root path on disk */
    rootPath: text("root_path").notNull(),
    /** Display name of the project */
    name: text("name").notNull(),
    /** Schema version for migration tracking */
    schemaVersion: integer("schema_version").notNull().default(1),
    /** Current indexing status of the project */
    status: text("status").$type<"unindexed" | "indexing" | "ready" | "error">().notNull().default("unindexed"),
    /** Total number of indexed files */
    totalFiles: integer("total_files").notNull().default(0),
    /** Total number of extracted symbols */
    totalSymbols: integer("total_symbols").notNull().default(0),
    /** Serialized JSON metadata (detected languages, frameworks, monorepo details) */
    metadata: text("metadata", { mode: "json" }).$type<Record<string, unknown>>(),
    /** Timestamp when project record was created */
    timeCreated: integer("time_created").notNull(),
    /** Timestamp when last successful index completed */
    timeIndexed: integer("time_indexed"),
  },
  (table) => [index("idx_ocie_projects_root").on(table.rootPath)],
)

// ============================================================================
// 2. FILE RECORDS TABLE (`ocie_files`)
// ============================================================================

export const OcieFileTable = sqliteTable(
  "ocie_files",
  {
    /** Unique composite key: `${projectId}#${relPath}` */
    id: text("id").primaryKey(),
    /** Project identifier foreign key */
    projectId: text("project_id")
      .notNull()
      .references(() => OcieProjectTable.id, { onDelete: "cascade" }),
    /** Normalized workspace-relative POSIX file path */
    relPath: text("rel_path").notNull(),
    /** SHA-256 content hash of file contents (64 hex chars) */
    contentHash: text("content_hash").notNull(),
    /** File size in bytes */
    sizeBytes: integer("size_bytes").notNull(),
    /** Filesystem last-modified timestamp in milliseconds */
    mtimeMs: integer("mtime_ms").notNull(),
    /** Detected programming language name */
    language: text("language").notNull(),
    /** Parsing and indexing status */
    status: text("status").$type<FileParseStatus>().notNull().default("success"),
    /** Number of symbols extracted from this file */
    symbolCount: integer("symbol_count").notNull().default(0),
    /** Number of imports extracted from this file */
    importCount: integer("import_count").notNull().default(0),
    /** Number of exports extracted from this file */
    exportCount: integer("export_count").notNull().default(0),
    /** Lines of code in file */
    linesOfCode: integer("lines_of_code").notNull().default(0),
    /** Error or diagnostic message if parsing or indexing was partial/failed */
    errorMessage: text("error_message"),
    /** Timestamp when this file was indexed */
    timeIndexed: integer("time_indexed").notNull(),
  },
  (table) => [
    index("idx_ocie_files_project").on(table.projectId),
    index("idx_ocie_files_rel_path").on(table.projectId, table.relPath),
    index("idx_ocie_files_hash").on(table.projectId, table.contentHash),
    index("idx_ocie_files_status").on(table.projectId, table.status),
  ],
)

// ============================================================================
// 3. CODE SYMBOLS TABLE (`ocie_symbols`)
// ============================================================================

export const OcieSymbolTable = sqliteTable(
  "ocie_symbols",
  {
    /** Stable unique symbol identifier: `${relPath}#${qualifiedName}:${kind}[#${seq}]` */
    id: text("id").primaryKey(),
    /** Project identifier foreign key */
    projectId: text("project_id")
      .notNull()
      .references(() => OcieProjectTable.id, { onDelete: "cascade" }),
    /** Enclosing file record ID foreign key */
    fileId: text("file_id")
      .notNull()
      .references(() => OcieFileTable.id, { onDelete: "cascade" }),
    /** Relative file path where symbol is declared */
    filePath: text("file_path").notNull(),
    /** Unqualified symbol name (e.g. "authenticate") */
    name: text("name").notNull(),
    /** Fully qualified symbol name (e.g. "UserService.authenticate") */
    qualifiedName: text("qualified_name").notNull(),
    /** Kind of code symbol */
    kind: text("kind").$type<SymbolKind>().notNull(),
    /** Parent symbol ID if enclosed in class, namespace, etc. */
    parentId: text("parent_id"),
    /** 1-based start line */
    startLine: integer("start_line").notNull(),
    /** 1-based start column */
    startColumn: integer("start_column").notNull(),
    /** 1-based end line */
    endLine: integer("end_line").notNull(),
    /** 1-based end column */
    endColumn: integer("end_column").notNull(),
    /** Whether declaration is exported (0 = false, 1 = true) */
    isExported: integer("is_exported").notNull().default(0),
    /** Whether declaration is default export (0 = false, 1 = true) */
    isDefaultExport: integer("is_default_export").notNull().default(0),
    /** Visibility modifier if class member */
    visibility: text("visibility").$type<SymbolVisibility>(),
    /** Clean signature without implementation body */
    signature: text("signature"),
    /** Stripped documentation comment (JSDoc or block doc) */
    docComment: text("doc_comment"),
    /** Language detected */
    language: text("language").notNull(),
  },
  (table) => [
    index("idx_ocie_symbols_project_file").on(table.projectId, table.filePath),
    index("idx_ocie_symbols_name").on(table.projectId, table.name),
    index("idx_ocie_symbols_qualified").on(table.projectId, table.qualifiedName),
    index("idx_ocie_symbols_kind").on(table.projectId, table.kind),
    index("idx_ocie_symbols_parent").on(table.projectId, table.parentId),
    index("idx_ocie_symbols_exported").on(table.projectId, table.isExported),
  ],
)

// ============================================================================
// 4. IMPORT STATEMENTS TABLE (`ocie_imports`)
// ============================================================================

export const OcieImportTable = sqliteTable(
  "ocie_imports",
  {
    /** Unique statement ID: `${fileId}#import:${index}` */
    id: text("id").primaryKey(),
    /** Project identifier foreign key */
    projectId: text("project_id")
      .notNull()
      .references(() => OcieProjectTable.id, { onDelete: "cascade" }),
    /** Enclosing file record ID foreign key */
    fileId: text("file_id")
      .notNull()
      .references(() => OcieFileTable.id, { onDelete: "cascade" }),
    /** Relative path of the importing file */
    sourceFile: text("source_file").notNull(),
    /** Raw module specifier (e.g. "./utils", "@repo/core", "react") */
    moduleSpecifier: text("module_specifier").notNull(),
    /** Import syntax classification */
    kind: text("kind").$type<ImportKind>().notNull(),
    /** Whether entire statement is type-only (0 = false, 1 = true) */
    isTypeOnly: integer("is_type_only").notNull().default(0),
    /** Whether import was successfully resolved (0 = false, 1 = true) */
    isResolved: integer("is_resolved").notNull().default(0),
    /** Resolution category */
    resolutionStatus: text("resolution_status")
      .$type<"resolved_workspace" | "external_package" | "unresolved">()
      .notNull(),
    /** Resolved relative workspace path if resolved */
    resolvedPath: text("resolved_path"),
    /** JSON array of imported symbol specifiers */
    importedSymbols: text("imported_symbols", { mode: "json" }).$type<ImportedSymbolItem[]>().notNull(),
    /** Location coordinates */
    startLine: integer("start_line").notNull(),
    startColumn: integer("start_column").notNull(),
    endLine: integer("end_line").notNull(),
    endColumn: integer("end_column").notNull(),
  },
  (table) => [
    index("idx_ocie_imports_project_source").on(table.projectId, table.sourceFile),
    index("idx_ocie_imports_resolved_path").on(table.projectId, table.resolvedPath),
    index("idx_ocie_imports_module").on(table.projectId, table.moduleSpecifier),
  ],
)

// ============================================================================
// 5. EXPORT STATEMENTS TABLE (`ocie_exports`)
// ============================================================================

export const OcieExportTable = sqliteTable(
  "ocie_exports",
  {
    /** Unique statement ID: `${fileId}#export:${index}` */
    id: text("id").primaryKey(),
    /** Project identifier foreign key */
    projectId: text("project_id")
      .notNull()
      .references(() => OcieProjectTable.id, { onDelete: "cascade" }),
    /** Enclosing file record ID foreign key */
    fileId: text("file_id")
      .notNull()
      .references(() => OcieFileTable.id, { onDelete: "cascade" }),
    /** Relative path of the exporting file */
    sourceFile: text("source_file").notNull(),
    /** Export syntax classification */
    kind: text("kind").$type<ExportKind>().notNull(),
    /** Whether entire export is type-only (0 = false, 1 = true) */
    isTypeOnly: integer("is_type_only").notNull().default(0),
    /** Re-export module specifier if applicable (`export * from './m'`) */
    reExportSpecifier: text("re_export_specifier"),
    /** Resolved relative path for re-export */
    resolvedReExportPath: text("resolved_re_export_path"),
    /** JSON array of exported symbol items */
    exportedSymbols: text("exported_symbols", { mode: "json" }).$type<ExportedSymbolItem[]>().notNull(),
    /** Location coordinates */
    startLine: integer("start_line").notNull(),
    startColumn: integer("start_column").notNull(),
    endLine: integer("end_line").notNull(),
    endColumn: integer("end_column").notNull(),
  },
  (table) => [
    index("idx_ocie_exports_project_source").on(table.projectId, table.sourceFile),
    index("idx_ocie_exports_reexport").on(table.projectId, table.resolvedReExportPath),
  ],
)

// ============================================================================
// 6. FILE DEPENDENCY RELATIONS TABLE (`ocie_file_relations`)
// ============================================================================

export const OcieFileRelationTable = sqliteTable(
  "ocie_file_relations",
  {
    /** Unique relation identifier: `${projectId}#${importerPath}->${targetPath}:${relationType}` */
    id: text("id").primaryKey(),
    /** Project identifier foreign key */
    projectId: text("project_id")
      .notNull()
      .references(() => OcieProjectTable.id, { onDelete: "cascade" }),
    /** Relative path of importing / depending file */
    importerPath: text("importer_path").notNull(),
    /** Relative path of imported / referenced target file */
    targetPath: text("target_path").notNull(),
    /** Relationship type */
    relationType: text("relation_type").$type<"import" | "re_export">().notNull(),
  },
  (table) => [
    index("idx_ocie_relations_target").on(table.projectId, table.targetPath),
    index("idx_ocie_relations_importer").on(table.projectId, table.importerPath),
  ],
)

// ============================================================================
// 7. OCIE MIGRATIONS TABLE (`ocie_migrations`)
// ============================================================================

export const OcieMigrationTable = sqliteTable("ocie_migrations", {
  /** 1-based sequential integer migration version */
  version: integer("version").primaryKey(),
  /** Human-readable migration name */
  name: text("name").notNull(),
  /** Timestamp when migration was applied */
  appliedAt: integer("applied_at").notNull(),
})

// ============================================================================
// TYPE EXPORTS
// ============================================================================

export type OcieProjectRecord = typeof OcieProjectTable.$inferSelect
export type OcieNewProjectRecord = typeof OcieProjectTable.$inferInsert

export type OcieFileRecord = typeof OcieFileTable.$inferSelect
export type OcieNewFileRecord = typeof OcieFileTable.$inferInsert

export type OcieSymbolRecord = typeof OcieSymbolTable.$inferSelect
export type OcieNewSymbolRecord = typeof OcieSymbolTable.$inferInsert

export type OcieImportRecord = typeof OcieImportTable.$inferSelect
export type OcieNewImportRecord = typeof OcieImportTable.$inferInsert

export type OcieExportRecord = typeof OcieExportTable.$inferSelect
export type OcieNewExportRecord = typeof OcieExportTable.$inferInsert

export type OcieFileRelationRecord = typeof OcieFileRelationTable.$inferSelect
export type OcieNewFileRelationRecord = typeof OcieFileRelationTable.$inferInsert
