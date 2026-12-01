/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.7 — 120-Query Labeled Retrieval Quality Benchmark
 *
 * Evaluates:
 * - Recall@1, Recall@5, Recall@10
 * - Mean Reciprocal Rank (MRR)
 * - Hit Rate@1, Hit Rate@5
 * - Precision@5, Precision@10
 * - Target Coverage@5, Target Coverage@10
 * Broken down across 16 query categories on real indexed project fixtures.
 */

import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import { scanProjectTopology } from "../../src/context/workspace-topology.js"
import { createFixtureA, createFixtureD } from "./ocie-e2e-harness.js"

export interface LabeledQuery {
  readonly query: string
  readonly category: string
  readonly expectedTargets: readonly string[]
}

export const LABELED_QUERY_DATASET: readonly LabeledQuery[] = [
  // 1. Exact Symbol Lookup (10)
  { query: "AuthService", category: "exact_symbol", expectedTargets: ["src/auth/auth-service.ts", "AuthService"] },
  { query: "validateToken", category: "exact_symbol", expectedTargets: ["src/auth/token-manager.ts", "validateToken"] },
  {
    query: "PaymentGateway",
    category: "exact_symbol",
    expectedTargets: ["src/payments/payment-gateway.ts", "PaymentGateway"],
  },
  {
    query: "ConnectionPool",
    category: "exact_symbol",
    expectedTargets: ["src/db/connection-pool.ts", "ConnectionPool"],
  },
  {
    query: "UserRepository",
    category: "exact_symbol",
    expectedTargets: ["src/users/user-repository.ts", "UserRepository"],
  },
  { query: "EventBus", category: "exact_symbol", expectedTargets: ["packages/core/src/event-bus.ts", "EventBus"] },
  {
    query: "formatErrorMessage",
    category: "exact_symbol",
    expectedTargets: ["src/errors/error-handler.ts", "formatErrorMessage"],
  },
  { query: "loadConfig", category: "exact_symbol", expectedTargets: ["src/config/app-config.ts", "loadConfig"] },
  { query: "generateToken", category: "exact_symbol", expectedTargets: ["src/auth/token-manager.ts", "generateToken"] },
  {
    query: "ServiceRegistry",
    category: "exact_symbol",
    expectedTargets: ["packages/core/src/registry.ts", "ServiceRegistry"],
  },

  // 2. Function Lookup (10)
  { query: "login", category: "function_lookup", expectedTargets: ["src/auth/auth-service.ts"] },
  { query: "verifySession", category: "function_lookup", expectedTargets: ["src/auth/auth-service.ts"] },
  { query: "processTransaction", category: "function_lookup", expectedTargets: ["src/payments/payment-gateway.ts"] },
  { query: "refund", category: "function_lookup", expectedTargets: ["src/payments/payment-gateway.ts"] },
  { query: "acquireConnection", category: "function_lookup", expectedTargets: ["src/db/connection-pool.ts"] },
  { query: "releaseConnection", category: "function_lookup", expectedTargets: ["src/db/connection-pool.ts"] },
  { query: "hashString", category: "function_lookup", expectedTargets: ["src/utils/crypto.ts"] },
  { query: "runMigrations", category: "function_lookup", expectedTargets: ["src/db/migrations.ts"] },
  { query: "publish", category: "function_lookup", expectedTargets: ["packages/core/src/event-bus.ts"] },
  { query: "subscribe", category: "function_lookup", expectedTargets: ["packages/core/src/event-bus.ts"] },

  // 3. Class Lookup (10)
  {
    query: "class AuthService",
    category: "class_lookup",
    expectedTargets: ["src/auth/auth-service.ts", "AuthService"],
  },
  {
    query: "class PaymentGateway",
    category: "class_lookup",
    expectedTargets: ["src/payments/payment-gateway.ts", "PaymentGateway"],
  },
  {
    query: "class ConnectionPool",
    category: "class_lookup",
    expectedTargets: ["src/db/connection-pool.ts", "ConnectionPool"],
  },
  {
    query: "class UserRepository",
    category: "class_lookup",
    expectedTargets: ["src/users/user-repository.ts", "UserRepository"],
  },
  {
    query: "class EventBus",
    category: "class_lookup",
    expectedTargets: ["packages/core/src/event-bus.ts", "EventBus"],
  },
  { query: "class AppError", category: "class_lookup", expectedTargets: ["src/errors/app-error.ts", "AppError"] },
  { query: "class Logger", category: "class_lookup", expectedTargets: ["src/utils/logger.ts", "Logger"] },
  {
    query: "class ServiceRegistry",
    category: "class_lookup",
    expectedTargets: ["packages/core/src/registry.ts", "ServiceRegistry"],
  },
  {
    query: "class WebPortalApp",
    category: "class_lookup",
    expectedTargets: ["apps/web-portal/src/main.ts", "WebPortalApp"],
  },
  {
    query: "class BackgroundWorker",
    category: "class_lookup",
    expectedTargets: ["apps/worker-daemon/src/worker.js", "BackgroundWorker"],
  },

  // 4. File Path Lookup (10)
  { query: "src/auth/auth-service.ts", category: "file_path", expectedTargets: ["src/auth/auth-service.ts"] },
  {
    query: "src/payments/payment-gateway.ts",
    category: "file_path",
    expectedTargets: ["src/payments/payment-gateway.ts"],
  },
  { query: "src/db/connection-pool.ts", category: "file_path", expectedTargets: ["src/db/connection-pool.ts"] },
  { query: "src/users/user-repository.ts", category: "file_path", expectedTargets: ["src/users/user-repository.ts"] },
  { query: "src/config/app-config.ts", category: "file_path", expectedTargets: ["src/config/app-config.ts"] },
  {
    query: "packages/core/src/event-bus.ts",
    category: "file_path",
    expectedTargets: ["packages/core/src/event-bus.ts"],
  },
  { query: "packages/ui/src/button.tsx", category: "file_path", expectedTargets: ["packages/ui/src/button.tsx"] },
  { query: "apps/web-portal/src/main.ts", category: "file_path", expectedTargets: ["apps/web-portal/src/main.ts"] },
  { query: "src/errors/error-handler.ts", category: "file_path", expectedTargets: ["src/errors/error-handler.ts"] },
  { query: "src/utils/logger.ts", category: "file_path", expectedTargets: ["src/utils/logger.ts"] },

  // 5. Error Message Lookup (10)
  { query: "Pool exhausted", category: "error_message", expectedTargets: ["src/db/connection-pool.ts"] },
  {
    query: "Invalid transaction amount: must be positive",
    category: "error_message",
    expectedTargets: ["src/payments/payment-gateway.ts"],
  },
  { query: "Internal Server Error", category: "error_message", expectedTargets: ["src/errors/error-handler.ts"] },
  { query: "AppError", category: "error_message", expectedTargets: ["src/errors/app-error.ts"] },
  { query: "error code statusCode", category: "error_message", expectedTargets: ["src/errors/app-error.ts"] },
  {
    query: "Unhandled error formatErrorMessage",
    category: "error_message",
    expectedTargets: ["src/errors/error-handler.ts"],
  },
  { query: "Logger error msg", category: "error_message", expectedTargets: ["src/utils/logger.ts"] },
  { query: "transaction status failed", category: "error_message", expectedTargets: ["src/payments/transaction.ts"] },
  { query: "passwordHash mismatch", category: "error_message", expectedTargets: ["src/auth/auth-service.ts"] },
  {
    query: "session verification failure",
    category: "error_message",
    expectedTargets: ["src/auth/auth-service.ts", "src/auth/token-manager.ts"],
  },

  // 6. Bug Investigation (10)
  {
    query: "Why does login return null when password is correct?",
    category: "bug_investigation",
    expectedTargets: ["src/auth/auth-service.ts", "src/users/user-repository.ts"],
  },
  {
    query: "Investigate database connection pool exhaustion leak",
    category: "bug_investigation",
    expectedTargets: ["src/db/connection-pool.ts"],
  },
  {
    query: "Why is transaction amount validation throwing error?",
    category: "bug_investigation",
    expectedTargets: ["src/payments/payment-gateway.ts"],
  },
  {
    query: "Fix session token validation returning false",
    category: "bug_investigation",
    expectedTargets: ["src/auth/token-manager.ts", "src/auth/auth-service.ts"],
  },
  {
    query: "Debug user lookup returning undefined for valid username",
    category: "bug_investigation",
    expectedTargets: ["src/users/user-repository.ts"],
  },
  {
    query: "Why does refund fail for transaction id?",
    category: "bug_investigation",
    expectedTargets: ["src/payments/payment-gateway.ts"],
  },
  {
    query: "Investigate unhandled AppError formatting",
    category: "bug_investigation",
    expectedTargets: ["src/errors/error-handler.ts", "src/errors/app-error.ts"],
  },
  {
    query: "Troubleshoot connection pool acquire failure",
    category: "bug_investigation",
    expectedTargets: ["src/db/connection-pool.ts"],
  },
  {
    query: "Fix EventBus listener not receiving published event",
    category: "bug_investigation",
    expectedTargets: ["packages/core/src/event-bus.ts"],
  },
  {
    query: "Debug ServiceRegistry missing registered service",
    category: "bug_investigation",
    expectedTargets: ["packages/core/src/registry.ts"],
  },

  // 7. Architecture Questions (8)
  {
    query: "Where is user authentication and session management handled?",
    category: "architecture",
    expectedTargets: ["src/auth/auth-service.ts", "src/auth/token-manager.ts"],
  },
  {
    query: "How are database connections pooled and managed?",
    category: "architecture",
    expectedTargets: ["src/db/connection-pool.ts"],
  },
  {
    query: "What is the payment gateway transaction flow?",
    category: "architecture",
    expectedTargets: ["src/payments/payment-gateway.ts", "src/payments/transaction.ts"],
  },
  {
    query: "How is application configuration structured and loaded?",
    category: "architecture",
    expectedTargets: ["src/config/app-config.ts"],
  },
  {
    query: "Where is the central cross-package event bus defined?",
    category: "architecture",
    expectedTargets: ["packages/core/src/event-bus.ts", "packages/core/src/index.ts"],
  },
  {
    query: "How are user entities modeled and persisted in repository?",
    category: "architecture",
    expectedTargets: ["src/users/user-model.ts", "src/users/user-repository.ts"],
  },
  {
    query: "Where is central error hierarchy and formatting defined?",
    category: "architecture",
    expectedTargets: ["src/errors/app-error.ts", "src/errors/error-handler.ts"],
  },
  {
    query: "How is service dependency resolution handled in core?",
    category: "architecture",
    expectedTargets: ["packages/core/src/registry.ts"],
  },

  // 8. Dependency Questions (8)
  {
    query: "Which module imports validateToken from token-manager?",
    category: "dependency",
    expectedTargets: ["src/auth/auth-service.ts"],
  },
  {
    query: "What files import UserRepository?",
    category: "dependency",
    expectedTargets: ["src/auth/auth-service.ts", "src/index.ts"],
  },
  {
    query: "Which files consume transaction interface?",
    category: "dependency",
    expectedTargets: ["src/payments/payment-gateway.ts"],
  },
  {
    query: "Where is EventBus imported across monorepo apps?",
    category: "dependency",
    expectedTargets: ["apps/web-portal/src/main.ts", "apps/worker-daemon/src/worker.js"],
  },
  {
    query: "What imports Button from @monorepo/ui?",
    category: "dependency",
    expectedTargets: ["apps/web-portal/src/main.ts"],
  },
  { query: "Who calls formatErrorMessage?", category: "dependency", expectedTargets: ["src/errors/error-handler.ts"] },
  { query: "What depends on app-error.ts?", category: "dependency", expectedTargets: ["src/errors/error-handler.ts"] },
  { query: "Which entrypoint exports connection pool?", category: "dependency", expectedTargets: ["src/index.ts"] },

  // 9. Test Discovery (8)
  {
    query: "Find tests for AuthService",
    category: "test_discovery",
    expectedTargets: ["test/auth/auth-service.test.ts"],
  },
  {
    query: "Find tests for UserRepository",
    category: "test_discovery",
    expectedTargets: ["test/users/user-repository.test.ts"],
  },
  {
    query: "Find tests for PaymentGateway",
    category: "test_discovery",
    expectedTargets: ["test/payments/payment-gateway.test.ts"],
  },
  {
    query: "Find tests for ConnectionPool",
    category: "test_discovery",
    expectedTargets: ["test/db/connection-pool.test.ts"],
  },
  {
    query: "Find tests for Logger utility",
    category: "test_discovery",
    expectedTargets: ["test/utils/logger.test.ts"],
  },
  {
    query: "Find tests for WebPortalApp",
    category: "test_discovery",
    expectedTargets: ["apps/web-portal/test/main.test.ts"],
  },
  {
    query: "Find authentication unit tests",
    category: "test_discovery",
    expectedTargets: ["test/auth/auth-service.test.ts"],
  },
  {
    query: "Find payment processing test cases",
    category: "test_discovery",
    expectedTargets: ["test/payments/payment-gateway.test.ts"],
  },

  // 10. Configuration Lookup (6)
  {
    query: "Where is databaseUrl configured?",
    category: "configuration",
    expectedTargets: ["src/config/app-config.ts"],
  },
  { query: "Find server port configuration", category: "configuration", expectedTargets: ["src/config/app-config.ts"] },
  { query: "Find tsconfig target and module settings", category: "configuration", expectedTargets: ["tsconfig.json"] },
  { query: "Find package.json build and test scripts", category: "configuration", expectedTargets: ["package.json"] },
  {
    query: "Where is environment set to test?",
    category: "configuration",
    expectedTargets: ["src/config/app-config.ts"],
  },
  { query: "Where are monorepo workspaces declared?", category: "configuration", expectedTargets: ["package.json"] },

  // 11. Cross-Package Retrieval (6)
  {
    query: "EventBus published in web-portal app",
    category: "cross_package",
    expectedTargets: ["apps/web-portal/src/main.ts", "packages/core/src/event-bus.ts"],
  },
  {
    query: "Button component rendered in portal",
    category: "cross_package",
    expectedTargets: ["apps/web-portal/src/main.ts", "packages/ui/src/button.tsx"],
  },
  {
    query: "EventBus used in worker-daemon",
    category: "cross_package",
    expectedTargets: ["apps/worker-daemon/src/worker.js", "packages/core/src/event-bus.ts"],
  },
  {
    query: "NotificationBadge consuming EventBus",
    category: "cross_package",
    expectedTargets: ["packages/ui/src/notification-badge.tsx"],
  },
  {
    query: "@monorepo/core imports in worker daemon",
    category: "cross_package",
    expectedTargets: ["apps/worker-daemon/src/worker.js"],
  },
  {
    query: "theme.js exported in ui package",
    category: "cross_package",
    expectedTargets: ["packages/ui/src/theme.js"],
  },

  // 12. Natural Language Conceptual Queries (6)
  {
    query: "Where is user login credential authentication handled?",
    category: "conceptual",
    expectedTargets: ["src/auth/auth-service.ts", "src/auth/token-manager.ts"],
  },
  {
    query: "Find code that charges orders or handles payments",
    category: "conceptual",
    expectedTargets: ["src/payments/payment-gateway.ts", "src/payments/transaction.ts"],
  },
  {
    query: "Where are database connections acquired and pooled?",
    category: "conceptual",
    expectedTargets: ["src/db/connection-pool.ts"],
  },
  {
    query: "Find logic that converts errors into user-friendly messages",
    category: "conceptual",
    expectedTargets: ["src/errors/error-handler.ts"],
  },
  {
    query: "Where are session tokens generated with Bearer prefix?",
    category: "conceptual",
    expectedTargets: ["src/auth/token-manager.ts"],
  },
  {
    query: "Find helper functions that hash strings or passwords",
    category: "conceptual",
    expectedTargets: ["src/utils/crypto.ts"],
  },

  // 13. Ambiguous Queries (5)
  { query: "token", category: "ambiguous", expectedTargets: ["src/auth/token-manager.ts", "src/auth/auth-service.ts"] },
  {
    query: "user",
    category: "ambiguous",
    expectedTargets: ["src/users/user-model.ts", "src/users/user-repository.ts"],
  },
  { query: "pool", category: "ambiguous", expectedTargets: ["src/db/connection-pool.ts"] },
  {
    query: "event",
    category: "ambiguous",
    expectedTargets: ["packages/core/src/event-bus.ts", "packages/core/src/types.ts"],
  },
  { query: "config", category: "ambiguous", expectedTargets: ["src/config/app-config.ts"] },

  // 14. Queries with Misspellings (5)
  { query: "Athenticate user login", category: "misspellings", expectedTargets: ["src/auth/auth-service.ts"] },
  { query: "paymnt geteway", category: "misspellings", expectedTargets: ["src/payments/payment-gateway.ts"] },
  { query: "conection pool", category: "misspellings", expectedTargets: ["src/db/connection-pool.ts"] },
  {
    query: "tarnsaction orderId",
    category: "misspellings",
    expectedTargets: ["src/payments/transaction.ts", "src/payments/payment-gateway.ts"],
  },
  { query: "valdate token session", category: "misspellings", expectedTargets: ["src/auth/token-manager.ts"] },

  // 15. Queries with Identifiers (5)
  {
    query: "amountCents",
    category: "identifier",
    expectedTargets: ["src/payments/transaction.ts", "src/payments/payment-gateway.ts"],
  },
  {
    query: "passwordHash",
    category: "identifier",
    expectedTargets: ["src/users/user-model.ts", "src/auth/auth-service.ts"],
  },
  { query: "databaseUrl", category: "identifier", expectedTargets: ["src/config/app-config.ts"] },
  {
    query: "orderId",
    category: "identifier",
    expectedTargets: ["src/payments/transaction.ts", "src/payments/payment-gateway.ts"],
  },
  { query: "statusCode", category: "identifier", expectedTargets: ["src/errors/app-error.ts"] },

  // 16. Queries with Multiple Relevant Targets (5)
  {
    query: "authentication and token validation",
    category: "multiple_targets",
    expectedTargets: ["src/auth/auth-service.ts", "src/auth/token-manager.ts"],
  },
  {
    query: "payment transaction and gateway",
    category: "multiple_targets",
    expectedTargets: ["src/payments/payment-gateway.ts", "src/payments/transaction.ts"],
  },
  {
    query: "user model and repository",
    category: "multiple_targets",
    expectedTargets: ["src/users/user-model.ts", "src/users/user-repository.ts"],
  },
  {
    query: "error classes and formatters",
    category: "multiple_targets",
    expectedTargets: ["src/errors/app-error.ts", "src/errors/error-handler.ts"],
  },
  {
    query: "database connection and migrations",
    category: "multiple_targets",
    expectedTargets: ["src/db/connection-pool.ts", "src/db/migrations.ts"],
  },
]

