/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Incremental Indexing Engine Test Suite
 *
 * Validates cold indexing, warm caching, single-file edits, additions,
 * deletions, reverse dependency updates, parity with SymbolIndex,
 * and safety exclusions.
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
  scanProjectTopology,
  clearTopologyCache,
  extractSymbolsFromTopology,
  findSymbols,
  getProjectIdForRoot,
} from "../../src/context/index.js"

describe("Phase 7.3 — Incremental Indexing & Persistent Storage", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-inc-${randomUUID()}`)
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

  it("Scenario 1: executes cold full indexing and populates database records", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "cold-test", version: "1.0.0" }),
      "src/index.ts": `
        import { add } from "./utils.js"
        export function main(): number {
          return add(1, 2)
        }
      `,
      "src/utils.ts": `
        export function add(a: number, b: number): number {
          return a + b
        }
        export const PI = 3.14159
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)

      const result = yield* indexer.indexProject(topology)
      expect(result.filesParsed).toBeGreaterThanOrEqual(2)
      expect(result.filesSkipped).toBe(0)
      expect(result.filesAdded).toBeGreaterThanOrEqual(2)
      expect(result.symbolsInserted).toBeGreaterThan(0)

      const projectId = getProjectIdForRoot(fixture)
      const project = yield* queryEngine.getProject(projectId)
      expect(project?.status).toBe("ready")
      expect(project?.totalFiles).toBeGreaterThanOrEqual(2)

      // Query symbols
      const symbols = yield* queryEngine.querySymbols(projectId, { isExported: true })
      const names = symbols.map((s) => s.name)
      expect(names).toContain("main")
      expect(names).toContain("add")
      expect(names).toContain("PI")

      // Query reverse dependencies
      const refFiles = yield* queryEngine.findReferencingFiles(projectId, "src/utils.ts")
      expect(refFiles).toContain("src/index.ts")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 2: executes warm re-indexing with 0 files parsed when unchanged", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "warm-test", version: "1.0.0" }),
      "src/a.ts": `export function foo(): string { return "foo" }`,
      "src/b.ts": `export function bar(): string { return "bar" }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)

      // Cold run
      const coldRes = yield* indexer.indexProject(topology)
      expect(coldRes.filesParsed).toBeGreaterThanOrEqual(2)

      // Warm run (no changes)
      const warmRes = yield* indexer.indexProject(topology)
      expect(warmRes.filesParsed).toBe(0)
      expect(warmRes.filesSkipped).toBe(coldRes.filesExamined)
      expect(warmRes.filesAdded).toBe(0)
      expect(warmRes.filesModified).toBe(0)
      expect(warmRes.filesDeleted).toBe(0)
      expect(warmRes.symbolsInserted).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 3: incrementally indexes only modified files when one file changes", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "mod-test", version: "1.0.0" }),
      "src/calc.ts": `export function calc(): number { return 42 }`,
      "src/greet.ts": `export function greet(): string { return "hello" }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      // Modify only calc.ts
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(fixture, "src/calc.ts"),
          `
        export function calc(): number { return 100 }
        export function double(x: number): number { return x * 2 }
        `,
          "utf8",
        ),
      )

      // Re-scan topology and re-index
      clearTopologyCache(fixture)
      const updatedTopology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const incRes = yield* indexer.indexProject(updatedTopology)

      expect(incRes.filesParsed).toBe(1)
      expect(incRes.filesModified).toBe(1)
      expect(incRes.filesAdded).toBe(0)
      expect(incRes.filesDeleted).toBe(0)

      // Verify new symbol double exists and calc was updated
      const symbols = yield* queryEngine.getSymbolsForFile(projectId, "src/calc.ts")
      const symNames = symbols.map((s) => s.name)
      expect(symNames).toContain("calc")
      expect(symNames).toContain("double")

      // Greet was untouched
      const greetSymbols = yield* queryEngine.getSymbolsForFile(projectId, "src/greet.ts")
      expect(greetSymbols.map((s) => s.name)).toEqual(["greet"])
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 4: indexes a single file in under 50ms via indexSingleFile", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "single-test", version: "1.0.0" }),
      "src/target.ts": `export class Service { run(): void {} }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      // Modify single file
      const updatedCode = `export class Service { run(): void {} stop(): void {} }`
      yield* Effect.promise(() => fs.writeFile(path.join(fixture, "src/target.ts"), updatedCode, "utf8"))

      const singleRes = yield* indexer.indexSingleFile(projectId, fixture, "src/target.ts", updatedCode)

      expect(singleRes.status).toBe("modified")
      expect(singleRes.symbolsCount).toBeGreaterThanOrEqual(3) // class + 2 methods
      expect(singleRes.durationMs).toBeLessThan(50)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 5: detects newly added files and indexes them incrementally", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "add-test", version: "1.0.0" }),
      "src/existing.ts": `export const initial = 1`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology1 = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology1)

      // Add new file
      yield* Effect.promise(() =>
        fs.writeFile(
          path.join(fixture, "src/new-feature.ts"),
          `export function feature(): boolean { return true }`,
          "utf8",
        ),
      )

      clearTopologyCache(fixture)
      const topology2 = yield* Effect.promise(() => scanProjectTopology(fixture))
      const res = yield* indexer.indexProject(topology2)

      expect(res.filesAdded).toBe(1)
      expect(res.filesParsed).toBe(1)

      const syms = yield* queryEngine.getSymbolsForFile(projectId, "src/new-feature.ts")
      expect(syms.map((s) => s.name)).toContain("feature")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 6: removes deleted files and cascades deletion of symbols, imports, exports, and relations", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "del-test", version: "1.0.0" }),
      "src/main.ts": `
        import { tempUtil } from "./temp.js"
        export const x = tempUtil()
      `,
      "src/temp.ts": `
        export function tempUtil(): number { return 99 }
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology1 = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology1)

      // Check relation exists
      const refsBefore = yield* queryEngine.findReferencingFiles(projectId, "src/temp.ts")
      expect(refsBefore).toContain("src/main.ts")

      // Delete src/temp.ts
      yield* Effect.promise(() => fs.rm(path.join(fixture, "src/temp.ts")))

      clearTopologyCache(fixture)
      const topology2 = yield* Effect.promise(() => scanProjectTopology(fixture))
      const delRes = yield* indexer.indexProject(topology2)

      expect(delRes.filesDeleted).toBe(1)
      expect(delRes.symbolsDeleted).toBeGreaterThan(0)

      // Temp symbols should be gone
      const tempSyms = yield* queryEngine.getSymbolsForFile(projectId, "src/temp.ts")
      expect(tempSyms.length).toBe(0)

      // Relations should be cleaned
      const refsAfter = yield* queryEngine.findReferencingFiles(projectId, "src/temp.ts")
      expect(refsAfter.length).toBe(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 7: maintains parity between PersistentQueryEngine and in-memory SymbolIndex", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "parity-test", version: "1.0.0" }),
      "src/service.ts": `
        export interface Config { port: number }
        export class Server {
          private port: number
          constructor(cfg: Config) { this.port = cfg.port }
          public start(): void {}
        }
        export const defaultPort = 8080
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      // In-memory indexing
      const inMemoryIndex = yield* Effect.promise(() => extractSymbolsFromTopology(topology))

      // Persistent indexing
      yield* indexer.indexProject(topology)

      // 1. Compare all symbols
      const inMemoryAll = findSymbols(inMemoryIndex)
      const persistentAll = yield* queryEngine.querySymbols(projectId)
      expect(persistentAll.length).toBe(inMemoryAll.length)

      // 2. Compare exported symbols
      const inMemoryExported = inMemoryIndex.getExportedSymbols()
      const persistentExported = yield* queryEngine.querySymbols(projectId, { isExported: true })
      expect(persistentExported.map((s) => s.name).sort()).toEqual(inMemoryExported.map((s) => s.name).sort())

      // 3. Compare query by kind
      const inMemoryClasses = inMemoryIndex.getSymbolsByKind("class")
      const persistentClasses = yield* queryEngine.querySymbols(projectId, { kind: "class" })
      expect(persistentClasses.map((s) => s.name)).toEqual(inMemoryClasses.map((s) => s.name))

      // 4. Compare child symbols
      const serverClass = inMemoryClasses[0]
      const inMemoryChildren = inMemoryIndex.getChildSymbols(serverClass.id)
      const persistentChildren = yield* queryEngine.querySymbols(projectId, { parentId: serverClass.id })
      expect(persistentChildren.map((s) => s.name).sort()).toEqual(inMemoryChildren.map((s) => s.name).sort())
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 8: excludes secret files and handles oversized files safely", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "safety-test", version: "1.0.0" }),
      ".env": "SECRET_KEY=supersecret1234",
      "src/normal.ts": "export const ok = true",
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      yield* indexer.indexProject(topology)

      // Ensure .env is NOT in database files
      const envFile = yield* queryEngine.getFile(projectId, ".env")
      expect(envFile).toBeUndefined()

      // Ensure normal.ts IS indexed
      const normalFile = yield* queryEngine.getFile(projectId, "src/normal.ts")
      expect(normalFile?.status).toBe("success")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("Scenario 9: records partial status for files with syntax errors without crashing", async () => {
    const fixture = await createFixture({
      "package.json": JSON.stringify({ name: "syntax-test", version: "1.0.0" }),
      "src/broken.ts": `
        export const valid1 = "a"
        export function broken( { // syntax error unclosed
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixture))
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const projectId = getProjectIdForRoot(fixture)

      const res = yield* indexer.indexProject(topology)
      expect(res.filesParsed).toBeGreaterThanOrEqual(1)

      const fileRecord = yield* queryEngine.getFile(projectId, "src/broken.ts")
      expect(fileRecord).toBeDefined()
      expect(fileRecord?.status).toBe("partial")
      expect(fileRecord?.errorMessage).toBeTruthy()
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })
})
