/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Context Watcher Service & Event Coalescing Test Suite
 *
 * Validates watcher lifecycle, debouncing, batch event coalescing,
 * automatic incremental re-indexing, reconciliation, and security guards.
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Effect } from "effect"
import {
  ContextDatabaseService,
  contextDatabaseLayer,
  IncrementalIndexer,
  PersistentQueryEngine,
  ContextWatcherService,
  scanProjectTopology,
  getProjectIdForRoot,
} from "../../src/context/index.js"

describe("Phase 7.3 — Filesystem Watcher Service & Debounced Coalescing", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-watch-${randomUUID()}`)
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

  it("Scenario 1: manages watcher lifecycle and tracks operational statistics", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "watch-test", version: "1.0.0" }),
      "src/app.ts": "export const app = 1",
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(db)
      const projectId = getProjectIdForRoot(fixture)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer, {
        debounceMs: 50,
      })

      const initialStats = watcherService.getStats()
      expect(initialStats.isActive).toBe(false)
      expect(initialStats.eventsReceived).toBe(0)

      yield* watcherService.stop()
      const stoppedStats = watcherService.getStats()
      expect(stoppedStats.isActive).toBe(false)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 2: coalesces multiple rapid burst events on the same file into a single update", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "burst-test", version: "1.0.0" }),
      "src/service.ts": "export class Svc { val = 1 }",
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer, {
        debounceMs: 100,
      })

      const filePath = path.join(fixture, "src/service.ts")

      // Simulate 5 rapid edit events on the same file
      for (let i = 0; i < 5; i++) {
        watcherService.handleWatcherUpdate({
          type: "update",
          path: filePath,
        })
      }

      const stats = watcherService.getStats()
      expect(stats.eventsReceived).toBe(5)

      // Flush coalesced batch
      const results = yield* watcherService.flush()
      expect(results.length).toBe(1)
      expect(results[0].relPath).toBe("src/service.ts")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 3: handles watcher delete events by removing file and associated symbols", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "del-watch-test", version: "1.0.0" }),
      "src/transient.ts": "export function transientFn(): void {}",
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // Initial index
      yield* indexer.indexProject(topology)
      const symsBefore = yield* queryEngine.getSymbolsForFile(projectId, "src/transient.ts")
      expect(symsBefore.length).toBe(1)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer)

      // Delete file on disk
      yield* Effect.promise(() => fs.rm(path.join(fixture, "src/transient.ts")))

      // Ingest delete event
      watcherService.handleWatcherUpdate({
        type: "delete",
        path: path.join(fixture, "src/transient.ts"),
      })

      // Flush
      const results = yield* watcherService.flush()
      expect(results.length).toBe(1)
      expect(results[0].status).toBe("deleted")

      // Verify symbols removed
      const symsAfter = yield* queryEngine.getSymbolsForFile(projectId, "src/transient.ts")
      expect(symsAfter.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 4: strictly ignores secret files and out-of-boundary paths in watcher events", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "guard-test", version: "1.0.0" }),
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(db)
      const projectId = getProjectIdForRoot(fixture)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer)

      // Ingest secret file event
      watcherService.handleWatcherUpdate({
        type: "create",
        path: path.join(fixture, ".env"),
      })

      // Ingest ssh key file event
      watcherService.handleWatcherUpdate({
        type: "create",
        path: path.join(fixture, "id_rsa"),
      })

      // Ingest out-of-boundary path traversal event
      watcherService.handleWatcherUpdate({
        type: "create",
        path: "/etc/passwd",
      })

      // Flush: should have 0 items coalesced or processed
      const results = yield* watcherService.flush()
      expect(results.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 5: executes full reconciliation pass to synchronize database with filesystem", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "reconcile-test", version: "1.0.0" }),
      "src/a.ts": "export const a = 1",
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const projectId = getProjectIdForRoot(fixture)

      const watcherService = new ContextWatcherService(fixture, projectId, indexer)

      // Reconcile
      const result = yield* watcherService.reconcile(topology)
      expect(result.projectId).toBe(projectId)
      expect(result.filesExamined).toBeGreaterThanOrEqual(1)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })
})