export interface CategoryMetrics {
  readonly category: string
  readonly queryCount: number
  readonly recallAt1: number
  readonly recallAt5: number
  readonly recallAt10: number
  readonly mrr: number
  readonly hitRateAt1: number
  readonly hitRateAt5: number
  readonly precisionAt5: number
  readonly precisionAt10: number
  readonly targetCoverageAt5: number
  readonly targetCoverageAt10: number
}

export interface QueryEvaluationDetail {
  readonly index: number
  readonly query: string
  readonly category: string
  readonly expectedTargets: readonly string[]
  readonly relevantTargetCount: number
  readonly retrievedRelevantTargetCount: number
  readonly rankingPosition: number // 1-based, or -1 if not found in top 10
  readonly isHitAt1: boolean
  readonly isHitAt5: boolean
  readonly recallAt1: number
  readonly recallAt5: number
  readonly recallAt10: number
  readonly reciprocalRank: number
  readonly retrievedTop3: readonly { filePath?: string; symbolName?: string }[]
}

export interface BenchmarkReport {
  readonly totalQueries: number
  readonly categories: readonly CategoryMetrics[]
  readonly overall: CategoryMetrics
  readonly executionTimeMs: number
  readonly queryResults: readonly QueryEvaluationDetail[]
  readonly failedQueries: readonly QueryEvaluationDetail[]
}

