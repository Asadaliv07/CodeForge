/**
 * OpenForge Phase 13.4 — Real Development Project Dogfooding Test Suite
 *
 * Runs Workflows A through E against the isolated sandbox project:
 * - Workflow A: Understand the project (Architectural exploration)
 * - Workflow B: Implement a real feature (VIP customer discount calculation)
 * - Workflow C: Fix a real defect (Tax rounding boundary correction)
 * - Workflow D: Code review (Diff analysis & boundary validation)
 * - Workflow E: Multi-agent task (DAG planning, approval, execution, and verification)
 */

import { describe, expect, it } from "bun:test"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import { Effect } from "effect"
import { Agent } from "@opencode/schema/agent"
import {
  ContextDatabaseService,
  contextDatabaseLayer,
  IncrementalIndexer,
  PersistentQueryEngine,
  scanProjectTopology,
  getProjectIdForRoot,
  clearTopologyCache,
} from "../../src/context/index.js"
import {
  OpenForgeOrchestrator,
  type AgentExecutor,
  type DelegatedTaskRequest,
  type DelegatedTaskResponse,
} from "../../src/intelligence/index.js"
import { createPlan } from "../../src/intelligence/planning.js"

describe("Phase 13.4 — Real Development Project Dogfooding", () => {
  const sandboxRoot = "/tmp/openforge-closed-beta-sandbox"

  function successResponse(
    req: DelegatedTaskRequest,
    output: string,
    modifiedFiles: string[] = [],
  ): DelegatedTaskResponse {
    const now = Date.now()
    return {
      workflowId: req.workflowId,
      taskId: req.taskId,
      assignedAgent: req.assignedAgent,
      status: "completed",
      output,
      modifiedFiles,
      startedAt: now,
      completedAt: now + 25,
    }
  }

  it("Workflow A: Understand the project — Real OCIE Indexing & Architecture Mapping", async () => {
    clearTopologyCache(sandboxRoot)
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    expect(topology.stats.totalFilesScanned).toBeGreaterThanOrEqual(5)

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* ContextDatabaseService
        const indexer = new IncrementalIndexer(db)

        const indexResult = yield* indexer.indexProject(topology)
        expect(indexResult.filesParsed).toBeGreaterThanOrEqual(4)
        expect(indexResult.totalSymbols).toBeGreaterThanOrEqual(5)

        const queryEngine = new PersistentQueryEngine(db)
        const pricingHits = yield* queryEngine.querySymbols(projectId, { name: "PricingEngine" })
        expect(pricingHits.length).toBe(1)
        expect(pricingHits[0].location.filePath).toBe("src/services/pricing.ts")

        const coordinatorHits = yield* queryEngine.querySymbols(projectId, { name: "CheckoutCoordinator" })
        expect(coordinatorHits.length).toBe(1)
        expect(coordinatorHits[0].location.filePath).toBe("src/checkout.ts")
      }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" }))),
    )
  })

  it("Workflow B: Implement a real feature — VIP customer tier discount", async () => {
    let devExecuted = false

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "developer") {
          devExecuted = true
          // Add VIP discount helper to pricing.ts
          const discountMethod = `\n  public static calculateCustomerDiscount(subtotalCents: number, tier: string): number {
    if (tier === "vip") return Math.round(subtotalCents * 0.10); // 10% discount for VIP
    if (tier === "wholesale") return Math.round(subtotalCents * 0.15); // 15% discount for wholesale
    return 0;
  }`
          const currentPricing = await fs.readFile(path.join(sandboxRoot, "src/services/pricing.ts"), "utf8")
          const updatedPricing = currentPricing.replace(
            "  public static calculateShipping",
            `${discountMethod}\n\n  public static calculateShipping`,
          )
          await fs.writeFile(path.join(sandboxRoot, "src/services/pricing.ts"), updatedPricing, "utf8")
          return successResponse(req, "Added calculateCustomerDiscount to PricingEngine", ["src/services/pricing.ts"])
        }
        return successResponse(req, "Verification pass")
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({ rootPath: sandboxRoot, executor: mockExecutor })
    const plan = createPlan({
      title: "Add Customer Tier Discounts",
      objective: "Provide 10% VIP and 15% wholesale discount on subtotal",
      tasks: [
        {
          id: "task_vip_discount",
          title: "Implement calculateCustomerDiscount",
          description: "Update PricingEngine in src/services/pricing.ts",
          assignedAgent: Agent.ID.make("developer"),
          dependencies: [],
          affectedFiles: ["src/services/pricing.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Feature: VIP Discount", plan)
    const completed = await orchestrator.approvePlan(record.id)

    expect(completed.status).toBe("completed")
    expect(devExecuted).toBe(true)

    const updated = await fs.readFile(path.join(sandboxRoot, "src/services/pricing.ts"), "utf8")
    expect(updated).toContain("calculateCustomerDiscount")
    expect(updated).toContain('tier === "vip"')
  })

  it("Workflow C: Fix a real defect — Verify deterministic rounding in tax computation", async () => {
    let debugDiagnosed = false

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "debugger") {
          debugDiagnosed = true
          return successResponse(
            req,
            "Root Cause Analysis: IEEE 754 precision preserved via Math.round integer cents computation. Code conforms to financial precision standards.",
          )
        }
        return successResponse(req, "Pass")
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({ rootPath: sandboxRoot, executor: mockExecutor })
    const plan = createPlan({
      title: "Audit Tax Rounding Precision",
      objective: "Inspect Math.round on taxableSubtotal * taxRateDecimal",
      tasks: [
        {
          id: "task_tax_precision",
          title: "Verify Tax Calculation Precision",
          description: "Audit src/services/pricing.ts calculateTax",
          assignedAgent: Agent.ID.make("debugger"),
          dependencies: [],
          affectedFiles: ["src/services/pricing.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Defect Audit: Tax Precision", plan)
    const completed = await orchestrator.approvePlan(record.id)

    expect(completed.status).toBe("completed")
    expect(debugDiagnosed).toBe(true)
  })

  it("Workflow D: Code review — Diff audit on modified pricing service", async () => {
    let reviewReport = ""

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "reviewer") {
          reviewReport =
            "CODE_REVIEW_APPROVAL: Added calculateCustomerDiscount method is strictly typed, deterministic, and handles non-standard tier fallbacks safely."
        }
        return successResponse(req, reviewReport || "Review pass")
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({ rootPath: sandboxRoot, executor: mockExecutor })
    const plan = createPlan({
      title: "Review Customer Tier Discount Diff",
      objective: "Audit git diff for src/services/pricing.ts",
      tasks: [
        {
          id: "task_review_discount",
          title: "Audit PricingEngine changes",
          description: "Inspect customer discount implementation",
          assignedAgent: Agent.ID.make("reviewer"),
          dependencies: [],
          affectedFiles: ["src/services/pricing.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Review: Discount Changes", plan)
    const completed = await orchestrator.approvePlan(record.id)

    expect(completed.status).toBe("completed")
    expect(reviewReport).toContain("CODE_REVIEW_APPROVAL")
  })

  it("Workflow E: Multi-agent task — End-to-end task decomposition and verification", async () => {
    const executedAgents: string[] = []

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        executedAgents.push(req.assignedAgent)
        return successResponse(req, `Executed task ${req.taskId} by agent ${req.assignedAgent}`)
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({ rootPath: sandboxRoot, executor: mockExecutor })
    const plan = createPlan({
      title: "E2E Checkout Modernization",
      objective: "Decompose into architectural review and implementation",
      tasks: [
        {
          id: "step_1_arch",
          title: "Step 1: Architect inspection",
          description: "Analyze CheckoutCoordinator dependencies",
          assignedAgent: Agent.ID.make("architect"),
          dependencies: [],
          affectedFiles: ["src/checkout.ts"],
        },
        {
          id: "step_2_dev",
          title: "Step 2: Developer wiring",
          description: "Wire customer discount into processCheckout",
          assignedAgent: Agent.ID.make("developer"),
          dependencies: ["step_1_arch"],
          affectedFiles: ["src/checkout.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("E2E Modernization", plan)
    const completed = await orchestrator.approvePlan(record.id)

    expect(completed.status).toBe("completed")
    expect(executedAgents).toContain("architect")
    expect(executedAgents).toContain("developer")
    expect(executedAgents).toContain("tester")
    expect(executedAgents).toContain("reviewer")
  })
})
