/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4.1 — Hybrid Retrieval Engine: Comprehensive Quality & Performance Evaluation Suite
 *
 * Evaluates 32 labeled ground-truth queries covering:
 *   - Exact identifiers
 *   - Conceptual queries
 *   - Natural-language action queries
 *   - File paths
 *   - Error codes & compiler diagnostics
 *   - Structural relations & test discovery
 *   - Kind-qualified lookups
 *   - Multi-target queries
 *   - Zero-match out-of-scope queries
 *
 * Metrics computed:
 *   - Recall@5, Recall@10
 *   - Mean Reciprocal Rank (MRR)
 *   - Standard Precision@5
 *   - Normalized Precision@5 (R-Precision)
 *   - Channel execution averages (lexical, symbol, structural)
 *   - Latency distribution (mean, median, p95, max, cold vs warm)
 *   - 100% Deterministic result stability across repeated passes
 *
 * Saves results to `packages/core/retrieval-benchmark-results.json`.
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { scanProjectTopology } from "../../src/context/workspace-topology.js"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import type { RetrievalResult } from "../../src/context/retrieval/types.js"

interface LabeledQuery {
  id: string
  query: string
  intent: string
  expectedFiles: string[]
  expectedSymbols?: string[]
}

const EVALUATION_QUERIES: LabeledQuery[] = [
  // 1. Conceptual / Natural Language Queries
  {
    id: "Q1",
    query: "Where is authentication handled?",
    intent: "conceptual",
    expectedFiles: ["src/auth/service.ts"],
    expectedSymbols: ["UserService", "authenticate"],
  },
  {
    id: "Q2",
    query: "Find the function that retries failed requests",
    intent: "conceptual",
    expectedFiles: ["src/net/retry.ts"],
    expectedSymbols: ["retryRequest"],
  },
  {
    id: "Q3",
    query: "Where is the session token validated?",
    intent: "conceptual",
    expectedFiles: ["src/auth/token.ts"],
    expectedSymbols: ["validateToken"],
  },
  {
    id: "Q4",
    query: "Find the database migration logic",
    intent: "conceptual",
    expectedFiles: ["src/db/migrations.ts"],
    expectedSymbols: ["runMigrations"],
  },
  {
    id: "Q5",
    query: "Where are errors converted into user-facing messages?",
    intent: "conceptual",
    expectedFiles: ["src/errors/formatter.ts"],
    expectedSymbols: ["formatErrorMessage"],
  },
  {
    id: "Q6",
    query: "validate session tokens and extract security claims",
    intent: "conceptual",
    expectedFiles: ["src/auth/token.ts"],
    expectedSymbols: ["validateToken"],
  },
  {
    id: "Q7",
    query: "exponential backoff retry strategy",
    intent: "conceptual",
    expectedFiles: ["src/net/retry.ts"],
    expectedSymbols: ["retryRequest"],
  },
  {
    id: "Q8",
    query: "database connection pool config",
    intent: "conceptual",
    expectedFiles: ["src/db/connection.ts", "src/config/app.ts", "src/config/database.ts"],
  },

  // 2. Exact Identifier Lookups
  {
    id: "Q9",
    query: "UserService",
    intent: "exact_symbol",
    expectedFiles: ["src/auth/service.ts"],
    expectedSymbols: ["UserService"],
  },
  {
    id: "Q10",
    query: "calculateHash",
    intent: "exact_symbol",
    expectedFiles: ["src/crypto/hasher.ts"],
    expectedSymbols: ["calculateHash"],
  },
  {
    id: "Q11",
    query: "HttpClient",
    intent: "exact_symbol",
    expectedFiles: ["src/net/client.ts"],
    expectedSymbols: ["HttpClient"],
  },
  {
    id: "Q12",
    query: "DatabasePool",
    intent: "exact_symbol",
    expectedFiles: ["src/db/connection.ts"],
    expectedSymbols: ["DatabasePool"],
  },
  {
    id: "Q13",
    query: "EventEmitter",
    intent: "exact_symbol",
    expectedFiles: ["src/events/emitter.ts"],
    expectedSymbols: ["EventEmitter"],
  },
  {
    id: "Q14",
    query: "EventBus",
    intent: "exact_symbol",
    expectedFiles: ["src/events/bus.ts"],
    expectedSymbols: ["EventBus"],
  },
  {
    id: "Q15",
    query: "encrypt",
    intent: "exact_symbol",
    expectedFiles: ["src/crypto/cipher.ts"],
    expectedSymbols: ["encrypt"],
  },
  {
    id: "Q16",
    query: "buildDefaultHeaders",
    intent: "exact_symbol",
    expectedFiles: ["src/net/headers.ts"],
    expectedSymbols: ["buildDefaultHeaders"],
  },

  // 3. Kind-Qualified Searches
  {
    id: "Q17",
    query: "class UserService",
    intent: "exact_symbol",
    expectedFiles: ["src/auth/service.ts"],
    expectedSymbols: ["UserService"],
  },
  {
    id: "Q18",
    query: "interface DatabaseConfig",
    intent: "exact_symbol",
    expectedFiles: ["src/db/connection.ts"],
    expectedSymbols: ["DatabaseConfig"],
  },
  {
    id: "Q19",
    query: "function retryRequest",
    intent: "exact_symbol",
    expectedFiles: ["src/net/retry.ts"],
    expectedSymbols: ["retryRequest"],
  },

  // 4. File Path Queries
  {
    id: "Q20",
    query: "src/net/retry.ts",
    intent: "path",
    expectedFiles: ["src/net/retry.ts"],
  },
  {
    id: "Q21",
    query: "src/db/migrations.ts",
    intent: "path",
    expectedFiles: ["src/db/migrations.ts"],
  },
  {
    id: "Q22",
    query: "src/crypto/hasher.ts",
    intent: "path",
    expectedFiles: ["src/crypto/hasher.ts"],
  },

  // 5. Error Code & Diagnostic Lookups
  {
    id: "Q23",
    query: "E0308",
    intent: "error_message",
    expectedFiles: ["src/errors/codes.ts"],
    expectedSymbols: ["E0308"],
  },
  {
    id: "Q24",
    query: "TS2322",
    intent: "error_message",
    expectedFiles: ["src/errors/codes.ts"],
    expectedSymbols: ["TS2322"],
  },
  {
    id: "Q25",
    query: "NetworkError",
    intent: "exact_symbol",
    expectedFiles: ["src/errors/custom.ts"],
    expectedSymbols: ["NetworkError"],
  },
  {
    id: "Q26",
    query: "AuthenticationError",
    intent: "exact_symbol",
    expectedFiles: ["src/errors/custom.ts"],
    expectedSymbols: ["AuthenticationError"],
  },

  // 6. Structural & Dependency Queries
  {
    id: "Q27",
    query: "tests for auth service",
    intent: "structural",
    expectedFiles: ["test/auth/service.test.ts"],
  },
  {
    id: "Q28",
    query: "tests for retry",
    intent: "structural",
    expectedFiles: ["test/net/retry.test.ts"],
  },
  {
    id: "Q29",
    query: "entrypoint",
    intent: "structural",
    expectedFiles: ["src/index.ts"],
  },

  // 7. Ambiguous Terms
  {
    id: "Q30",
    query: "service",
    intent: "exact_symbol",
    expectedFiles: ["src/auth/service.ts"],
  },

  // 8. No-Match Zero-Hit Queries
  {
    id: "Q31",
    query: "QuantumSuperconductorHyperdriveXYZ",
    intent: "exact_symbol",
    expectedFiles: [],
  },
  {
    id: "Q32",
    query: "nonExistentModuleSymbol999",
    intent: "exact_symbol",
    expectedFiles: [],
  },
]

