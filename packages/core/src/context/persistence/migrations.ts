/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Persistent Storage Database Migrations
 */

import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"

export interface OcieMigration {
  version: number
  name: string
  up: (db: EffectDrizzleSqlite.EffectSQLiteDatabase) => Effect.Effect<void, unknown>
}

/**
 * Migration 1: Initial OCIE Schema
 */
export const migration001: OcieMigration = {
  version: 1,
  name: "20261120_initial_ocie_schema",
  up: (db) =>
    Effect.gen(function* () {
      // 1. ocie_projects
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_projects (
          id TEXT PRIMARY KEY,
          root_path TEXT NOT NULL,
          name TEXT NOT NULL,
          schema_version INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'unindexed',
          total_files INTEGER NOT NULL DEFAULT 0,
          total_symbols INTEGER NOT NULL DEFAULT 0,
          metadata TEXT,
          time_created INTEGER NOT NULL,
          time_indexed INTEGER
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_projects_root ON ocie_projects(root_path);
      `)

      // 2. ocie_files
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_files (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES ocie_projects(id) ON DELETE CASCADE,
          rel_path TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          mtime_ms INTEGER NOT NULL,
          language TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'success',
          symbol_count INTEGER NOT NULL DEFAULT 0,
          import_count INTEGER NOT NULL DEFAULT 0,
          export_count INTEGER NOT NULL DEFAULT 0,
          lines_of_code INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          time_indexed INTEGER NOT NULL
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_files_project ON ocie_files(project_id);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_files_rel_path ON ocie_files(project_id, rel_path);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_files_hash ON ocie_files(project_id, content_hash);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_files_status ON ocie_files(project_id, status);
      `)

      // 3. ocie_symbols
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_symbols (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES ocie_projects(id) ON DELETE CASCADE,
          file_id TEXT NOT NULL REFERENCES ocie_files(id) ON DELETE CASCADE,
          file_path TEXT NOT NULL,
          name TEXT NOT NULL,
          qualified_name TEXT NOT NULL,
          kind TEXT NOT NULL,
          parent_id TEXT,
          start_line INTEGER NOT NULL,
          start_column INTEGER NOT NULL,
          end_line INTEGER NOT NULL,
          end_column INTEGER NOT NULL,
          is_exported INTEGER NOT NULL DEFAULT 0,
          is_default_export INTEGER NOT NULL DEFAULT 0,
          visibility TEXT,
          signature TEXT,
          doc_comment TEXT,
          language TEXT NOT NULL
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_project_file ON ocie_symbols(project_id, file_path);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_name ON ocie_symbols(project_id, name);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_qualified ON ocie_symbols(project_id, qualified_name);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_kind ON ocie_symbols(project_id, kind);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_parent ON ocie_symbols(project_id, parent_id);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_symbols_exported ON ocie_symbols(project_id, is_exported);
      `)

      // 4. ocie_imports
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_imports (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES ocie_projects(id) ON DELETE CASCADE,
          file_id TEXT NOT NULL REFERENCES ocie_files(id) ON DELETE CASCADE,
          source_file TEXT NOT NULL,
          module_specifier TEXT NOT NULL,
          kind TEXT NOT NULL,
          is_type_only INTEGER NOT NULL DEFAULT 0,
          is_resolved INTEGER NOT NULL DEFAULT 0,
          resolution_status TEXT NOT NULL,
          resolved_path TEXT,
          imported_symbols TEXT NOT NULL,
          start_line INTEGER NOT NULL,
          start_column INTEGER NOT NULL,
          end_line INTEGER NOT NULL,
          end_column INTEGER NOT NULL
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_imports_project_source ON ocie_imports(project_id, source_file);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_imports_resolved_path ON ocie_imports(project_id, resolved_path);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_imports_module ON ocie_imports(project_id, module_specifier);
      `)

      // 5. ocie_exports
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_exports (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES ocie_projects(id) ON DELETE CASCADE,
          file_id TEXT NOT NULL REFERENCES ocie_files(id) ON DELETE CASCADE,
          source_file TEXT NOT NULL,
          kind TEXT NOT NULL,
          is_type_only INTEGER NOT NULL DEFAULT 0,
          re_export_specifier TEXT,
          resolved_re_export_path TEXT,
          exported_symbols TEXT NOT NULL,
          start_line INTEGER NOT NULL,
          start_column INTEGER NOT NULL,
          end_line INTEGER NOT NULL,
          end_column INTEGER NOT NULL
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_exports_project_source ON ocie_exports(project_id, source_file);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_exports_reexport ON ocie_exports(project_id, resolved_re_export_path);
      `)

      // 6. ocie_file_relations
      yield* db.run(sql`
        CREATE TABLE IF NOT EXISTS ocie_file_relations (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES ocie_projects(id) ON DELETE CASCADE,
          importer_path TEXT NOT NULL,
          target_path TEXT NOT NULL,
          relation_type TEXT NOT NULL
        );
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_relations_target ON ocie_file_relations(project_id, target_path);
      `)
      yield* db.run(sql`
        CREATE INDEX IF NOT EXISTS idx_ocie_relations_importer ON ocie_file_relations(project_id, importer_path);
      `)
    }),
}

/**
 * Migration 2: FTS5 Full-Text Search Virtual Table for Lexical Retrieval
 */
export const migration002: OcieMigration = {
  version: 2,
  name: "20261120_ocie_fts5_lexical_index",
  up: (db) =>
    Effect.gen(function* () {
      try {
        yield* db.run(sql`
          CREATE VIRTUAL TABLE IF NOT EXISTS ocie_fts USING fts5(
            project_id UNINDEXED,
            file_path,
            symbol_names,
            content,
            tokenize='unicode61'
          );
        `)
      } catch (err) {
        yield* Effect.logWarning("FTS5 virtual table could not be created, fallback will be used", { error: err })
      }
    }),
}

export const OCIE_MIGRATIONS: OcieMigration[] = [migration001, migration002]

/**
 * Applies all unapplied OCIE database migrations idempotently and transactionally.
 */
export function applyOcieMigrations(db: EffectDrizzleSqlite.EffectSQLiteDatabase): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // 1. Ensure migrations tracking table exists
    yield* db.run(sql`
      CREATE TABLE IF NOT EXISTS ocie_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `)

    // 2. Fetch applied migrations
    const appliedRows = yield* db.all<{ version: number }>(sql`
      SELECT version FROM ocie_migrations ORDER BY version ASC;
    `)
    const appliedVersions = new Set(appliedRows.map((r) => r.version))

    // Check for higher/unsupported schema versions
    const maxKnownVersion = Math.max(...OCIE_MIGRATIONS.map((m) => m.version), 0)
    for (const v of appliedVersions) {
      if (v > maxKnownVersion) {
        yield* Effect.logWarning("detected higher schema version in database than supported by binary", {
          detectedVersion: v,
          maxSupportedVersion: maxKnownVersion,
        })
      }
    }

    // 3. Apply missing migrations in sequence
    for (const migration of OCIE_MIGRATIONS) {
      if (!appliedVersions.has(migration.version)) {
        yield* Effect.logInfo("applying ocie migration", { version: migration.version, name: migration.name })
        yield* db.transaction((tx) =>
          Effect.gen(function* () {
            // Apply DDL within transaction
            yield* migration.up(tx as any)
            // Record migration
            yield* tx.run(sql`
              INSERT INTO ocie_migrations (version, name, applied_at)
              VALUES (${migration.version}, ${migration.name}, ${Date.now()});
            `)
          }),
        )
        yield* Effect.logInfo("ocie migration applied successfully", { version: migration.version })
      }
    }

    // 4. Verify core schema tables exist; self-repair if accidentally dropped
    const tableCheck = yield* db.all<{ name: string }>(sql`
      SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('ocie_projects', 'ocie_files', 'ocie_symbols', 'ocie_imports', 'ocie_exports', 'ocie_file_relations');
    `)
    const existingTables = new Set(tableCheck.map((t) => t.name))
    const requiredTables = [
      "ocie_projects",
      "ocie_files",
      "ocie_symbols",
      "ocie_imports",
      "ocie_exports",
      "ocie_file_relations",
    ]
    const missingTables = requiredTables.filter((t) => !existingTables.has(t))

    if (missingTables.length > 0) {
      yield* Effect.logWarning("missing required ocie tables, repairing schema", { missingTables })
      yield* migration001.up(db)
    }
  })
}
