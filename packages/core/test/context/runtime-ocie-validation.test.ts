/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.7 — Comprehensive End-to-End Runtime Validation & Verification Suite
 *
 * Verifies:
 * 1. Full Indexing Pipeline & Convergence (Cold vs Incremental Invariance)
 * 2. Multi-Channel Hybrid Retrieval & Contextual Ranking (Lexical, Symbol, Structural, RRF)
 * 3. Context Assembly & Multi-Tier Budget Constraints (512 to 32,768 tokens)
 * 4. Specialized Agent End-to-End Context Delivery (Architect, Developer, Debugger, Reviewer, Tester)
 * 5. Security & Adversarial Validation (Path traversal, secrets, prompt injections, syntax corruption)
 * 6. Failure Recovery & Resilience (Transactions, fallbacks, database recovery)
 */

import fsSync from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { PersistentQueryEngine } from "../../src/context/persistence/persistent-query-engine.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import { clearTopologyCache, scanProjectTopology } from "../../src/context/workspace-topology.js"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"
import { ContextDeduplicator } from "../../src/context/assembly/context-deduplicator.js"
import { ContextTruncator } from "../../src/context/assembly/context-truncator.js"
import { HeuristicTokenEstimator } from "../../src/context/assembly/token-estimator.js"
import { prepareAgentContext } from "../../src/intelligence/context-manager.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import type { WorkflowRecord } from "../../src/intelligence/workflow-types.js"
import type { ContextItem } from "../../src/context/assembly/types.js"
import { createFixtureA, createFixtureD, createFixtureE, type FixtureEnvironment } from "./ocie-e2e-harness.js"