async function populateBenchmarkProject(fixtureDir: string): Promise<void> {
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: "openforge-benchmark-eval",
      version: "1.0.0",
      description: "Evaluation fixture project for OCIE Hybrid Retrieval Engine",
    }),
    "src/index.ts": `
      export * from "./auth/service.js";
      export * from "./net/client.js";
      export * from "./db/connection.js";
      export * from "./config/app.js";
    `,
    "src/auth/service.ts": `
      import { validateToken } from "./token.js";
      import { AuthConfig } from "./types.js";

      export class UserService {
        constructor(private readonly config: AuthConfig) {}

        /**
         * Authenticates incoming user credential requests against secure backend.
         */
        async authenticate(username: string, pass: string): Promise<boolean> {
          if (!username || !pass) return false;
          return username.length > 3 && pass.length > 5;
        }
      }
    `,
    "src/auth/token.ts": `
      /**
       * Validates active session tokens and extracts security claims.
       */
      export function validateToken(sessionToken: string): boolean {
        if (!sessionToken || !sessionToken.startsWith("Bearer ")) return false;
        return sessionToken.length > 20;
      }
    `,
    "src/auth/types.ts": `
      export interface AuthConfig {
        readonly issuer: string;
        readonly audience: string;
        readonly expirySeconds: number;
      }
    `,
    "test/auth/service.test.ts": `
      import { UserService } from "../../src/auth/service.js";
      // Unit test suite verifying UserService authentication workflows
    `,
    "src/net/client.ts": `
      import { retryRequest } from "./retry.js";
      export class HttpClient {
        async get(url: string) {
          return retryRequest(() => fetch(url));
        }
      }
    `,
    "src/net/retry.ts": `
      /**
       * Retries failed HTTP requests with exponential backoff strategy.
       */
      export async function retryRequest<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
        let lastError: any;
        for (let attempt = 0; attempt < maxRetries; attempt++) {
          try {
            return await fn();
          } catch (err) {
            lastError = err;
          }
        }
        throw lastError;
      }
    `,
    "src/net/headers.ts": `
      export function buildDefaultHeaders() {
        return { "User-Agent": "OpenForge/1.0" };
      }
    `,
    "test/net/retry.test.ts": `
      import { retryRequest } from "../../src/net/retry.js";
      // Test suite verifying network request retry with exponential backoff
    `,
    "src/db/connection.ts": `
      export interface DatabaseConfig {
        readonly host: string;
        readonly port: number;
        readonly poolSize: number;
      }

      export class DatabasePool {
        constructor(private readonly config: DatabaseConfig) {}
        async connect() { return true; }
      }
    `,
    "src/db/migrations.ts": `
      /**
       * Runs pending database schema migrations in topological order.
       */
      export async function runMigrations(dbPool: any): Promise<void> {
        console.log("Applying database migrations");
      }
    `,
    "src/db/schema.ts": `
      export const usersTable = "users";
      export const sessionsTable = "sessions";
    `,
    "test/db/migrations.test.ts": `
      import { runMigrations } from "../../src/db/migrations.js";
    `,
    "src/errors/formatter.ts": `
      /**
       * Formats internal errors into friendly user-facing messages.
       */
      export function formatErrorMessage(err: Error): string {
        return "An error occurred: " + err.message;
      }
    `,
    "src/errors/custom.ts": `
      export class NetworkError extends Error {}
      export class AuthenticationError extends Error {}
    `,
    "src/errors/codes.ts": `
      /** Compiler and diagnostic error definitions */
      export const E0308 = "E0308: mismatched types";
      export const TS2322 = "TS2322: Type is not assignable to type";
      export const ERR_INVALID_ARG_TYPE = "ERR_INVALID_ARG_TYPE: The argument must be of type string";
    `,
    "src/crypto/hasher.ts": `
      export function calculateHash(data: string): string {
        return "sha256:" + data;
      }
    `,
    "src/crypto/cipher.ts": `
      export function encrypt(text: string): string {
        return "enc:" + text;
      }
    `,
    "src/config/app.ts": `
      export interface ApplicationConfig {
        readonly env: "development" | "production";
        readonly port: number;
        readonly dbPoolSize: number;
      }
    `,
    "src/config/database.ts": `
      export interface DatabasePoolSettings {
        readonly minConnections: number;
        readonly maxConnections: number;
      }
    `,
    "src/events/emitter.ts": `
      export class EventEmitter {
        emit(event: string, ...args: any[]) {}
      }
    `,
    "src/events/bus.ts": `
      import { EventEmitter } from "./emitter.js";
      export class EventBus extends EventEmitter {}
    `,
  }

  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = path.join(fixtureDir, relPath)
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.writeFile(fullPath, content.trim(), "utf8")
  }
}

