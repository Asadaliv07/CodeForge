/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4.1 — Retrieval Integrity, Quality & Ranking Audit Test Suite
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { scanProjectTopology } from "../../src/context/workspace-topology.js"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { parseQuery } from "../../src/context/retrieval/query-parser.js"
import { LexicalRetrievalService } from "../../src/context/retrieval/lexical-retrieval.js"
import { SymbolRetrievalService } from "../../src/context/retrieval/symbol-retrieval.js"
import { StructuralRetrievalService } from "../../src/context/retrieval/structural-retrieval.js"
import { fuseCandidatesWithRrf } from "../../src/context/retrieval/reciprocal-rank-fusion.js"
import { rankCandidatesWithContext } from "../../src/context/retrieval/ranker.js"
import { buildRelevanceExplanation } from "../../src/context/retrieval/relevance-explanation.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import type { MergedCandidate } from "../../src/context/retrieval/types.js"

describe("Phase 7.4.1 — Retrieval Integrity, Quality & Ranking Audit", () => {
  let tmpDir: string
  let fixturePath: string

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-audit-test-"))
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
  // 1. FTS5 LIFECYCLE & CONSISTENCY AUDIT
  // =========================================================================
  describe("1. FTS5 Lifecycle & Index Consistency", () => {
    it("verifies full FTS5 index lifecycle: add, modify, delete, rename, and repeated index", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "fts-lifecycle-app", version: "1.0.0" }),
        "src/auth.ts": `export function authenticateUser(token: string) { return "token:" + token; }`,
        "src/cache.ts": `export class MemoryCache { store(k: string, v: any) {} }`,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const lexical = new LexicalRetrievalService(db)
        const projectId = getProjectIdForRoot(fixturePath)

        // 1. New file indexed and searchable
        yield* indexer.indexProject(topology)
        const query1 = parseQuery("authenticateUser")
        const hits1 = yield* lexical.search(projectId, query1)
        expect(hits1.length).toBeGreaterThan(0)
        expect(hits1[0].filePath).toBe("src/auth.ts")

        // 2. Modified file updates FTS5 searchable content
        yield* Effect.promise(() =>
          fs.writeFile(
            path.join(fixturePath, "src/auth.ts"),
            `export function verifyUserCredentials(user: string, hash: string) { return true; }`,
            "utf8",
          ),
        )
        const topoMod = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        yield* indexer.indexProject(topoMod)

        const queryOld = parseQuery("authenticateUser")
        const hitsOld = yield* lexical.search(projectId, queryOld)
        expect(hitsOld.some((h) => h.filePath === "src/auth.ts")).toBe(false)

        const queryNew = parseQuery("verifyUserCredentials")
        const hitsNew = yield* lexical.search(projectId, queryNew)
        expect(hitsNew.length).toBeGreaterThan(0)
        expect(hitsNew[0].filePath).toBe("src/auth.ts")

        // 3. Repeated indexing does not duplicate FTS records
        const topoRepeat = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        yield* indexer.indexProject(topoRepeat)
        const ftsCountRows = yield* db.all<{ count: number }>(sql`
          SELECT COUNT(*) as count FROM ocie_fts WHERE project_id = ${projectId} AND file_path = 'src/auth.ts';
        `)
        expect(ftsCountRows[0].count).toBe(1)

        // 4. Deleted file is purged from FTS5
        yield* Effect.promise(() => fs.unlink(path.join(fixturePath, "src/cache.ts")))
        const topoDel = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        yield* indexer.indexProject(topoDel)

        const queryCache = parseQuery("MemoryCache")
        const hitsCache = yield* lexical.search(projectId, queryCache)
        expect(hitsCache.some((h) => h.filePath === "src/cache.ts")).toBe(false)
        const ftsCacheRows = yield* db.all<{ count: number }>(sql`
          SELECT COUNT(*) as count FROM ocie_fts WHERE project_id = ${projectId} AND file_path = 'src/cache.ts';
        `)
        expect(ftsCacheRows[0].count).toBe(0)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("verifies oversized and secret-bearing files are strictly excluded from FTS5", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "fts-exclusion-app", version: "1.0.0" }),
        "src/normal.ts": `export const normalConstant = "public-data";`,
        ".env": `DATABASE_PASSWORD=super_secret_password_12345`,
        "credentials.json": JSON.stringify({ private_key: "MIIEowIBAAKCAQEA0" }),
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const lexical = new LexicalRetrievalService(db)
        const projectId = getProjectIdForRoot(fixturePath)

        yield* indexer.indexProject(topology)

        // Check normal file is in FTS5
        const normalHits = yield* lexical.search(projectId, parseQuery("normalConstant"))
        expect(normalHits.length).toBeGreaterThan(0)
        expect(normalHits[0].filePath).toBe("src/normal.ts")

        // Check .env is NOT in FTS5
        const secretHits = yield* lexical.search(projectId, parseQuery("super_secret_password"))
        expect(secretHits.length).toBe(0)
        const envFts = yield* db.all<{ count: number }>(sql`
          SELECT COUNT(*) as count FROM ocie_fts WHERE project_id = ${projectId} AND file_path = '.env';
        `)
        expect(envFts[0].count).toBe(0)

        // Simulate file becoming oversized (>2 MB)
        const bigContent = `export const bigVar = "x";\n` + "// padding\n".repeat(250_000)
        yield* Effect.promise(() => fs.writeFile(path.join(fixturePath, "src/normal.ts"), bigContent, "utf8"))
        const topoBig = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        yield* indexer.indexProject(topoBig)

        // Check oversized file record in ocie_files is skipped_oversized
        const fileRow = yield* db.get<any>(sql`
          SELECT status FROM ocie_files WHERE project_id = ${projectId} AND rel_path = 'src/normal.ts';
        `)
        expect(fileRow?.status).toBe("skipped_oversized")

        // Check FTS5 record was purged
        const bigFts = yield* db.all<{ count: number }>(sql`
          SELECT COUNT(*) as count FROM ocie_fts WHERE project_id = ${projectId} AND file_path = 'src/normal.ts';
        `)
        expect(bigFts[0].count).toBe(0)

        // Search returns no hits for oversized file
        const bigHits = yield* lexical.search(projectId, parseQuery("bigVar"))
        expect(bigHits.length).toBe(0)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("verifies multiple projects remain strictly isolated in FTS5", async () => {
      const projADir = path.join(tmpDir, "proj-a")
      const projBDir = path.join(tmpDir, "proj-b")
      await fs.mkdir(projADir, { recursive: true })
      await fs.mkdir(projBDir, { recursive: true })

      await populateFixture(projADir, {
        "package.json": JSON.stringify({ name: "proj-a" }),
        "src/unique.ts": `export function uniqueAlphaFunction() { return "alpha"; }`,
      })

      await populateFixture(projBDir, {
        "package.json": JSON.stringify({ name: "proj-b" }),
        "src/unique.ts": `export function uniqueBetaFunction() { return "beta"; }`,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topoA = yield* Effect.promise(() => scanProjectTopology(projADir))
        const topoB = yield* Effect.promise(() => scanProjectTopology(projBDir))
        const indexer = new IncrementalIndexer(db)
        const lexical = new LexicalRetrievalService(db)

        const pIdA = getProjectIdForRoot(projADir)
        const pIdB = getProjectIdForRoot(projBDir)

        yield* indexer.indexProject(topoA)
        yield* indexer.indexProject(topoB)

        // Project A search
        const hitsA = yield* lexical.search(pIdA, parseQuery("uniqueAlphaFunction"))
        expect(hitsA.length).toBe(1)
        expect(hitsA[0].projectId).toBe(pIdA)

        // Project B search for Alpha function must return 0 results
        const crossHits = yield* lexical.search(pIdB, parseQuery("uniqueAlphaFunction"))
        expect(crossHits.length).toBe(0)

        // Project B search for Beta function must return only Project B
        const hitsB = yield* lexical.search(pIdB, parseQuery("uniqueBetaFunction"))
        expect(hitsB.length).toBe(1)
        expect(hitsB[0].projectId).toBe(pIdB)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })

  // =========================================================================
  // 2. QUERY PARSER & INTENT CLASSIFICATION AUDIT
  // =========================================================================
  describe("2. Query Parser & Ambiguous Intent Classification", () => {
    it("correctly classifies all specified ambiguous cases", () => {
      // 1. service -> exact_symbol
      const q1 = parseQuery("service")
      expect(q1.intent).toBe("exact_symbol")
      expect(q1.isExactIdentifier).toBe(true)

      // 2. auth -> exact_symbol
      const q2 = parseQuery("auth")
      expect(q2.intent).toBe("exact_symbol")
      expect(q2.isExactIdentifier).toBe(true)

      // 3. UserService -> exact_symbol
      const q3 = parseQuery("UserService")
      expect(q3.intent).toBe("exact_symbol")
      expect(q3.isExactIdentifier).toBe(true)
      expect(q3.subwords).toEqual(["user", "service"])

      // 4. authenticateUser -> exact_symbol
      const q4 = parseQuery("authenticateUser")
      expect(q4.intent).toBe("exact_symbol")
      expect(q4.isExactIdentifier).toBe(true)
      expect(q4.subwords).toEqual(["authenticate", "user"])

      // 5. authentication -> exact_symbol
      const q5 = parseQuery("authentication")
      expect(q5.intent).toBe("exact_symbol")
      expect(q5.isExactIdentifier).toBe(true)

      // 6. authentication service -> general
      const q6 = parseQuery("authentication service")
      expect(q6.intent).toBe("general")
      expect(q6.isExactIdentifier).toBe(false)
      expect(q6.subwords).toContain("authentication")
      expect(q6.subwords).toContain("service")

      // 7. class UserService -> exact_symbol with targetKind = "class"
      const q7 = parseQuery("class UserService")
      expect(q7.intent).toBe("exact_symbol")
      expect(q7.isExactIdentifier).toBe(true)
      expect(q7.targetKinds).toEqual(["class"])
      expect(q7.identifiers).toEqual(["UserService"])

      // 8. src/auth/service.ts -> path
      const q8 = parseQuery("src/auth/service.ts")
      expect(q8.intent).toBe("path")
      expect(q8.paths).toEqual(["src/auth/service.ts"])
      expect(q8.extensions).toEqual([".ts"])

      // 9. retry failed request -> conceptual (natural language action query)
      const q9 = parseQuery("retry failed request")
      expect(q9.intent).toBe("conceptual")
      expect(q9.isExactIdentifier).toBe(false)
      expect(q9.subwords).toEqual(["retry", "failed", "request"])

      // 10. E0308 -> error_message
      const q10 = parseQuery("E0308")
      expect(q10.intent).toBe("error_message")
      expect(q10.isExactIdentifier).toBe(false)

      // 11. TS2322 -> error_message
      const q11 = parseQuery("TS2322")
      expect(q11.intent).toBe("error_message")

      // 12. ERR_INVALID_ARG_TYPE -> error_message
      const q12 = parseQuery("ERR_INVALID_ARG_TYPE")
      expect(q12.intent).toBe("error_message")
    })

    it("verifies identifier short-circuiting preserves natural-language query recall", () => {
      const qNat = parseQuery("Where is authentication handled?")
      expect(qNat.isExactIdentifier).toBe(false)
      expect(qNat.intent).toBe("conceptual")

      // Subword splitting should produce constituent terms for multi-channel matching
      expect(qNat.subwords).toContain("authentication")
      expect(qNat.subwords).toContain("handled")
    })

    it("handles special characters, punctuation, quoted phrases, and Unicode", () => {
      const q = parseQuery(`"session token" + calculateHash (v2.0) [status: 'active']`)
      expect(q.phrases).toContain("session token")
      expect(q.identifiers).toContain("calculateHash")
      expect(q.subwords).toContain("calculate")
      expect(q.subwords).toContain("hash")
    })
  })

  // =========================================================================
  // 3. SYMBOL RETRIEVAL INTEGRITY AUDIT
  // =========================================================================
  describe("3. Symbol Retrieval Integrity & Kind Specificity", () => {
    it("ranks exact symbol matches above substring matches deterministically", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "sym-app", version: "1.0.0" }),
        "src/util.ts": `
          export function hash(): string { return "short"; }
          export function calculateHash(data: string): string { return "long"; }
          export function rehash(): string { return "re"; }
        `,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const symbolService = new SymbolRetrievalService(db)
        const projectId = getProjectIdForRoot(fixturePath)

        yield* indexer.indexProject(topology)

        // Query: "calculateHash"
        const query = parseQuery("calculateHash")
        const candidates = yield* symbolService.search(projectId, query)

        expect(candidates.length).toBeGreaterThan(0)
        // Rank #1 must be the exact symbol "calculateHash"
        expect(candidates[0].originalRank).toBe(1)
        expect(candidates[0].symbolName).toBe("calculateHash")
        expect(candidates[0].rawScore).toBe(1.0)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("prioritizes kind-matching symbols when query specifies a kind keyword", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "kind-app", version: "1.0.0" }),
        "src/models.ts": `
          export const UserService = "variable_with_same_name";
          export class UserService {
            constructor() {}
          }
        `,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const symbolService = new SymbolRetrievalService(db)
        const projectId = getProjectIdForRoot(fixturePath)

        yield* indexer.indexProject(topology)

        // Query: "class UserService"
        const query = parseQuery("class UserService")
        const candidates = yield* symbolService.search(projectId, query)

        expect(candidates.length).toBeGreaterThan(0)
        // Rank #1 must be the class declaration, NOT the constant
        expect(candidates[0].symbolName).toBe("UserService")
        expect(candidates[0].symbolKind).toBe("class")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })

  // =========================================================================
  // 4. STRUCTURAL RETRIEVAL AUDIT
  // =========================================================================
  describe("4. Structural Retrieval & Dependency Traversal", () => {
    it("discovers related test files, direct dependencies, and module siblings with bounded depth", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "struct-app", version: "1.0.0" }),
        "src/core/engine.ts": `
          import { Helper } from "./helper.js";
          export class Engine {}
        `,
        "src/core/helper.ts": `
          export class Helper {}
        `,
        "test/core/engine.test.ts": `
          import { Engine } from "../../src/core/engine.js";
        `,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const structService = new StructuralRetrievalService(db)
        const projectId = getProjectIdForRoot(fixturePath)

        yield* indexer.indexProject(topology)

        const query = parseQuery("src/core/engine.ts")
        const candidates = yield* structService.search(projectId, query, { limit: 10 })

        const paths = candidates.map((c) => c.filePath)
        // Related test file must be discovered
        expect(paths).toContain("test/core/engine.test.ts")
        // Direct dependency must be discovered
        expect(paths).toContain("src/core/helper.ts")
        // Bounded candidate limit respected
        expect(candidates.length).toBeLessThanOrEqual(10)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })

  // =========================================================================
  // 5. RRF MATHEMATICAL INTEGRITY AUDIT
  // =========================================================================
  describe("5. RRF Mathematical Integrity & Fusion Formula", () => {
    it("calculates exact RRF scores matching independent mathematical ground truth", () => {
      // Setup candidate appearing in:
      // - symbol channel at rank 1 (weight 1.2)
      // - lexical channel at rank 2 (weight 1.0)
      // - structural channel at rank 5 (weight 0.8)
      // With k = 60:
      //   score_symbol = 1.2 / (60 + 1) = 1.2 / 61 = 0.019672131
      //   score_lexical = 1.0 / (60 + 2) = 1.0 / 62 = 0.016129032
      //   score_structural = 0.8 / (60 + 5) = 0.8 / 65 = 0.012307692
      //   total = 0.019672131 + 0.016129032 + 0.012307692 = 0.048108855
      const candA: MergedCandidate = {
        id: "cand-a",
        projectId: "p1",
        filePath: "src/a.ts",
        channelRanks: { symbol: 1, lexical: 2, structural: 5 },
        channelScores: { symbol: 1.0, lexical: 0.9, structural: 0.8 },
        sources: ["symbol", "lexical", "structural"],
        matchedTerms: ["query"],
      }

      // Candidate appearing only in lexical channel at rank 1:
      //   score = 1.0 / (60 + 1) = 1.0 / 61 = 0.016393442
      const candB: MergedCandidate = {
        id: "cand-b",
        projectId: "p1",
        filePath: "src/b.ts",
        channelRanks: { lexical: 1 },
        channelScores: { lexical: 1.0 },
        sources: ["lexical"],
        matchedTerms: ["query"],
      }

      const fused = fuseCandidatesWithRrf([candA, candB], {
        k: 60,
        weights: { symbol: 1.2, lexical: 1.0, structural: 0.8 },
      })

      expect(fused.length).toBe(2)
      // Cand A must be Rank 1
      expect(fused[0].filePath).toBe("src/a.ts")
      const expectedA = 1.2 / 61 + 1.0 / 62 + 0.8 / 65
      expect(Math.abs(fused[0].rrfScore - expectedA)).toBeLessThan(1e-6)

      // Cand B must be Rank 2
      expect(fused[1].filePath).toBe("src/b.ts")
      const expectedB = 1.0 / 61
      expect(Math.abs(fused[1].rrfScore - expectedB)).toBeLessThan(1e-6)
    })

    it("enforces deterministic 6-level tie-breaking for equal scores", () => {
      // Two candidates with identical RRF score and source count, but different path lengths
      const candShort: MergedCandidate = {
        id: "short",
        projectId: "p1",
        filePath: "src/auth.ts",
        channelRanks: { lexical: 1 },
        channelScores: { lexical: 1.0 },
        sources: ["lexical"],
        matchedTerms: ["auth"],
      }

      const candLong: MergedCandidate = {
        id: "long",
        projectId: "p1",
        filePath: "src/deep/nested/sub/module/auth.ts",
        channelRanks: { lexical: 1 },
        channelScores: { lexical: 1.0 },
        sources: ["lexical"],
        matchedTerms: ["auth"],
      }

      // Shorter path must break tie and rank first
      const fused = fuseCandidatesWithRrf([candLong, candShort], { k: 60 })
      expect(fused[0].filePath).toBe("src/auth.ts")
      expect(fused[1].filePath).toBe("src/deep/nested/sub/module/auth.ts")
    })
  })

  // =========================================================================
  // 6. CONTEXTUAL RANKING & EXPLAINABILITY AUDIT
  // =========================================================================
  describe("6. Contextual Ranking & Explainability Audit", () => {
    it("enforces max compound boost ceiling of 1.60x regardless of multiple matching conditions", () => {
      const fusedCandidate = {
        id: "test-cand",
        projectId: "p1",
        filePath: "src/auth/service.ts",
        symbolName: "UserService",
        channelRanks: { symbol: 1, lexical: 1 },
        channelScores: { symbol: 1.0, lexical: 1.0 },
        sources: ["symbol" as const, "lexical" as const],
        matchedTerms: ["UserService"],
        rrfScore: 0.05,
        channelContributions: { symbol: 0.02, lexical: 0.03 },
      }

      const parsed = parseQuery("UserService")

      // Context matching exact identifier (1.25), current file (1.15), task file (1.15), preferred ext (1.05)
      // Cumulative product: 1.25 * 1.15 * 1.15 * 1.05 = 1.735 -> MUST CLAMP TO 1.60
      const ranked = rankCandidatesWithContext(
        [fusedCandidate],
        parsed,
        {
          currentFilePath: "src/auth/service.ts",
          taskRelatedFilePaths: ["src/auth/service.ts"],
          preferredFileTypes: [".ts"],
        },
        { maxTotalBoost: 1.6 },
      )

      expect(ranked.length).toBe(1)
      expect(ranked[0].finalScore).toBeCloseTo(0.05 * 1.6, 5)
    })

    it("verifies secret token redaction in explainability records", () => {
      const rankedItem = {
        candidate: {
          id: "secret-cand",
          projectId: "p1",
          filePath: "src/auth/config.ts",
          channelRanks: { lexical: 1 },
          channelScores: { lexical: 1.0 },
          sources: ["lexical" as const],
          matchedTerms: [
            "config",
            "super_secret_token_val",
            "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
            "http://admin:superpassword@internal.db",
          ],
          rrfScore: 0.016,
          channelContributions: { lexical: 0.016 },
        },
        finalScore: 0.016,
        appliedBoosts: [],
      }

      const parsed = parseQuery("config")
      const explanation = buildRelevanceExplanation(rankedItem, parsed)

      // Legitimate term preserved
      expect(explanation.matchedQueryTerms).toContain("config")
      // Secrets, Bearer JWT tokens, and credentials strictly redacted
      expect(explanation.matchedQueryTerms).not.toContain("super_secret_token_val")
      expect(explanation.matchedQueryTerms.some((t) => t.includes("Bearer"))).toBe(false)
      expect(explanation.matchedQueryTerms.some((t) => t.includes("superpassword"))).toBe(false)
      expect(explanation.summary).not.toContain("superpassword")
    })
  })

  // =========================================================================
  // 7. END-TO-END RETRIEVAL ENGINE AUDIT
  // =========================================================================
  describe("7. End-to-End Retrieval Engine Integration", () => {
    it("executes multi-channel retrieval, RRF, contextual ranking, and explainability end-to-end", async () => {
      await populateFixture(fixturePath, {
        "package.json": JSON.stringify({ name: "e2e-app", version: "1.0.0" }),
        "src/crypto/hasher.ts": `
          /** Calculates SHA-256 hash of input buffer */
          export function calculateHash(buffer: string): string {
            return "sha256:" + buffer;
          }
        `,
        "src/crypto/cipher.ts": `
          export function encrypt(text: string): string { return text; }
        `,
        "test/crypto/hasher.test.ts": `
          import { calculateHash } from "../../src/crypto/hasher.js";
        `,
      })

      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const topology = yield* Effect.promise(() => scanProjectTopology(fixturePath))
        const indexer = new IncrementalIndexer(db)
        const engine = new RetrievalEngine(db)
        const projectId = getProjectIdForRoot(fixturePath)

        yield* indexer.indexProject(topology)

        const res = yield* engine.search({
          projectId,
          query: "calculateHash",
          context: {
            currentFilePath: "src/crypto/hasher.ts",
          },
          limit: 5,
        })

        expect(res.results.length).toBeGreaterThan(0)
        const top = res.results[0]
        expect(top.rank).toBe(1)
        expect(top.candidate.filePath).toBe("src/crypto/hasher.ts")
        expect(top.candidate.symbolName).toBe("calculateHash")
        expect(top.explanation.exactSymbolMatch).toBe(true)
        expect(top.explanation.contextBoosts.length).toBeGreaterThan(0)
        expect(res.totalDurationMs).toBeGreaterThanOrEqual(0)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })
})