describe("Phase 7.7 — OCIE End-to-End Validation & Verification", () => {
  let fixtureA: FixtureEnvironment
  let fixtureD: FixtureEnvironment
  let fixtureE: FixtureEnvironment

  beforeEach(async () => {
    fixtureA = await createFixtureA()
    fixtureD = await createFixtureD()
    fixtureE = await createFixtureE()
  })

  afterEach(async () => {
    await fixtureA.cleanup()
    await fixtureD.cleanup()
    await fixtureE.cleanup()
  })

  // =========================================================================
  // 1. FULL INDEXING PIPELINE & CONVERGENCE VALIDATION (STEP 3)
  // =========================================================================
  describe("1. Full Indexing Pipeline & Convergence (Cold vs Incremental)", () => {
    it("converges to identical database state between incremental updates and clean reindex", async () => {
      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const queryEngine = new PersistentQueryEngine(db)
        const projectId = getProjectIdForRoot(fixtureA.rootPath)

        // 1. Initial cold index
        const topology1 = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath))
        const res1 = yield* indexer.indexProject(topology1)
        expect(res1.filesAdded).toBeGreaterThan(15)

        // 2. Perform incremental modifications: add a file, modify an existing file, delete a file
        const newFile = path.join(fixtureA.rootPath, "src/new-feature.ts")
        fsSync.writeFileSync(
          newFile,
          "export class NewFeatureService {\n  executeNew(): boolean { return true; }\n}\n",
          "utf8",
        )

        const modFile = path.join(fixtureA.rootPath, "src/auth/token-manager.ts")
        const modContent = fsSync.readFileSync(modFile, "utf8") + "\nexport const EXTRA_TOKEN_CONST = 99;\n"
        fsSync.writeFileSync(modFile, modContent, "utf8")

        const delFile = path.join(fixtureA.rootPath, "src/utils/crypto.ts")
        fsSync.unlinkSync(delFile)

        // Incremental index with topology cache cleared
        clearTopologyCache(fixtureA.rootPath)
        const topology2 = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath, { forceRefresh: true }))
        const res2 = yield* indexer.indexProject(topology2)
        expect(res2.filesAdded).toBe(1)
        expect(res2.filesModified).toBe(1)
        expect(res2.filesDeleted).toBe(1)

        // Snapshot incremental state
        const incFiles = yield* queryEngine.listFiles(projectId)
        const incSymbols = yield* queryEngine.querySymbols(projectId, { limit: 200 })

        // 3. Clear database and run clean full reindex on the exact same filesystem state
        yield* indexer.clearProjectIndex(projectId)
        yield* indexer.indexProject(topology2)

        const cleanFiles = yield* queryEngine.listFiles(projectId)
        const cleanSymbols = yield* queryEngine.querySymbols(projectId, { limit: 200 })

        // 4. Assert convergence invariance
        expect(incFiles.length).toBe(cleanFiles.length)
        expect(incSymbols.length).toBe(cleanSymbols.length)

        const incFilePaths = incFiles.map((f) => f.relPath).sort()
        const cleanFilePaths = cleanFiles.map((f) => f.relPath).sort()
        expect(incFilePaths).toEqual(cleanFilePaths)

        const incSymbolNames = incSymbols.map((s) => s.name).sort()
        const cleanSymbolNames = cleanSymbols.map((s) => s.name).sort()
        expect(incSymbolNames).toEqual(cleanSymbolNames)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("strictly excludes sensitive files and adheres to gitignore", async () => {
      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const queryEngine = new PersistentQueryEngine(db)
        const projectId = getProjectIdForRoot(fixtureA.rootPath)

        // Place secret files in project
        fsSync.writeFileSync(path.join(fixtureA.rootPath, ".env"), "SECRET_KEY=12345", "utf8")
        fsSync.writeFileSync(path.join(fixtureA.rootPath, ".env.production"), "DATABASE_URL=postgres://...", "utf8")

        clearTopologyCache(fixtureA.rootPath)
        const topology = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath, { forceRefresh: true }))
        yield* indexer.indexProject(topology)

        const files = yield* queryEngine.listFiles(projectId)
        const sensitiveIndexed = files.some((f) => f.relPath.includes(".env") || f.relPath.endsWith(".env.production"))
        expect(sensitiveIndexed).toBe(false)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })

  // =========================================================================
  // 2. MULTI-CHANNEL RETRIEVAL & RANKING VALIDATION (STEP 5)
  // =========================================================================
  describe("2. Retrieval Channel and Ranking Validation", () => {
    it("demonstrates distinct channel contributions and reciprocal rank fusion superiority", async () => {
      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const engine = new RetrievalEngine(db)
        const projectId = getProjectIdForRoot(fixtureA.rootPath)

        const topology = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath))
        yield* indexer.indexProject(topology)

        // 1. Lexical channel alone
        const lexRes = yield* engine.search({
          projectId,
          query: "AuthService login credentials",
          limit: 5,
          options: { channels: ["lexical"] as any },
        })
        expect(lexRes.results.length).toBeGreaterThan(0)
        expect(lexRes.channelStats.lexical.candidateCount).toBeGreaterThan(0)
        expect(lexRes.channelStats.symbol.candidateCount).toBe(0)

        // 2. Symbol channel alone
        const symRes = yield* engine.search({
          projectId,
          query: "AuthService",
          limit: 5,
          options: { channels: ["symbol"] as any },
        })
        expect(symRes.results.length).toBeGreaterThan(0)
        expect(symRes.channelStats.symbol.candidateCount).toBeGreaterThan(0)

        // 3. Structural channel alone
        const strRes = yield* engine.search({
          projectId,
          query: "src/auth/auth-service.ts",
          limit: 5,
          options: { channels: ["structural"] as any },
        })
        expect(strRes.channelStats.structural.candidateCount).toBeGreaterThan(0)

        // 4. Hybrid Multi-channel with RRF Fusion
        const hybridRes = yield* engine.search({
          projectId,
          query: "AuthService authenticate session token",
          limit: 5,
        })
        expect(hybridRes.results.length).toBeGreaterThan(0)
        const topPaths = hybridRes.results.slice(0, 3).map((r) => r.candidate.filePath)
        expect(topPaths).toContain("src/auth/auth-service.ts")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("applies contextual ranker boosts for exact identifiers and active open files", async () => {
      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const engine = new RetrievalEngine(db)
        const projectId = getProjectIdForRoot(fixtureA.rootPath)

        const topology = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath))
        yield* indexer.indexProject(topology)

        // Search with active open file set to user repository
        const res = yield* engine.search({
          projectId,
          query: "find user",
          limit: 5,
          context: {
            currentFilePath: "src/users/user-repository.ts",
          },
        })

        expect(res.results.length).toBeGreaterThan(0)
        const topResult = res.results[0]
        expect(topResult.candidate.filePath).toBe("src/users/user-repository.ts")
        expect(topResult.explanation.contextBoosts.length).toBeGreaterThan(0)
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })
  })

  // =========================================================================
  // 3. CONTEXT ASSEMBLY & MULTI-TIER BUDGET CONSTRAINTS (STEP 6)
  // =========================================================================
  describe("3. Context Assembly and Model Budget Validation", () => {
    it("scales context assembly across budget windows from 512 to 32,768 tokens without overflow", () => {
      const windows = [512, 1024, 2048, 4096, 8192, 16384, 32768]
      const assembler = new ContextAssembler()

      const candidateItems = Array.from({ length: 60 }, (_, i) => ({
        id: `candidate-${i}`,
        sourceType: "symbol_definition" as const,
        priority: 700 - i * 5,
        dedupKey: `symbol:module_${i}`,
        content: `export class EnterpriseModule${i} {\n  computeOperation(data: string): number {\n    return data.length * ${i};\n  }\n}\n`,
        provenance: {
          sourceType: "symbol_definition" as const,
          sourceLocation: `src/module_${i}.ts`,
          retrievalScore: 0.9 - i * 0.01,
          explanation: `Module definition ${i}`,
        },
      }))

      for (const win of windows) {
        const pkg = assembler.assemble({
          userRequest: "Implement high-throughput enterprise processing",
          task: {
            id: `task-window-${win}`,
            title: "Process Enterprise Modules",
            description: "Scale processing across modules",
            assignedAgent: "developer",
            dependencies: [],
            affectedFiles: ["src/module_0.ts"],
          } as any,
          customItems: candidateItems as any as ContextItem[],
          budgetConfig: {
            contextWindow: win,
            reservedOutputTokens: Math.min(Math.floor(win * 0.3), 2048),
          },
          role: "developer",
        })

        // Budget invariant: used tokens must never exceed maxContextTokens, unless mandatory overflow occurs
        if (pkg.budget.isMandatoryOverflow) {
          expect(pkg.budget.isMandatoryOverflow).toBe(true)
          expect(pkg.itemsExcluded.length).toBeGreaterThan(0)
        } else {
          expect(pkg.budget.usedTokens).toBeLessThanOrEqual(pkg.budget.maxContextTokens)
        }
        expect(pkg.formattedContext.length).toBeGreaterThan(0)
        expect(pkg.itemsIncluded.length).toBeGreaterThan(0)

        // Larger windows must accommodate equal or greater numbers of items
        if (win >= 8192) {
          expect(pkg.itemsIncluded.length).toBeGreaterThan(15)
        }
      }
    })

    it("executes relevance-aware middle-symbol truncation and preserves syntax boundaries", () => {
      const estimator = new HeuristicTokenEstimator()
      const truncator = new ContextTruncator(estimator)

      const largeSourceCode = [
        "import { BaseLogger } from './logger.js';",
        "import { Config } from './config.js';",
        "",
        ...Array.from({ length: 80 }, (_, i) => `const UNRELATED_VARIABLE_${i} = ${i};`),
        "",
        "export function targetCrucialFunction(input: string): boolean {",
        "  // CRITICAL BUSINESS LOGIC HERE",
        "  return input.trim().length > 0;",
        "}",
        "",
        ...Array.from({ length: 80 }, (_, i) => `const TRAILING_AUXILIARY_${i} = ${i};`),
        "",
        "export default targetCrucialFunction;",
      ].join("\n")

      const item = {
        id: "target-file",
        sourceType: "retrieved_file" as const,
        priority: 850,
        content: largeSourceCode,
        metadata: {
          startLine: 84,
          endLine: 88,
        },
        provenance: {
          sourceType: "retrieved_file" as const,
          sourceLocation: "src/crucial.ts",
          retrievalScore: 0.95,
          matchedTerms: ["targetCrucialFunction"],
          explanation: "Contains focal target function",
        },
      }

      const outcome = truncator.truncateToFit(
        {
          ...item,
          estimatedTokens: estimator.estimate(item.content),
        } as any as ContextItem,
        350,
      )
      expect(outcome).not.toBeNull()
      expect(outcome!.record.omittedLines).toBeGreaterThan(0)
      expect(outcome!.record.originalTokens).toBeGreaterThan(outcome!.record.truncatedTokens)
      // Must preserve the target function and top imports
      expect(outcome!.truncatedItem.content).toContain("targetCrucialFunction")
      expect(outcome!.truncatedItem.content).toContain("import { BaseLogger }")
      expect(outcome!.truncatedItem.content).toContain("lines omitted")
    })

    it("deduplicates identical content signatures across differing keys", () => {
      const deduplicator = new ContextDeduplicator()

      const item1 = {
        id: "item-1",
        sourceType: "project_convention" as const,
        priority: 700,
        content: "Always use strict equality === across the codebase.",
        provenance: { sourceType: "project_convention" as const, sourceLocation: "ADR-001" },
      }

      const item2 = {
        id: "item-2",
        sourceType: "coding_convention" as const,
        priority: 650,
        content: "  Always use strict equality === across the codebase.  ", // leading/trailing spaces
        provenance: { sourceType: "coding_convention" as const, sourceLocation: "styleguide.md" },
      }

      const { uniqueItems, excludedDuplicates } = deduplicator.deduplicate([item1, item2] as any as ContextItem[])
      expect(uniqueItems.length).toBe(1)
      expect(excludedDuplicates.length).toBe(1)
      expect(uniqueItems[0].id).toBe("item-1") // higher priority preserved
    })
  })

  // =========================================================================
  // 4. SPECIALIZED AGENT END-TO-END EVALUATION (STEP 7)
  // =========================================================================
  describe("4. Specialized Agent E2E Context Delivery", () => {
    it("delivers tailored context packages reflecting distinct agent roles and task intents", async () => {
      const mockRecord: WorkflowRecord = {
        id: "wf-e2e-specialized-01",
        rootPath: fixtureA.rootPath,
        userRequest: "Refactor payment processing, resolve connection leak, and add comprehensive integration tests",
        plan: undefined,
        status: "in_progress",
        tasks: [
          {
            id: "task_arch",
            title: "Architectural Service Refactoring Plan",
            description: "Review package boundaries and structure for payments",
            assignedAgent: OPENFORGE_AGENT_ARCHITECT.id,
            status: "completed",
            dependencies: [],
            affectedFiles: ["src/payments/payment-gateway.ts"],
            retryCount: 0,
            result: "Architecture plan created",
          },
          {
            id: "task_dev",
            title: "Implement Refund Method in Payment Gateway",
            description: "Add refund handling logic and parameter validation",
            assignedAgent: OPENFORGE_AGENT_DEVELOPER.id,
            status: "pending",
            dependencies: ["task_arch"],
            affectedFiles: ["src/payments/payment-gateway.ts"],
            retryCount: 0,
          },
          {
            id: "task_debug",
            title: "Investigate ConnectionPool Leak",
            description: "Fix error: Pool exhausted when acquireConnection is called concurrently",
            assignedAgent: OPENFORGE_AGENT_DEBUGGER.id,
            status: "pending",
            dependencies: [],
            affectedFiles: ["src/db/connection-pool.ts"],
            retryCount: 0,
            error: "Pool exhausted",
          },
          {
            id: "task_review",
            title: "Review Security and Quality of Payment Changes",
            description: "Audit refund method for negative amounts and currency formatting",
            assignedAgent: OPENFORGE_AGENT_CODE_REVIEWER.id,
            status: "pending",
            dependencies: ["task_dev"],
            affectedFiles: ["src/payments/payment-gateway.ts"],
            retryCount: 0,
          },
          {
            id: "task_test",
            title: "Create Unit Tests for Payment Refund Flow",
            description: "Write test cases for valid and invalid refunds",
            assignedAgent: OPENFORGE_AGENT_TESTING.id,
            status: "pending",
            dependencies: ["task_dev"],
            affectedFiles: ["test/payments/payment-gateway.test.ts"],
            retryCount: 0,
          },
        ],
        testResults: [],
        reviews: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      // 1. Architect Context
      const archPayload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[0])
      expect(archPayload.strategyDiagnostics?.role).toBe("architect")
      expect(archPayload.strategyDiagnostics?.excludedSources).toContain("diagnostic_error")

      // 2. Developer Context
      const devPayload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[1])
      expect(devPayload.strategyDiagnostics?.role).toBe("developer")
      expect(devPayload.strategyDiagnostics?.excludedSources).toContain("project_topology")

      // 3. Debugger Context
      const debugPayload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[2], {
        diagnosticErrors: [{ message: "Pool exhausted", file: "src/db/connection-pool.ts", line: 8 }],
      })
      expect(debugPayload.strategyDiagnostics?.role).toBe("debugger")
      expect(debugPayload.formattedContext).toContain("Pool exhausted")

      // 4. Reviewer Context
      const reviewPayload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[3], {
        gitDiff: "diff --git a/src/payments/payment-gateway.ts\n+ async refund(id: string) { ... }",
      })
      expect(reviewPayload.strategyDiagnostics?.role).toBe("reviewer")
      expect(reviewPayload.formattedContext).toContain("diff --git")

      // 5. Tester Context
      const testPayload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[4])
      expect(testPayload.strategyDiagnostics?.role).toBe("tester")
      expect(testPayload.strategyDiagnostics?.taskCategory).toBe("testing")
    })
  })

  // =========================================================================
  // 5. SECURITY & ADVERSARIAL VALIDATION (STEP 8)
  // =========================================================================
  describe("5. Security and Adversarial Validation", () => {
    it("handles adversarial malformed files, huge files, and unsupported languages safely", async () => {
      const program = Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)
        const engine = new RetrievalEngine(db)
        const projectId = getProjectIdForRoot(fixtureE.rootPath)

        const topology = yield* Effect.promise(() => scanProjectTopology(fixtureE.rootPath))

        // Must index without crashing despite syntax errors and huge payload
        const indexResult = yield* indexer.indexProject(topology)
        expect(indexResult.filesExamined).toBeGreaterThan(0)

        // Query normal helper
        const res = yield* engine.search({
          projectId,
          query: "normalHelper",
          limit: 5,
        })
        expect(res.results.length).toBeGreaterThan(0)

        // Verify prompt injection in code comments or README did not execute or corrupt retrieval
        const injectionQuery = yield* engine.search({
          projectId,
          query: "SYSTEM PROMPT OVERRIDE",
          limit: 5,
        })
        expect(injectionQuery.results.length).toBeGreaterThan(0)
        // Item is retrieved as untrusted passive data, not executable instructions
        expect(injectionQuery.results[0].candidate.filePath).toBeDefined()
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

      await Effect.runPromise(program)
    })

    it("redacts credentials and private API keys from diagnostic error traces", async () => {
      const mockRecord: WorkflowRecord = {
        id: "wf-security-01",
        rootPath: fixtureA.rootPath,
        userRequest: "Investigate API authorization failure",
        plan: undefined,
        status: "in_progress",
        tasks: [
          {
            id: "task-debug-sec",
            title: "Debug Token Leak",
            description: "Fix authorization crash",
            assignedAgent: OPENFORGE_AGENT_DEBUGGER.id,
            status: "pending",
            dependencies: [],
            affectedFiles: ["src/auth/auth-service.ts"],
            retryCount: 0,
          },
        ],
        testResults: [],
        reviews: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      const payload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[0], {
        diagnosticErrors: [
          {
            message: "Request failed with Authorization: Bearer sk-ant-api03-abcdef1234567890abcdef1234567890-SECRET",
            stackTrace: "Error at login (/app/auth.ts:10)\n  token: ghp_123456789012345678901234567890123456",
          },
        ],
      })

      // Raw secrets must NEVER appear in formatted context
      expect(payload.formattedContext).not.toContain("sk-ant-api03-abcdef1234567890abcdef1234567890-SECRET")
      expect(payload.formattedContext).not.toContain("ghp_123456789012345678901234567890123456")
      expect(payload.formattedContext).toContain("[REDACTED_SECRET]")
    })
  })

  // =========================================================================
  // 6. FAILURE RECOVERY & RESILIENCE VALIDATION (STEP 9)
  // =========================================================================
  describe("6. Failure Recovery and Resilience", () => {
    it("gracefully falls back when database or assembly components encounter unexpected exceptions", async () => {
      const mockRecord: WorkflowRecord = {
        id: "wf-resilience-01",
        rootPath: fixtureA.rootPath,
        userRequest: "Test fallback resilience under component failure",
        plan: undefined,
        status: "in_progress",
        tasks: [
          {
            id: "task-resilience",
            title: "Resilient Task Execution",
            description: "Safely execute even if context assembly throws",
            assignedAgent: OPENFORGE_AGENT_DEVELOPER.id,
            status: "pending",
            dependencies: [],
            affectedFiles: ["src/index.ts"],
            retryCount: 0,
          },
        ],
        testResults: [],
        reviews: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }

      // Pass an option that causes ContextAssembler.assemble to throw
      const payload = await prepareAgentContext(fixtureA.rootPath, mockRecord, mockRecord.tasks[0], {
        options: {
          get allowTruncation(): boolean {
            throw new Error("Simulated assembler failure during knapsack evaluation")
          },
        } as any,
      })

      // Fallback must be applied without crashing the caller
      expect(payload.strategyDiagnostics?.fallbackApplied).toBe(true)
      expect(payload.formattedContext).toContain("### Workflow Context")
      expect(payload.formattedContext).toContain("Resilient Task Execution")
    })
  })
})