export function evaluateQueryResult(
  query: LabeledQuery,
  retrievedItems: readonly { filePath?: string; symbolName?: string }[],
): {
  r1: number
  r5: number
  r10: number
  mrr: number
  hr1: number
  hr5: number
  p5: number
  p10: number
  tc5: number
  tc10: number
} {
  const expected = query.expectedTargets

  const isMatch = (item: { filePath?: string; symbolName?: string }) => {
    return expected.some((tgt) => {
      if (item.filePath && (item.filePath === tgt || item.filePath.endsWith(tgt))) return true
      if (item.symbolName && item.symbolName === tgt) return true
      return false
    })
  }

  // Top 1, 5, 10
  const top1 = retrievedItems.slice(0, 1)
  const top5 = retrievedItems.slice(0, 5)
  const top10 = retrievedItems.slice(0, 10)

  // MRR: reciprocal rank of first relevant item
  let mrr = 0
  for (let i = 0; i < retrievedItems.length; i++) {
    if (isMatch(retrievedItems[i])) {
      mrr = 1 / (i + 1)
      break
    }
  }

  // Hit Rate
  const hr1 = top1.some(isMatch) ? 1 : 0
  const hr5 = top5.some(isMatch) ? 1 : 0

  // Relevant items retrieved
  const countMatches = (items: readonly { filePath?: string; symbolName?: string }[]) => {
    return items.filter(isMatch).length
  }

  const p5 = countMatches(top5) / 5
  const p10 = countMatches(top10) / 10

  // Target Coverage: how many unique expected targets were hit
  const uniqueTargetsHit = (items: readonly { filePath?: string; symbolName?: string }[]) => {
    let hitCount = 0
    for (const tgt of expected) {
      const found = items.some(
        (it) => (it.filePath && (it.filePath === tgt || it.filePath.endsWith(tgt))) || it.symbolName === tgt,
      )
      if (found) hitCount++
    }
    return hitCount
  }

  const tc5 = expected.length > 0 ? uniqueTargetsHit(top5) / expected.length : 1
  const tc10 = expected.length > 0 ? uniqueTargetsHit(top10) / expected.length : 1
  const r1 = expected.length > 0 ? Math.min(1, uniqueTargetsHit(top1) / expected.length) : 1
  const r5 = tc5
  const r10 = tc10

  return { r1, r5, r10, mrr, hr1, hr5, p5, p10, tc5, tc10 }
}