async function runEvaluation() {
  console.log("================================================================================")
  console.log("  OpenForge Context Intelligence Engine (OCIE) — Phase 7.4.1")
  console.log("  Intelligent Hybrid Retrieval Engine Quality & Performance Evaluation")
  console.log("================================================================================\n")

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-retrieval-benchmark-"))
  const projectDir = path.join(tmpDir, "eval-workspace")
  await fs.mkdir(projectDir, { recursive: true })

  try {
    await populateBenchmarkProject(projectDir)

    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const topology = yield* Effect.promise(() => scanProjectTopology(projectDir))
      const indexer = new IncrementalIndexer(db)
      const engine = new RetrievalEngine(db)
      const projectId = getProjectIdForRoot(projectDir)

      console.log("Indexing evaluation project workspace...")
      const indexRes = yield* indexer.indexProject(topology)
      console.log(
        `✓ Indexed ${indexRes.filesParsed} files (${indexRes.totalSymbols} symbols) in ${indexRes.durationMs}ms\n`,
      )

      console.log("--------------------------------------------------------------------------------")
      console.log("PART 1: RETRIEVAL QUALITY EVALUATION (32 LABELED BENCHMARK QUERIES)")
      console.log("--------------------------------------------------------------------------------\n")

      const queryMetrics: Array<{
        id: string
        query: string
        intent: string
        hitAt5: boolean
        hitAt10: boolean
        reciprocalRank: number
        precisionAt5: number
        normalizedPrecisionAt5: number
        topRanked: string
        durationMs: number
      }> = []

      const allLatencies: number[] = []
      const channelLatencySums = { lexical: 0, symbol: 0, structural: 0 }
      let coldLatencyMs = 0

      const firstPassResults: Map<string, string[]> = new Map()

      let queryIndex = 0
      for (const q of EVALUATION_QUERIES) {
        queryIndex++
        const start = performance.now()
        const res: RetrievalResult = yield* engine.search({
          projectId,
          query: q.query,
          limit: 10,
        })
        const durationMs = Math.round((performance.now() - start) * 100) / 100
        allLatencies.push(durationMs)
        if (queryIndex === 1) {
          coldLatencyMs = durationMs
        }

        channelLatencySums.lexical += res.channelStats.lexical.durationMs
        channelLatencySums.symbol += res.channelStats.symbol.durationMs
        channelLatencySums.structural += res.channelStats.structural.durationMs

        // Record top candidate keys for stability test
        firstPassResults.set(
          q.id,
          res.results.map((r) => r.candidate.filePath),
        )

        // Evaluate relevance
        const hasExpectedTargets = q.expectedFiles.length > 0 || (q.expectedSymbols?.length ?? 0) > 0
        let firstHitRank = 0
        let relevantCountAt5 = 0

        if (hasExpectedTargets) {
          for (let i = 0; i < res.results.length; i++) {
            const item = res.results[i]
            const isFileMatch = q.expectedFiles.includes(item.candidate.filePath)
            const isSymbolMatch = q.expectedSymbols?.includes(item.candidate.symbolName ?? "") ?? false

            if (isFileMatch || isSymbolMatch) {
              if (firstHitRank === 0) {
                firstHitRank = i + 1
              }
              if (i < 5) {
                relevantCountAt5++
              }
            }
          }
        } else {
          // Zero-hit query expected (no matches is correct behavior)
          firstHitRank = res.results.length === 0 ? 1 : 0
        }

        const hitAt5 = hasExpectedTargets ? firstHitRank > 0 && firstHitRank <= 5 : res.results.length === 0
        const hitAt10 = hasExpectedTargets ? firstHitRank > 0 && firstHitRank <= 10 : res.results.length === 0

        const reciprocalRank = hasExpectedTargets
          ? firstHitRank > 0
            ? 1 / firstHitRank
            : 0
          : res.results.length === 0
            ? 1.0
            : 0

        const precisionAt5 = hasExpectedTargets
          ? Math.round((relevantCountAt5 / 5) * 100) / 100
          : res.results.length === 0
            ? 1.0
            : 0

        const targetDenom = Math.min(5, Math.max(1, q.expectedFiles.length))
        const normalizedPrecisionAt5 = hasExpectedTargets
          ? Math.round((relevantCountAt5 / targetDenom) * 100) / 100
          : res.results.length === 0
            ? 1.0
            : 0

        const topRanked = res.results[0]?.candidate.filePath ?? (hasExpectedTargets ? "none" : "(no hits - expected)")

        queryMetrics.push({
          id: q.id,
          query: q.query,
          intent: q.intent,
          hitAt5,
          hitAt10,
          reciprocalRank,
          precisionAt5,
          normalizedPrecisionAt5,
          topRanked,
          durationMs,
        })

        const statusIcon = hitAt5 ? "✓" : hitAt10 ? "~" : "✗"
        console.log(
          `  ${statusIcon} [${q.id}] "${q.query}" -> Rank #${firstHitRank || "MISS"} (${topRanked}) in ${durationMs}ms`,
        )
      }

      // Aggregate Metrics
      const totalQueries = queryMetrics.length
      const recallAt5 = queryMetrics.filter((m) => m.hitAt5).length / totalQueries
      const recallAt10 = queryMetrics.filter((m) => m.hitAt10).length / totalQueries
      const mrr = queryMetrics.reduce((sum, m) => sum + m.reciprocalRank, 0) / totalQueries
      const avgPrecisionAt5 = queryMetrics.reduce((sum, m) => sum + m.precisionAt5, 0) / totalQueries
      const avgNormPrecisionAt5 = queryMetrics.reduce((sum, m) => sum + m.normalizedPrecisionAt5, 0) / totalQueries

      allLatencies.sort((a, b) => a - b)
      const meanLatency = Math.round((allLatencies.reduce((a, b) => a + b, 0) / totalQueries) * 100) / 100
      const medianLatency = allLatencies[Math.floor(totalQueries * 0.5)] ?? 0
      const p95Latency = allLatencies[Math.floor(totalQueries * 0.95)] ?? allLatencies[totalQueries - 1]
      const maxLatency = allLatencies[allLatencies.length - 1] ?? 0
      const warmLatencyMs =
        Math.round((allLatencies.slice(1).reduce((a, b) => a + b, 0) / (totalQueries - 1)) * 100) / 100

      console.log("\n--------------------------------------------------------------------------------")
      console.log("PART 2: RESULT STABILITY & DETERMINISM VERIFICATION")
      console.log("--------------------------------------------------------------------------------\n")

      // Run second pass to verify bit-for-bit ranking stability
      let stabilityMatchCount = 0
      for (const q of EVALUATION_QUERIES) {
        const res2: RetrievalResult = yield* engine.search({
          projectId,
          query: q.query,
          limit: 10,
        })
        const secondPassKeys = res2.results.map((r) => r.candidate.filePath)
        const firstPassKeys = firstPassResults.get(q.id) ?? []

        const isIdentical =
          secondPassKeys.length === firstPassKeys.length &&
          secondPassKeys.every((key, idx) => key === firstPassKeys[idx])

        if (isIdentical) {
          stabilityMatchCount++
        }
      }

      const stabilityRate = stabilityMatchCount / totalQueries
      console.log(
        `  ✓ Stability Rate: ${(stabilityRate * 100).toFixed(1)}% (${stabilityMatchCount}/${totalQueries} queries produced identical rankings across passes)\n`,
      )

      console.log("================================================================================")
      console.log("  FINAL EVALUATION REPORT SUMMARY")
      console.log("================================================================================\n")
      console.log(`  Total Queries:         ${totalQueries}`)
      console.log(`  Recall@5:              ${(recallAt5 * 100).toFixed(1)}%`)
      console.log(`  Recall@10:             ${(recallAt10 * 100).toFixed(1)}%`)
      console.log(`  Mean Reciprocal Rank:  ${mrr.toFixed(4)}`)
      console.log(`  Standard Precision@5:  ${(avgPrecisionAt5 * 100).toFixed(1)}% (bounded by target counts)`)
      console.log(`  Normalized Precision:  ${(avgNormPrecisionAt5 * 100).toFixed(1)}% (R-Precision)`)
      console.log(`  Mean Search Latency:   ${meanLatency} ms`)
      console.log(`  Median Search Latency: ${medianLatency} ms`)
      console.log(`  P95 Search Latency:    ${p95Latency} ms`)
      console.log(`  Max Search Latency:    ${maxLatency} ms`)
      console.log(`  Cold Latency:          ${coldLatencyMs} ms`)
      console.log(`  Warm Latency (Mean):   ${warmLatencyMs} ms`)
      console.log(`  Result Determinism:    ${(stabilityRate * 100).toFixed(1)}%\n`)

      const reportData = {
        timestamp: new Date().toISOString(),
        totalQueries,
        recallAt5: Math.round(recallAt5 * 1000) / 1000,
        recallAt10: Math.round(recallAt10 * 1000) / 1000,
        mrr: Math.round(mrr * 10000) / 10000,
        meanPrecisionAt5: Math.round(avgPrecisionAt5 * 1000) / 1000,
        normalizedPrecisionAt5: Math.round(avgNormPrecisionAt5 * 1000) / 1000,
        latencyMetrics: {
          meanMs: meanLatency,
          medianMs: medianLatency,
          p95Ms: p95Latency,
          maxMs: maxLatency,
          coldMs: coldLatencyMs,
          warmMs: warmLatencyMs,
          channelAverages: {
            lexicalMs: Math.round((channelLatencySums.lexical / totalQueries) * 100) / 100,
            symbolMs: Math.round((channelLatencySums.symbol / totalQueries) * 100) / 100,
            structuralMs: Math.round((channelLatencySums.structural / totalQueries) * 100) / 100,
          },
        },
        stabilityRate,
        queries: queryMetrics,
      }

      const outPath = path.resolve(__dirname, "../../retrieval-benchmark-results.json")
      yield* Effect.promise(() => fs.writeFile(outPath, JSON.stringify(reportData, null, 2), "utf8"))
      console.log(`Benchmark results saved to: ${outPath}\n`)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

runEvaluation().catch(console.error)
