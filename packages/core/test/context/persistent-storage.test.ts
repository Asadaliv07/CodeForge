/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Persistent Storage Test Suite
 *
 * Validates SQLite schema initialization, migrations, transactions,
 * constraints, and multi-session persistence.
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import {
  ContextDatabaseService,
  contextDatabaseLayer,
  applyOcieMigrations,
  OCIE_MIGRATIONS,
} from "../../src/context/index.js"

describe("Phase 7.3 — Persistent Storage & Schema Integrity", () => {
  let tempDirs: string[] = []

  async function createTempDir(): Promise<string> {
    const dir = path.join(os.tmpdir(), `openforge-storage-${randomUUID()}`)
    await fs.mkdir(dir, { recursive: true })
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    for (const d of tempDirs) {
      try {
        await fs.rm(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  it("initializes SQLite database in memory with all OCIE tables", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService

      // Verify all 7 core tables exist in sqlite_master
      const tables = yield* db.all<{ name: string }>(sql`
        SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ocie_%' ORDER BY name;
      `)

      const tableNames = tables.map((t) => t.name)
      expect(tableNames).toContain("ocie_projects")
      expect(tableNames).toContain("ocie_files")
      expect(tableNames).toContain("ocie_symbols")
      expect(tableNames).toContain("ocie_imports")
      expect(tableNames).toContain("ocie_exports")
      expect(tableNames).toContain("ocie_file_relations")
      expect(tableNames).toContain("ocie_migrations")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("applies migrations idempotently without errors on repeated runs", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService

      // Second run should skip applied migrations
      yield* applyOcieMigrations(db)
      yield* applyOcieMigrations(db)

      const applied = yield* db.all<{ version: number; name: string }>(sql`
        SELECT version, name FROM ocie_migrations ORDER BY version;
      `)

      expect(applied.length).toBe(OCIE_MIGRATIONS.length)
      expect(applied[0].version).toBe(1)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("enforces primary key conflicts and updates via ON CONFLICT", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const now = Date.now()

      // Insert project
      yield* db.run(sql`
        INSERT INTO ocie_projects (id, root_path, name, schema_version, status, time_created)
        VALUES ('proj_1', '/test/root', 'TestApp', 1, 'ready', ${now});
      `)

      // Upsert project
      yield* db.run(sql`
        INSERT INTO ocie_projects (id, root_path, name, schema_version, status, time_created)
        VALUES ('proj_1', '/test/root', 'UpdatedApp', 1, 'ready', ${now})
        ON CONFLICT(id) DO UPDATE SET name = 'UpdatedApp';
      `)

      const row = yield* db.get<{ name: string }>(sql`
        SELECT name FROM ocie_projects WHERE id = 'proj_1';
      `)

      expect(row?.name).toBe("UpdatedApp")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("rolls back all changes inside a failing transaction", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const now = Date.now()

      // Insert initial project
      yield* db.run(sql`
        INSERT INTO ocie_projects (id, root_path, name, schema_version, status, time_created)
        VALUES ('proj_tx', '/test/tx', 'TxApp', 1, 'ready', ${now});
      `)

      // Transaction that inserts a file and then fails
      const failingTx = db.transaction((tx) =>
        Effect.gen(function* () {
          yield* tx.run(sql`
            INSERT INTO ocie_files (id, project_id, rel_path, content_hash, size_bytes, mtime_ms, language, status, time_indexed)
            VALUES ('file_tx_1', 'proj_tx', 'src/a.ts', 'hash_a', 100, ${now}, 'TypeScript', 'success', ${now});
          `)
          // Force intentional failure
          return yield* Effect.fail(new Error("Intentional transaction failure"))
        }),
      )

      const err = yield* failingTx.pipe(Effect.flip)
      expect(String(err)).toContain("Intentional transaction failure")

      // Verify file_tx_1 was NOT inserted due to rollback
      const fileRow = yield* db.get<{ id: string }>(sql`
        SELECT id FROM ocie_files WHERE id = 'file_tx_1';
      `)
      expect(fileRow).toBeUndefined()
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("persists index across different database sessions on disk", async () => {
    const tempDir = await createTempDir()
    const dbFilePath = path.join(tempDir, "context.db")
    const now = Date.now()

    // Session 1: Create project and file, then symbol
    const session1 = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      yield* db.run(sql`
        INSERT INTO ocie_projects (id, root_path, name, schema_version, status, time_created)
        VALUES ('disk_proj', ${tempDir}, 'DiskProject', 1, 'ready', ${now});
      `)
      yield* db.run(sql`
        INSERT INTO ocie_files (id, project_id, rel_path, content_hash, size_bytes, mtime_ms, language, status, time_indexed)
        VALUES ('disk_proj#src/index.ts', 'disk_proj', 'src/index.ts', 'hash_index', 200, ${now}, 'TypeScript', 'success', ${now});
      `)
      yield* db.run(sql`
        INSERT INTO ocie_symbols (id, project_id, file_id, file_path, name, qualified_name, kind, start_line, start_column, end_line, end_column, language)
        VALUES ('sym_disk', 'disk_proj', 'disk_proj#src/index.ts', 'src/index.ts', 'diskFn', 'diskFn', 'function', 1, 0, 5, 1, 'TypeScript');
      `)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: dbFilePath })))
    await Effect.runPromise(session1)

    // Session 2: Open new connection and read persisted data
    const session2 = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const proj = yield* db.get<{ name: string }>(sql`
        SELECT name FROM ocie_projects WHERE id = 'disk_proj';
      `)
      expect(proj?.name).toBe("DiskProject")

      const file = yield* db.get<{ rel_path: string }>(sql`
        SELECT rel_path FROM ocie_files WHERE id = 'disk_proj#src/index.ts';
      `)
      expect(file?.rel_path).toBe("src/index.ts")

      const sym = yield* db.get<{ name: string; kind: string }>(sql`
        SELECT name, kind FROM ocie_symbols WHERE id = 'sym_disk';
      `)
      expect(sym?.name).toBe("diskFn")
      expect(sym?.kind).toBe("function")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: dbFilePath })))
    await Effect.runPromise(session2)
  })
})
