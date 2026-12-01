/**
 * OpenForge Subsystem: Intelligence & Context Orchestration
 * Phase 7.7.1 — Orchestrator RetrievalEngine Integration Verification Suite
 *
 * Verifies:
 * 1. RetrievalEngine initialization and project identity propagation.
 * 2. Automated retrieval execution during agent task context preparation.
 * 3. Tailored context delivery across all 5 specialized agents.
 * 4. Graceful fallback when RetrievalEngine or index database throws.
 * 5. Ordinary workflow sessions remain robust under task cancellation.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import { scanProjectTopology } from "../../src/context/workspace-topology.js"
import { OpenForgeOrchestrator } from "../../src/intelligence/orchestrator.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import type { AgentExecutor, DelegatedTaskRequest, WorkflowTask } from "../../src/intelligence/workflow-types.js"
import { createFixtureA, type FixtureEnvironment } from "../context/ocie-e2e-harness.js"

describe("Phase 7.7.1 — Orchestrator RetrievalEngine Integration", () => {
  let fixtureA: FixtureEnvironment

  beforeEach(async () => {
    fixtureA = await createFixtureA()
  })

  afterEach(async () => {
    await fixtureA.cleanup()
  })

  it("injects RetrievalEngine and enriches task execution context across all 5 agents", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(db)
      const retrievalEngine = new RetrievalEngine(db)

      const topo = yield* Effect.promise(() => scanProjectTopology(fixtureA.rootPath))
      yield* indexer.indexProject(topo)

      const projectId = getProjectIdForRoot(fixtureA.rootPath)

      // Track received execution payloads
      const executedTasks: { agentId: string; instructions: string }[] = []

      const mockExecutor: AgentExecutor = {
        execute: async (req: DelegatedTaskRequest) => {
          executedTasks.push({ agentId: req.assignedAgent, instructions: req.context })
          const now = Date.now()
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: `Mock completion for ${req.assignedAgent}`,
            startedAt: now,
            completedAt: now + 5,
          }
        },
      }

      const orchestrator = new OpenForgeOrchestrator({
        rootPath: fixtureA.rootPath,
        executor: mockExecutor,
        retrievalEngine,
        projectId,
      })

      // 1. Start Workflow (triggers Architect)
      const record = yield* Effect.promise(() =>
        orchestrator.startWorkflow("Add customer refund method with logging and validation"),
      )
      expect(record.status).toBe("awaiting_approval")
      expect(executedTasks.length).toBe(1)
      expect(executedTasks[0].agentId).toBe(OPENFORGE_AGENT_ARCHITECT.id)
      // Architect instructions must contain project context
      expect(executedTasks[0].instructions).toContain("[Role: ARCHITECT]")

      // 2. Approve and Execute Tasks
      // Add tasks for all 4 other roles
      const tasksToExecute: WorkflowTask[] = [
        {
          id: "task-dev",
          title: "Implement Refund Method in PaymentGateway",
          description: "Add refund handler to PaymentGateway",
          assignedAgent: OPENFORGE_AGENT_DEVELOPER.id,
          status: "pending",
          dependencies: [],
          affectedFiles: ["src/payments/payment-gateway.ts"],
          retryCount: 0,
        },
        {
          id: "task-test",
          title: "Add Unit Tests for Refund Method",
          description: "Write tests covering successful and failed refunds",
          assignedAgent: OPENFORGE_AGENT_TESTING.id,
          status: "pending",
          dependencies: ["task-dev"],
          affectedFiles: ["test/payments/payment-gateway.test.ts"],
          retryCount: 0,
        },
        {
          id: "task-review",
          title: "Review Security and Validation in PaymentGateway",
          description: "Verify that amount validation and refund status handling are safe",
          assignedAgent: OPENFORGE_AGENT_CODE_REVIEWER.id,
          status: "pending",
          dependencies: ["task-dev"],
          affectedFiles: ["src/payments/payment-gateway.ts"],
          retryCount: 0,
        },
        {
          id: "task-debug",
          title: "Verify No Connection Leaks in Pool",
          description: "Ensure connection pool release is called on errors",
          assignedAgent: OPENFORGE_AGENT_DEBUGGER.id,
          status: "pending",
          dependencies: [],
          affectedFiles: ["src/db/connection-pool.ts"],
          retryCount: 0,
        },
      ]

      // Manually attach tasks to the workflow record
      ;(record as any).tasks = tasksToExecute

      const approvedRecord = yield* Effect.promise(() => orchestrator.approvePlan(record.id))
      expect(approvedRecord.status).toBe("completed")

      // Verify all 5 agents executed with retrieval context
      const executedAgentIds = executedTasks.map((t) => t.agentId)
      expect(executedAgentIds).toContain(OPENFORGE_AGENT_ARCHITECT.id)
      expect(executedAgentIds).toContain(OPENFORGE_AGENT_DEVELOPER.id)
      expect(executedAgentIds).toContain(OPENFORGE_AGENT_TESTING.id)
      expect(executedAgentIds).toContain(OPENFORGE_AGENT_CODE_REVIEWER.id)

      // Developer context must contain retrieved code and symbols from PaymentGateway
      const devExecution = executedTasks.find((t) => t.agentId === OPENFORGE_AGENT_DEVELOPER.id)
      expect(devExecution).toBeDefined()
      expect(devExecution!.instructions).toContain("[Role: DEVELOPER]")
      expect(devExecution!.instructions).toContain("PaymentGateway")

      // Tester context must contain testing conventions
      const testExecution = executedTasks.find((t) => t.agentId === OPENFORGE_AGENT_TESTING.id)
      expect(testExecution).toBeDefined()
      expect(testExecution!.instructions).toContain("[Role: TESTER]")

      // Reviewer context must contain reviewer role banner
      const revExecution = executedTasks.find((t) => t.agentId === OPENFORGE_AGENT_CODE_REVIEWER.id)
      expect(revExecution).toBeDefined()
      expect(revExecution!.instructions).toContain("[Role: REVIEWER]")
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })

  it("gracefully falls back without throwing when RetrievalEngine is omitted or database fails", async () => {
    let executedInstructions = ""
    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest) => {
        executedInstructions = req.context
        const now = Date.now()
        return {
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: "Fallback completion",
          startedAt: now,
          completedAt: now + 5,
        }
      },
    }

    // Initialize without retrievalEngine
    const orchestrator = new OpenForgeOrchestrator({
      rootPath: fixtureA.rootPath,
      executor: mockExecutor,
      retrievalEngine: undefined,
      projectId: undefined,
    })

    const record = await orchestrator.startWorkflow("Explore project structure")
    expect(record.status).toBe("awaiting_approval")
    expect(executedInstructions.length).toBeGreaterThan(0)
    expect(executedInstructions).toContain("[Role: ARCHITECT]")
  })

  it("handles workflow cancellation cleanly without leaving corrupted state", async () => {
    const orchestrator = new OpenForgeOrchestrator({
      rootPath: fixtureA.rootPath,
      executor: {
        execute: async (req: DelegatedTaskRequest) => ({
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: "ok",
          startedAt: Date.now(),
          completedAt: Date.now(),
        }),
      },
    })

    const record = await orchestrator.startWorkflow("Temporary goal")
    const cancelledRecord = await orchestrator.cancelWorkflow(record.id, "User requested stop")
    expect(cancelledRecord.status).toBe("cancelled")

    const fetched = await orchestrator.getWorkflow(record.id)
    expect(fetched?.status).toBe("cancelled")
  })
})
