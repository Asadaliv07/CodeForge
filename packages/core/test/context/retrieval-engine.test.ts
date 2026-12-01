/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Hybrid Retrieval Engine Integration Tests
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { scanProjectTopology } from "../../src/context/workspace-topology.js"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"

describe("Phase 7.4 — Hybrid Retrieval Engine Integration Tests", () => {
  let tmpDir: string
  let fixturePath: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-retrieval-test-"))
    fixturePath = path.join(tmpDir, "project")
    await fs.mkdir(fixturePath, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  async function populateFixture(dir: string, files: Record<string, string>): Promise<void> {
    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(dir, relPath)
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, content, "utf8")
    }
  }

  // =========================================================================
  // SCENARIO 1: Natural Language Conceptual Code Queries
  // =========================================================================
  it("Scenario 1: retrieves relevant files and symbols for natural language conceptual queries", async () => {
    await populateFixture(fixturePath, {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0" }),
      "src/auth/service.ts": `
        import { validateToken } from "./token.js";
        export class UserService {
          /** Authenticates incoming user credential requests */
          async authenticate(username: string, pass: string): Promise<boolean> {
            return username.length > 0 && pass.length > 0;
          }
        }
      `,
      "src/auth/token.ts": `
        /** Validates active session tokens and extracts claims */
        export function validateToken(sessionToken: string): boolean {
          return sessionToken.startsWith("Bearer ");
        }
      `,
      "src/net/retry.ts": `
        /** Retries failed HTTP requests with exponential backoff */
        export async function retryRequest<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
          return fn();
        }
      `,
      "src/db/migrations.ts": `
        /** Runs pending database schema migrations in order */
        export async function runMigrations(dbConnection: any): Promise<void> {
          console.log("Migrating database tables");
        }
      `,
      "src/errors/formatter.ts": `
        /** Formats internal errors into friendly user-facing messages */
        export function formatErrorMessage(err: Error): string {
          return "An unexpected error occurred: " + err.message;
        }
      `,
      "test/auth/service.test.ts": `
        import { UserService } from "../../src/auth/service.js";
        // Unit test suite for UserService
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)
      const projectId = getProjectIdForRoot(fixturePath)

      // Index project
      yield* indexer.indexProject(topology)

      // Query 1: "Where is authentication handled?"
      const res1 = yield* engine.search({
        projectId,
        query: "Where is authentication handled?",
        limit: 5,
      })
      expect(res1.results.length).toBeGreaterThan(0)
      const top1 = res1.results[0]
      expect(top1.candidate.filePath).toBe("src/auth/service.ts")
      expect(top1.explanation.summary).toBeDefined()

      // Query 2: "Find the function that retries failed requests"
      const res2 = yield* engine.search({
        projectId,
        query: "Find the function that retries failed requests",
        limit: 5,
      })
      expect(res2.results.length).toBeGreaterThan(0)
      const hasRetry = res2.results.some(
        (r) => r.candidate.filePath === "src/net/retry.ts" || r.candidate.symbolName === "retryRequest",
      )
      expect(hasRetry).toBe(true)

      // Query 3: "Where is the session token validated?"
      const res3 = yield* engine.search({
        projectId,
        query: "Where is the session token validated?",
        limit: 5,
      })
      const hasToken = res3.results.some(
        (r) => r.candidate.filePath === "src/auth/token.ts" || r.candidate.symbolName === "validateToken",
      )
      expect(hasToken).toBe(true)

      // Query 4: "Find the database migration logic"
      const res4 = yield* engine.search({
        projectId,
        query: "Find the database migration logic",
        limit: 5,
      })
      const hasMigration = res4.results.some(
        (r) => r.candidate.filePath === "src/db/migrations.ts" || r.candidate.symbolName === "runMigrations",
      )
      expect(hasMigration).toBe(true)

      // Query 5: "Where are errors converted into user-facing messages?"
      const res5 = yield* engine.search({
        projectId,
        query: "Where are errors converted into user-facing messages?",
        limit: 5,
      })
      const hasErrorFormatter = res5.results.some(
        (r) => r.candidate.filePath === "src/errors/formatter.ts" || r.candidate.symbolName === "formatErrorMessage",
      )
      expect(hasErrorFormatter).toBe(true)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 2: Exact Identifier and Symbol Searches
  // =========================================================================
  it("Scenario 2: prioritizes exact symbol matches to rank #1 with rich metadata", async () => {
    await populateFixture(fixturePath, {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0" }),
      "src/auth/service.ts": `
        export class UserService {
          async authenticate(): Promise<boolean> { return true; }
        }
      `,
      "src/crypto/hasher.ts": `
        export function calculateHash(data: string): string {
          return "sha256:" + data;
        }
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)
      const projectId = getProjectIdForRoot(fixturePath)

      yield* indexer.indexProject(topology)

      // Query: "UserService"
      const res = yield* engine.search({
        projectId,
        query: "UserService",
      })

      expect(res.results.length).toBeGreaterThan(0)
      const top = res.results[0]
      expect(top.rank).toBe(1)
      expect(top.candidate.symbolName).toBe("UserService")
      expect(top.candidate.filePath).toBe("src/auth/service.ts")
      expect(top.candidate.sourceLocation?.startLine).toBeGreaterThan(0)
      expect(top.explanation.exactSymbolMatch).toBe(true)
      expect(top.explanation.channelContributions.symbol).toBeGreaterThan(0)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 3: Structural Relationships & Test File Discovery
  // =========================================================================
  it("Scenario 3: retrieves structurally connected files (tests and importers)", async () => {
    await populateFixture(fixturePath, {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0" }),
      "src/auth/service.ts": `
        import { validateToken } from "./token.js";
        export class UserService {}
      `,
      "src/auth/token.ts": `
        export function validateToken() { return true; }
      `,
      "test/auth/service.test.ts": `
        import { UserService } from "../../src/auth/service.js";
      `,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)
      const projectId = getProjectIdForRoot(fixturePath)

      yield* indexer.indexProject(topology)

      // Query: "tests for service" with active context in src/auth/service.ts
      const res = yield* engine.search({
        projectId,
        query: "tests for service",
        context: {
          currentFilePath: "src/auth/service.ts",
        },
      })

      const hasTestFile = res.results.some((r) => r.candidate.filePath === "test/auth/service.test.ts")
      expect(hasTestFile).toBe(true)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 4: Strict Cross-Project Isolation
  // =========================================================================
  it("Scenario 4: strictly isolates results between different projects in shared storage", async () => {
    const projADir = path.join(tmpDir, "proj-a")
    const projBDir = path.join(tmpDir, "proj-b")
    await fs.mkdir(projADir, { recursive: true })
    await fs.mkdir(projBDir, { recursive: true })

    await populateFixture(projADir, {
      "package.json": JSON.stringify({ name: "proj-a" }),
      "src/alpha.ts": `export function alphaSpecialFunction() { return "A"; }`,
    })

    await populateFixture(projBDir, {
      "package.json": JSON.stringify({ name: "proj-b" }),
      "src/beta.ts": `export function betaSpecialFunction() { return "B"; }`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topA = yield* Effect.promise(() => scanProjectTopology(projADir))
      const topB = yield* Effect.promise(() => scanProjectTopology(projBDir))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)

      const projAId = getProjectIdForRoot(projADir)
      const projBId = getProjectIdForRoot(projBDir)

      yield* indexer.indexProject(topA)
      yield* indexer.indexProject(topB)

      // Search Proj A for betaSpecialFunction -> MUST return zero results
      const resA = yield* engine.search({
        projectId: projAId,
        query: "betaSpecialFunction",
      })
      expect(resA.results.length).toBe(0)

      // Search Proj B for betaSpecialFunction -> MUST return beta.ts
      const resB = yield* engine.search({
        projectId: projBId,
        query: "betaSpecialFunction",
      })
      expect(resB.results.length).toBeGreaterThan(0)
      expect(resB.results[0].candidate.filePath).toBe("src/beta.ts")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  // =========================================================================
  // SCENARIO 5: Security Boundaries, Secret Shielding & Injection Safety
  // =========================================================================
  it("Scenario 5: shields secret files, blocks SQL injection, and prevents path traversal", async () => {
    await populateFixture(fixturePath, {
      "package.json": JSON.stringify({ name: "app" }),
      "src/app.ts": `export const app = true;`,
      ".env": `DATABASE_PASSWORD="SuperSecretPassword123"`,
      "credentials.json": `{"apiKey": "AKIA_LEAKED_KEY"}`,
    })

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)
      const projectId = getProjectIdForRoot(fixturePath)

      yield* indexer.indexProject(topology)

      // 1. Query for secrets must NOT return .env or credentials.json
      const secretRes = yield* engine.search({
        projectId,
        query: "SuperSecretPassword123",
      })
      expect(secretRes.results.some((r) => r.candidate.filePath.includes(".env"))).toBe(false)
      expect(secretRes.results.some((r) => r.candidate.filePath.includes("credentials.json"))).toBe(false)

      // 2. SQL injection attempt must not throw or leak records
      const sqlInjectionRes = yield* engine.search({
        projectId,
        query: "' OR 1=1 --",
      })
      // Safe execution, no syntax error
      expect(sqlInjectionRes.results).toBeDefined()

      // 3. Path traversal query (../../etc/passwd)
      const traversalRes = yield* engine.search({
        projectId,
        query: "../../etc/passwd",
      })
      expect(traversalRes.results.some((r) => r.candidate.filePath.includes("etc/passwd"))).toBe(false)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })
})
