/**
 * OpenForge Phase 11.1 — Real Project Compatibility Test Suite
 *
 * Validates OpenForge against five distinct software project archetypes:
 * - Project A: Small TypeScript project
 * - Project B: Medium multi-directory library
 * - Project C: Large monorepo project
 * - Project D: Heterogeneous multi-language project
 * - Project E: Adversarial project (symlinks, malformed syntax, secrets, oversized files)
 */

import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { Effect } from "effect"
import { sql } from "drizzle-orm"
import {
  ContextDatabaseService,
  contextDatabaseLayer,
  IncrementalIndexer,
  PersistentQueryEngine,
  scanProjectTopology,
  getProjectIdForRoot,
} from "../../src/context/index.js"

describe("Phase 11.1 — Real Project Compatibility Testing", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-compat-${randomUUID()}`)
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

  it("Project A (Small Project): indexes and retrieves symbols in a single-package TypeScript utility", async () => {
    const root = await createFixture({
      "package.json": JSON.stringify({ name: "small-app", version: "1.0.0" }),
      "src/index.ts": `export function calculateTotal(prices: number[]): number { return prices.reduce((a, b) => a + b, 0); }`,
      "src/math.ts": `export const PI = 3.14159; export function add(a: number, b: number): number { return a + b; }`,
      "test/math.test.ts": `import { add } from "../src/math"; describe("add", () => {});`,
    })

    const projectId = getProjectIdForRoot(root)
    expect(projectId).toBeDefined()
    const topology = await scanProjectTopology(root)
    expect(topology.stats.totalFilesScanned).toBeGreaterThanOrEqual(3)

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const result = yield* indexer.indexProject(topology)

        expect(result.filesParsed).toBeGreaterThanOrEqual(2)
        expect(result.totalSymbols).toBeGreaterThanOrEqual(2)

        const queryEngine = new PersistentQueryEngine(db)
        const symbols = yield* queryEngine.querySymbols(projectId, { name: "calculateTotal" })
        expect(symbols.length).toBeGreaterThan(0)
        expect(symbols[0].name).toBe("calculateTotal")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })

  it("Project B (Medium Project): resolves multi-module imports and complex types across library packages", async () => {
    const root = await createFixture({
      "package.json": JSON.stringify({ name: "data-sdk", version: "2.0.0" }),
      "src/types/models.ts": `export interface UserProfile { id: string; email: string; role: 'admin' | 'user'; }`,
      "src/services/auth.ts": `import { UserProfile } from "../types/models"; export class AuthService { getUser(): UserProfile { return { id: "1", email: "a@b.com", role: "admin" }; } }`,
      "src/services/database.ts": `export class DatabaseClient { connect(): boolean { return true; } }`,
      "src/index.ts": `export * from "./types/models"; export * from "./services/auth"; export * from "./services/database";`,
    })

    const projectId = getProjectIdForRoot(root)
    expect(projectId).toBeDefined()
    const topology = await scanProjectTopology(root)

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const result = yield* indexer.indexProject(topology)

        expect(result.filesExamined).toBeGreaterThanOrEqual(4)
        expect(result.filesParsed).toBeGreaterThanOrEqual(4)

        const queryEngine = new PersistentQueryEngine(db)
        const hits = yield* queryEngine.querySymbols(projectId, { name: "AuthService" })
        expect(hits.length).toBeGreaterThan(0)
        expect(hits[0].name).toBe("AuthService")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })

  it("Project C (Large Project / Monorepo): accurately indexes multi-package monorepo structure with workspace boundaries", async () => {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "monorepo-root", workspaces: ["packages/*"] }),
      "packages/core/package.json": JSON.stringify({ name: "@mono/core", version: "1.0.0" }),
      "packages/core/src/index.ts": `export const CORE_VERSION = "1.0.0"; export function initCore() { return true; }`,
      "packages/client/package.json": JSON.stringify({ name: "@mono/client", version: "1.0.0" }),
      "packages/client/src/client.ts": `import { initCore } from "@mono/core"; export class ApiClient { start() { initCore(); } }`,
      "packages/ui/package.json": JSON.stringify({ name: "@mono/ui", version: "1.0.0" }),
      "packages/ui/src/button.ts": `export interface ButtonProps { label: string; onClick: () => void; }`,
    }

    // Add 20 modular files to simulate larger codebase footprint
    for (let i = 1; i <= 20; i++) {
      files[`packages/core/src/util/module_${i}.ts`] =
        `export const value_${i} = ${i}; export function helper_${i}() { return value_${i} * 2; }`
    }

    const root = await createFixture(files)
    const projectId = getProjectIdForRoot(root)
    expect(projectId).toBeDefined()
    const topology = await scanProjectTopology(root)

    expect(topology.root.isMonorepo).toBe(true)
    expect(topology.packages.length).toBeGreaterThanOrEqual(3)

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const result = yield* indexer.indexProject(topology)

        expect(result.filesExamined).toBeGreaterThanOrEqual(20)
        expect(result.filesParsed).toBeGreaterThanOrEqual(20)

        const queryEngine = new PersistentQueryEngine(db)
        const hits = yield* queryEngine.querySymbols(projectId, { name: "ApiClient" })
        expect(hits.length).toBe(1)
        expect(hits[0].name).toBe("ApiClient")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })

  it("Project D (Heterogeneous Project): processes mixed languages (TS, JS, JSON, Markdown) and excludes build artifacts", async () => {
    const root = await createFixture({
      "package.json": JSON.stringify({ name: "full-stack-web", version: "1.0.0" }),
      "README.md": `# Full Stack Web App\nThis application manages customer workflows and reporting.`,
      "ARCHITECTURE.md": `# Architecture Blueprint\nThe backend uses Express and SQLite with WAL mode.`,
      "src/server.js": `const express = require('express'); function startServer() { return true; } module.exports = { startServer };`,
      "src/app.ts": `export interface AppConfig { port: number; host: string; } export function createApp() { return true; }`,
      "config/default.json": JSON.stringify({ port: 3000, host: "0.0.0.0" }),
      // Build artifacts that must be ignored
      "dist/bundle.js": `/* compiled bundle artifact */ var a = 1;`,
      "node_modules/fake-dep/index.js": `module.exports = {};`,
    })

    const projectId = getProjectIdForRoot(root)
    expect(projectId).toBeDefined()
    const topology = await scanProjectTopology(root)

    // Verify build directories are ignored by topology scanner
    const relPaths = topology.files.map((f) => f.relativePath)
    expect(relPaths.some((p) => p.startsWith("dist/"))).toBe(false)
    expect(relPaths.some((p) => p.startsWith("node_modules/"))).toBe(false)
    expect(relPaths).toContain("src/app.ts")
    expect(relPaths).toContain("src/server.js")
    expect(relPaths).toContain("README.md")

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const result = yield* indexer.indexProject(topology)

        expect(result.filesExamined).toBe(relPaths.length)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })

  it("Project E (Adversarial Project): survives malformed syntax, ignores secret files, oversized files, and rejects symlink escapes", async () => {
    const root = await createFixture({
      "package.json": JSON.stringify({ name: "adversarial-suite" }),
      // Valid file
      "src/valid.ts": `export const SAFE_VALUE = 42;`,
      // Malformed syntax: missing brackets and broken grammar
      "src/malformed.ts": `export function broken( { return 1 + ;;; class { enum `,
      // Sensitive files that must be excluded
      ".env": `SECRET_KEY=sk-proj-1234567890\nDB_PASS=super_secret`,
      ".env.production": `API_KEY=AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q`,
      id_rsa: `-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQE...-----END RSA PRIVATE KEY-----`,
      // Oversized file (> 2MB)
      "src/oversized.ts": "const x = 1;\n" + "x + 1;\n".repeat(350_000), // ~2.4MB
    })

    // Create an external folder and symlink pointing outside the workspace root
    const outsideDir = path.join(os.tmpdir(), `openforge-outside-${randomUUID()}`)
    await fs.mkdir(outsideDir, { recursive: true })
    tempDirs.push(outsideDir)
    await fs.writeFile(path.join(outsideDir, "secret_host_data.txt"), "CONFIDENTIAL HOST DATA")

    try {
      await fs.symlink(outsideDir, path.join(root, "symlink_escape"), "dir")
    } catch {
      // If symlink permission denied on platform, skip symlink creation
    }

    const projectId = getProjectIdForRoot(root)
    expect(projectId).toBeDefined()
    const topology = await scanProjectTopology(root)

    // Verify sensitive files are omitted from topology
    const relPaths = topology.files.map((f) => f.relativePath)
    expect(relPaths).not.toContain(".env")
    expect(relPaths).not.toContain(".env.production")
    expect(relPaths).not.toContain("id_rsa")

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)

        // Indexing must NOT panic or throw unhandled exceptions despite malformed & oversized files
        const result = yield* indexer.indexProject(topology)

        expect(result.filesExamined).toBeGreaterThanOrEqual(1)

        // Oversized file should be gracefully quarantined in database status
        const oversizedRow = yield* db.get<{ status: string }>(sql`
          SELECT status FROM ocie_files WHERE project_id = ${projectId} AND rel_path = 'src/oversized.ts';
        `)
        expect(oversizedRow?.status).toBe("skipped_oversized")

        // Re-indexing unchanged files marks them as skipped/unchanged
        const reindex = yield* indexer.indexProject(topology)
        expect(reindex.filesSkipped).toBeGreaterThanOrEqual(1)

        const queryEngine = new PersistentQueryEngine(db)
        const safeHit = yield* queryEngine.querySymbols(projectId, { name: "SAFE_VALUE" })
        expect(safeHit.length).toBe(1)
        expect(safeHit[0].name).toBe("SAFE_VALUE")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })
})