async function runBenchmark(): Promise<void> {
  console.log("================================================================================")
  console.log("  OPENFORGE OCIE — PHASE 7.7 RETRIEVAL QUALITY BENCHMARK (120 QUERIES)")
  console.log("================================================================================\n")

  // Generate Fixture A and Fixture D
  const fixtureA = await createFixtureA()
  const fixtureD = await createFixtureD()

  const program = Effect.gen(function* () {
    const { db } = yield* ContextDatabaseService
    const indexer = new IncrementalIndexer(db)
    const engine = new RetrievalEngine(db)

    // Index Fixture A
    const topologyA = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath))
    yield* indexer.indexProject(topologyA)

    // Index Fixture D
    const topologyD = yield* Effect.promise(() => scanProjectTopology(fixtureD.rootPath))
    yield* indexer.indexProject(topologyD)

    const projectIdA = getProjectIdForRoot(fixtureA.rootPath)
    const projectIdD = getProjectIdForRoot(fixtureD.rootPath)

    const startBench = performance.now()
    const categoryData: Record<
      string,
      {
        count: number
        r1: number
        r5: number
        r10: number
        mrr: number
        hr1: number
        hr5: number
        p5: number
        p10: number
        tc5: number
        tc10: number
      }
    > = {}

    const queryResults: QueryEvaluationDetail[] = []
    const failedQueries: QueryEvaluationDetail[] = []

    // Evaluate each query
    for (let idx = 0; idx < LABELED_QUERY_DATASET.length; idx++) {
      const q = LABELED_QUERY_DATASET[idx]
      // Pick project: Fixture D if cross_package or mentions monorepo or packages/apps paths, else Fixture A
      const targetProject =
        q.category === "cross_package" ||
        q.query.toLowerCase().includes("monorepo") ||
        q.expectedTargets.some((t) => t.startsWith("packages/") || t.startsWith("apps/"))
          ? projectIdD
          : projectIdA

      const searchRes = yield* engine.search({
        projectId: targetProject,
        query: q.query,
        limit: 10,
      })

      const retrievedItems = searchRes.results.map((r) => ({
        filePath: r.candidate.filePath,
        symbolName: r.candidate.symbolName,
      }))

      const evalResult = evaluateQueryResult(q, retrievedItems)

      // Find first rank of relevant item
      let rankingPosition = -1
      for (let r = 0; r < retrievedItems.length; r++) {
        const item = retrievedItems[r]
        const isM = q.expectedTargets.some((tgt) => {
          if (item.filePath && (item.filePath === tgt || item.filePath.endsWith(tgt))) return true
          if (item.symbolName && item.symbolName === tgt) return true
          return false
        })
        if (isM) {
          rankingPosition = r + 1
          break
        }
      }

      // Count unique targets retrieved in top 10
      let retrievedRelevantTargetCount = 0
      for (const tgt of q.expectedTargets) {
        if (
          retrievedItems.some(
            (it) => (it.filePath && (it.filePath === tgt || it.filePath.endsWith(tgt))) || it.symbolName === tgt,
          )
        ) {
          retrievedRelevantTargetCount++
        }
      }

      const queryDetail: QueryEvaluationDetail = {
        index: idx,
        query: q.query,
        category: q.category,
        expectedTargets: q.expectedTargets,
        relevantTargetCount: q.expectedTargets.length,
        retrievedRelevantTargetCount,
        rankingPosition,
        isHitAt1: evalResult.hr1 === 1,
        isHitAt5: evalResult.hr5 === 1,
        recallAt1: Math.round(evalResult.r1 * 1000) / 10,
        recallAt5: Math.round(evalResult.r5 * 1000) / 10,
        recallAt10: Math.round(evalResult.r10 * 1000) / 10,
        reciprocalRank: evalResult.mrr,
        retrievedTop3: retrievedItems.slice(0, 3),
      }
      queryResults.push(queryDetail)

      if (rankingPosition === -1 || rankingPosition > 5) {
        failedQueries.push(queryDetail)
      }

      if (!categoryData[q.category]) {
        categoryData[q.category] = {
          count: 0,
          r1: 0,
          r5: 0,
          r10: 0,
          mrr: 0,
          hr1: 0,
          hr5: 0,
          p5: 0,
          p10: 0,
          tc5: 0,
          tc10: 0,
        }
      }
      const c = categoryData[q.category]
      c.count++
      c.r1 += evalResult.r1
      c.r5 += evalResult.r5
      c.r10 += evalResult.r10
      c.mrr += evalResult.mrr
      c.hr1 += evalResult.hr1
      c.hr5 += evalResult.hr5
      c.p5 += evalResult.p5
      c.p10 += evalResult.p10
      c.tc5 += evalResult.tc5
      c.tc10 += evalResult.tc10
    }

    const durationMs = Math.round(performance.now() - startBench)

    // Format results
    const categories: CategoryMetrics[] = Object.entries(categoryData).map(([cat, data]) => ({
      category: cat,
      queryCount: data.count,
      recallAt1: Math.round((data.r1 / data.count) * 1000) / 10,
      recallAt5: Math.round((data.r5 / data.count) * 1000) / 10,
      recallAt10: Math.round((data.r10 / data.count) * 1000) / 10,
      mrr: Math.round((data.mrr / data.count) * 1000) / 1000,
      hitRateAt1: Math.round((data.hr1 / data.count) * 1000) / 10,
      hitRateAt5: Math.round((data.hr5 / data.count) * 1000) / 10,
      precisionAt5: Math.round((data.p5 / data.count) * 1000) / 10,
      precisionAt10: Math.round((data.p10 / data.count) * 1000) / 10,
      targetCoverageAt5: Math.round((data.tc5 / data.count) * 1000) / 10,
      targetCoverageAt10: Math.round((data.tc10 / data.count) * 1000) / 10,
    }))

    // Compute overall
    const totalQ = LABELED_QUERY_DATASET.length
    let totalR1 = 0,
      totalR5 = 0,
      totalR10 = 0,
      totalMRR = 0,
      totalHR1 = 0,
      totalHR5 = 0
    let totalP5 = 0,
      totalP10 = 0,
      totalTC5 = 0,
      totalTC10 = 0

    for (const c of Object.values(categoryData)) {
      totalR1 += c.r1
      totalR5 += c.r5
      totalR10 += c.r10
      totalMRR += c.mrr
      totalHR1 += c.hr1
      totalHR5 += c.hr5
      totalP5 += c.p5
      totalP10 += c.p10
      totalTC5 += c.tc5
      totalTC10 += c.tc10
    }

    const overall: CategoryMetrics = {
      category: "OVERALL",
      queryCount: totalQ,
      recallAt1: Math.round((totalR1 / totalQ) * 1000) / 10,
      recallAt5: Math.round((totalR5 / totalQ) * 1000) / 10,
      recallAt10: Math.round((totalR10 / totalQ) * 1000) / 10,
      mrr: Math.round((totalMRR / totalQ) * 1000) / 1000,
      hitRateAt1: Math.round((totalHR1 / totalQ) * 1000) / 10,
      hitRateAt5: Math.round((totalHR5 / totalQ) * 1000) / 10,
      precisionAt5: Math.round((totalP5 / totalQ) * 1000) / 10,
      precisionAt10: Math.round((totalP10 / totalQ) * 1000) / 10,
      targetCoverageAt5: Math.round((totalTC5 / totalQ) * 1000) / 10,
      targetCoverageAt10: Math.round((totalTC10 / totalQ) * 1000) / 10,
    }

    // Print Table
    console.log(
      "| Category | Queries | Recall@1 | Recall@5 | Recall@10 | MRR | HitRate@1 | HitRate@5 | Precision@5 | TargetCoverage@5 |",
    )
    console.log("| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |")
    for (const c of categories) {
      console.log(
        `| ${c.category.padEnd(20)} | ${String(c.queryCount).padStart(3)} | ${c.recallAt1}% | ${c.recallAt5}% | ${c.recallAt10}% | ${c.mrr.toFixed(3)} | ${c.hitRateAt1}% | ${c.hitRateAt5}% | ${c.precisionAt5}% | ${c.targetCoverageAt5}% |`,
      )
    }
    console.log(
      "| " +
        "-".repeat(20) +
        " | " +
        "-".repeat(7) +
        " | " +
        "-".repeat(8) +
        " | " +
        "-".repeat(8) +
        " | " +
        "-".repeat(9) +
        " | " +
        "-".repeat(5) +
        " | " +
        "-".repeat(9) +
        " | " +
        "-".repeat(9) +
        " | " +
        "-".repeat(11) +
        " | " +
        "-".repeat(16) +
        " |",
    )
    console.log(
      `| ${overall.category.padEnd(20)} | ${String(overall.queryCount).padStart(3)} | ${overall.recallAt1}% | ${overall.recallAt5}% | ${overall.recallAt10}% | ${overall.mrr.toFixed(3)} | ${overall.hitRateAt1}% | ${overall.hitRateAt5}% | ${overall.precisionAt5}% | ${overall.targetCoverageAt5}% |`,
    )
    console.log(`\nCompleted evaluation of ${totalQ} queries in ${durationMs} ms.`)

    const report: BenchmarkReport = {
      totalQueries: totalQ,
      categories,
      overall,
      executionTimeMs: durationMs,
      queryResults,
      failedQueries,
    }

    const outPath = path.join(process.cwd(), "retrieval-evaluation-results.json")
    yield* Effect.promise(() => fs.writeFile(outPath, JSON.stringify(report, null, 2), "utf8"))
    console.log(`Report successfully saved to: ${outPath}`)
  }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

  try {
    await Effect.runPromise(program)
  } finally {
    await fixtureA.cleanup()
    await fixtureD.cleanup()
  }
}

if (import.meta.main) {
  runBenchmark().catch(console.error)
}
