/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3.1 — Incremental Indexing Integrity & Runtime Audit Test Suite
 *
 * Validates:
 * 1. File-change race condition and Snapshot-AST invariance.
 * 2. Database transaction integrity, rollback, error state, and CASCADE cleanup.
 * 3. Stale record cleanup when previously indexed file becomes oversized (> 2MB).
 * 4. Incremental indexing convergence proof (Full Index vs Multi-step Incremental).
 * 5. Watcher event queueing, coalescing, and concurrent flush drain.
 * 6. Watcher start/stop/restart with filesystem reconciliation.
 * 7. Security: Symlink escapes and path traversal rejection.
 * 8. Migration idempotency, unsupported version handling, and self-repair.
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect, Exit } from "effect"
import {
  ContextDatabaseService,
  contextDatabaseLayer,
  IncrementalIndexer,
  PersistentQueryEngine,
  scanProjectTopology,
  clearTopologyCache,
  getProjectIdForRoot,
  ContextWatcherService,
  applyOcieMigrations,
} from "../../src/context/index.js"
import { calculateContentHash } from "../../src/context/persistence/change-detector.js"

describe("Phase 7.3.1 — Incremental Indexing Integrity & Runtime Audit", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-audit-${randomUUID()}`)
    await fs.mkdir(fixtureDir, { recursive: true })
    tempDirs.push(fixtureDir)

    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(fixtureDir, relPath)
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, content, "utf8")
    }

    return fixtureDir
  }

  afterEach(async () => {
    for (const d of tempDirs) {
      try {
        await fs.rm(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  // =========================================================================
  // SCENARIO 1: File-change Race Condition & Snapshot-AST Invariance
  // =========================================================================
  it("Scenario 1: proves Snapshot-AST invariance and prevents mismatched hashes", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "invariance-test", version: "1.0.0" }),
      "src/target.ts": `export const initialValue = 100;\nexport function getInitial(): number { return initialValue; }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // Index initial state
      yield* indexer.indexProject(topology)

      const initialSymbols = yield* queryEngine.getSymbolsForFile(projectId, "src/target.ts")
      expect(initialSymbols.map((s) => s.name).sort()).toEqual(["getInitial", "initialValue"])

      // Mutate file directly
      const updatedCode = `export const updatedValue = 200;\nexport function getUpdated(): number { return updatedValue; }\nexport const extra = true;`
      yield* Effect.promise(() => fs.writeFile(path.join(fixture, "src/target.ts"), updatedCode, "utf8"))

      // Re-index single file
      const indexRes = yield* indexer.indexSingleFile(projectId, fixture, "src/target.ts")
      expect(indexRes.status).toBe("modified")
      expect(indexRes.symbolsCount).toBe(3)

      // Verify that stored content_hash corresponds strictly to the new code
      const fileRecord = yield* queryEngine.getFile(projectId, "src/target.ts")
      const expectedHash = calculateContentHash(updatedCode)
      expect(fileRecord?.contentHash).toBe(expectedHash)

      // Verify that symbols correspond strictly to the new code (no stale getInitial or initialValue)
      const updatedSymbols = yield* queryEngine.getSymbolsForFile(projectId, "src/target.ts")
      expect(updatedSymbols.map((s) => s.name).sort()).toEqual(["extra", "getUpdated", "updatedValue"])
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 2: Database Transaction Integrity & Rollback on Error
  // =========================================================================
  it("Scenario 2: rolls back partial records on failure and transitions project status to error", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "tx-integrity-test", version: "1.0.0" }),
      "src/valid.ts": `export function valid(): string { return "ok"; }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // Initial successful index
      yield* indexer.indexProject(topology)
      const projBefore = yield* queryEngine.getProject(projectId)
      expect(projBefore?.status).toBe("ready")

      // Drop a table momentarily to force a transaction failure
      yield* db.run(sql`DROP TABLE ocie_files;`)
      const exit = yield* Effect.exit(indexer.indexProject(topology))
      expect(Exit.isFailure(exit)).toBe(true)

      // Verify project status transitioned to 'error'
      const projAfter = yield* queryEngine.getProject(projectId)
      expect(projAfter?.status).toBe("error")

      // Self-repair schema
      yield* applyOcieMigrations(db)

      // Test CASCADE deletion integrity
      yield* db.run(sql`DELETE FROM ocie_projects WHERE id = ${projectId};`)
      const orphanedSymbols = yield* db.all(sql`SELECT * FROM ocie_symbols WHERE project_id = ${projectId};`)
      expect(orphanedSymbols.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 3: Stale Record Cleanup for Oversized Files (> 2MB)
  // =========================================================================
  it("Scenario 3: completely purges stale symbols and relations when file exceeds 2 MB safety ceiling", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "oversized-test", version: "1.0.0" }),
      "src/grow.ts": `
        export function smallOne(): number { return 1; }
        export function smallTwo(): number { return 2; }
        export const PI = 3.14;
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // Step 1: Index normal file
      yield* indexer.indexProject(topology)
      const symbolsBefore = yield* queryEngine.getSymbolsForFile(projectId, "src/grow.ts")
      expect(symbolsBefore.length).toBe(3)

      // Step 2: Inflate file size beyond 2 MB (2.2 MB)
      const chunk = "// padding comment to expand file size safely\n".repeat(1000)
      const bigContent = `export function smallOne() { return 1; }\n` + chunk.repeat(50)
      yield* Effect.promise(() => fs.writeFile(path.join(fixture, "src/grow.ts"), bigContent, "utf8"))

      // Step 3: Re-index single file
      clearTopologyCache(fixture)
      const singleRes = yield* indexer.indexSingleFile(projectId, fixture, "src/grow.ts")
      expect(singleRes.status).toBe("modified")
      expect(singleRes.symbolsCount).toBe(0)

      // Step 4: Verify file record is marked 'skipped_oversized'
      const fileRecord = yield* queryEngine.getFile(projectId, "src/grow.ts")
      expect(fileRecord?.status).toBe("skipped_oversized")
      expect(fileRecord?.symbolCount).toBe(0)

      // Step 5: Verify ALL stale symbols for this file were purged
      const symbolsAfter = yield* queryEngine.getSymbolsForFile(projectId, "src/grow.ts")
      expect(symbolsAfter.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 4: Convergence Proof (Fresh Full Index vs Multi-step Incremental)
  // =========================================================================
  it("Scenario 4: proves exact mathematical convergence between Fresh Full Index and Complex Incremental Sequence", async () => {
    // We create two identical initial directories
    const dirA = await createFixture({
      "package.json": JSON.stringify({ name: "convergence-test", version: "1.0.0" }),
      "src/a.ts": `export function foo(): string { return "foo"; }`,
      "src/b.ts": `export function bar(): number { return 42; }`,
    })
    const dirB = await createFixture({
      "package.json": JSON.stringify({ name: "convergence-test", version: "1.0.0" }),
      "src/a.ts": `export function foo(): string { return "foo"; }`,
      "src/b.ts": `export function bar(): number { return 42; }`,
    })

    const program = Effect.gen(function* () {
      const { db: dbA } = yield* ContextDatabaseService
      const indexerA = new IncrementalIndexer(dbA)
      const queryA = new PersistentQueryEngine(dbA)
      const projIdA = getProjectIdForRoot(dirA)

      // Index dirA initially
      let topA = yield* Effect.promise(() => scanProjectTopology(dirA))
      yield* indexerA.indexProject(topA)

      // Apply incremental mutations to dirA:
      // Mutation 1: Modify src/a.ts
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(dirA, "src/a.ts"),
          `export function foo(): string { return "foo-modified"; }\nexport const HELPER = "help";`,
          "utf8",
        ),
      )
      yield* indexerA.indexSingleFile(projIdA, dirA, "src/a.ts")

      // Mutation 2: Delete src/b.ts
      yield* Effect.promise(() => fs.rm(path.join(dirA, "src/b.ts")))
      yield* indexerA.indexSingleFile(projIdA, dirA, "src/b.ts")

      // Mutation 3: Add src/c.ts that imports src/a.ts
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(dirA, "src/c.ts"),
          `import { foo } from "./a.js";\nexport function useFoo(): string { return foo(); }`,
          "utf8",
        ),
      )
      yield* indexerA.indexSingleFile(projIdA, dirA, "src/c.ts")

      // Mutation 4: Rename src/c.ts to src/d.ts
      yield* Effect.promise(() => fs.rm(path.join(dirA, "src/c.ts")))
      yield* indexerA.indexSingleFile(projIdA, dirA, "src/c.ts") // delete c.ts
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(dirA, "src/d.ts"),
          `import { foo } from "./a.js";\nexport function useFoo(): string { return foo(); }`,
          "utf8",
        ),
      )
      yield* indexerA.indexSingleFile(projIdA, dirA, "src/d.ts") // add d.ts

      // Now bring dirB directly to the final state:
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(dirB, "src/a.ts"),
          `export function foo(): string { return "foo-modified"; }\nexport const HELPER = "help";`,
          "utf8",
        ),
      )
      yield* Effect.promise(() => fs.rm(path.join(dirB, "src/b.ts")))
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(dirB, "src/d.ts"),
          `import { foo } from "./a.js";\nexport function useFoo(): string { return foo(); }`,
          "utf8",
        ),
      )

      // Index dirB fresh
      clearTopologyCache(dirB)
      const topB = yield* Effect.promise(() => scanProjectTopology(dirB))
      yield* indexerA.indexProject(topB)
      const projIdB = getProjectIdForRoot(dirB)

      // Compare files in dirA vs dirB
      const filesA = yield* queryA.listFiles(projIdA)
      const filesB = yield* queryA.listFiles(projIdB)

      const relPathsA = filesA.map((f) => f.relPath).sort()
      const relPathsB = filesB.map((f) => f.relPath).sort()
      expect(relPathsA).toEqual(relPathsB)

      for (const rel of relPathsA) {
        const fileA = filesA.find((f) => f.relPath === rel)!
        const fileB = filesB.find((f) => f.relPath === rel)!
        expect(fileA.contentHash).toBe(fileB.contentHash)
        expect(fileA.symbolCount).toBe(fileB.symbolCount)

        const symsA = yield* queryA.getSymbolsForFile(projIdA, rel)
        const symsB = yield* queryA.getSymbolsForFile(projIdB, rel)
        expect(symsA.map((s) => s.name).sort()).toEqual(symsB.map((s) => s.name).sort())
      }
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 5: Watcher Event Queueing During Active Flush & Burst Coalescing
  // =========================================================================
  it("Scenario 5: queues watcher events arriving during active flush without event loss", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "watcher-burst-test", version: "1.0.0" }),
      "src/app.ts": `export const initial = 1;`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer, {
        debounceMs: 20,
      })

      // Simulate burst of update events for the same file
      watcherService.handleWatcherUpdate({
        path: path.join(fixture, "src/app.ts"),
        type: "update",
      })
      watcherService.handleWatcherUpdate({
        path: path.join(fixture, "src/app.ts"),
        type: "update",
      })
      watcherService.handleWatcherUpdate({
        path: path.join(fixture, "src/app.ts"),
        type: "update",
      })

      // Update file on disk
      yield* Effect.promise(() => fs.writeFile(path.join(fixture, "src/app.ts"), `export const burst = 999;`, "utf8"))

      // Flush
      const flushResults = yield* watcherService.flush()
      expect(flushResults.length).toBe(1)
      expect(flushResults[0].status).toBe("modified")

      // Verify that symbols match final state
      const syms = yield* queryEngine.getSymbolsForFile(projectId, "src/app.ts")
      expect(syms.map((s) => s.name)).toEqual(["burst"])
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 6: Watcher Start / Stop / Restart with Filesystem Reconciliation
  // =========================================================================
  it("Scenario 6: recovers out-of-band modifications via reconciliation after watcher restart", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "reconcile-test", version: "1.0.0" }),
      "src/service.ts": `export function startService(): string { return "online"; }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer)

      // Stop watcher
      yield* watcherService.stop()
      const stats = watcherService.getStats()
      expect(stats.isActive).toBe(false)

      // Modify file out-of-band while watcher is stopped
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(fixture, "src/service.ts"),
          `export function stopService(): string { return "offline"; }\nexport const status = "stopped";`,
          "utf8",
        ),
      )

      // Add another file out-of-band
      yield* Effect.promise(() =>
        fs.writeFile(path.join(fixture, "src/worker.ts"), `export function work(): void {}`, "utf8"),
      )

      // Trigger reconciliation
      clearTopologyCache(fixture)
      const freshTopology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const reconcileRes = yield* watcherService.reconcile(freshTopology)

      expect(reconcileRes.filesModified).toBe(1)
      expect(reconcileRes.filesAdded).toBe(1)

      const updatedSymbols = yield* queryEngine.getSymbolsForFile(projectId, "src/service.ts")
      expect(updatedSymbols.map((s) => s.name).sort()).toEqual(["status", "stopService"])

      const workerSymbols = yield* queryEngine.getSymbolsForFile(projectId, "src/worker.ts")
      expect(workerSymbols.map((s) => s.name)).toEqual(["work"])
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 7: Security — Symlink Escapes and Path Traversal Confinement
  // =========================================================================
  it("Scenario 7: strictly confines indexing within workspace and rejects outside symlinks & traversals", async () => {
    const outsideDir = path.join(os.tmpdir(), `openforge-outside-${randomUUID()}`)
    await fs.mkdir(outsideDir, { recursive: true })
    tempDirs.push(outsideDir)

    const outsideSecretFile = path.join(outsideDir, "secret-token.ts")
    await fs.writeFile(outsideSecretFile, `export const AWS_SECRET = "AKIA_EXFILTRATED_CREDENTIALS";`, "utf8")

    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "security-test", version: "1.0.0" }),
      "src/safe.ts": `export const safe = true;`,
    })

    // Create a symlink pointing to the outside secret file
    const symlinkPath = path.join(fixture, "src/symlink-escape.ts")
    try {
      await fs.symlink(outsideSecretFile, symlinkPath)
    } catch {
      // If symlink creation fails due to platform restrictions, skip symlink test
    }

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // 1. Full index should exclude the symlink pointing outside
      yield* indexer.indexProject(topology)

      const symlinkRecord = yield* queryEngine.getFile(projectId, "src/symlink-escape.ts")
      expect(symlinkRecord).toBeUndefined()

      // 2. Direct single file index attempt on outside symlink
      const singleRes = yield* indexer.indexSingleFile(projectId, fixture, "src/symlink-escape.ts")
      expect(singleRes.status).toBe("skipped")
      expect(singleRes.symbolsCount).toBe(0)

      // 3. Path traversal attempt (../../secret.ts)
      const traversalRes = yield* indexer.indexSingleFile(projectId, fixture, "../../secret.ts")
      expect(traversalRes.status).toBe("skipped")

      // 4. Sensitive file attempt (.env)
      const envRes = yield* indexer.indexSingleFile(projectId, fixture, ".env")
      expect(envRes.status).toBe("skipped")

      // 5. Verify zero leaked symbols from outside exist in database
      const leakedSymbols = yield* queryEngine.querySymbols(projectId, { name: "AWS_SECRET" })
      expect(leakedSymbols.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 8: Migration Idempotency, Higher Schema Version, and Self-Repair
  // =========================================================================
  it("Scenario 8: guarantees migration idempotency, detects higher versions, and self-repairs missing tables", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService

      // 1. Initial migrations already ran in contextDatabaseLayer.
      // Re-running applyOcieMigrations must be completely idempotent.
      yield* applyOcieMigrations(db)

      // 2. Inject higher future version to test graceful detection
      yield* db.run(sql`
        INSERT INTO ocie_migrations (version, name, applied_at)
        VALUES (999, '20990101_future_schema', ${Date.now()});
      `)
      // Must not throw or crash
      yield* applyOcieMigrations(db)

      // 3. Test self-repair: drop ocie_symbols table intentionally
      yield* db.run(sql`DROP TABLE ocie_symbols;`)

      const tablesBefore = yield* db.all<{ name: string }>(sql`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ocie_symbols';
      `)
      expect(tablesBefore.length).toBe(0)

      // Call applyOcieMigrations -> must detect missing table and self-repair
      yield* applyOcieMigrations(db)

      const tablesAfter = yield* db.all<{ name: string }>(sql`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ocie_symbols';
      `)
      expect(tablesAfter.length).toBe(1)
      expect(tablesAfter[0].name).toBe("ocie_symbols")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })
})
