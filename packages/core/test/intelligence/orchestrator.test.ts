import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, beforeEach, afterEach } from "bun:test"
import { Agent } from "@opencode/schema/agent"
import { OpenForgeOrchestrator } from "../../src/intelligence/orchestrator.js"
import { createPlan } from "../../src/intelligence/planning.js"
import type {
  AgentExecutor,
  DelegatedTaskRequest,
  DelegatedTaskResponse,
  WorkflowEventPayload,
} from "../../src/intelligence/workflow-types.js"

describe("OpenForge Orchestrator", () => {
  let tempDir: string
  const devId = Agent.ID.make("developer")

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-orch-test-"))
  })

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch {}
  })

  it("orchestrates the complete 8-stage collaborative workflow to completion", async () => {
    const executedAgents: string[] = []
    const events: WorkflowEventPayload[] = []

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        executedAgents.push(req.assignedAgent)
        const now = Date.now()

        if (req.assignedAgent === "tester") {
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "All 12 test suites passed (0 failures).",
            startedAt: now,
            completedAt: now + 50,
          }
        }

        if (req.assignedAgent === "reviewer") {
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "Code review passed: [SUGGESTION] Clean up comments. No blockers found.",
            startedAt: now,
            completedAt: now + 30,
          }
        }

        return {
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: `Finished ${req.title}`,
          modifiedFiles: req.taskId === "t1" ? ["auth.ts"] : ["routes.ts"],
          startedAt: now,
          completedAt: now + 20,
        }
      },
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: tempDir,
      executor: mockExecutor,
    })

    orchestrator.onEvent((ev) => events.push(ev))

    // Stage 1: User Request
    const wf = await orchestrator.createWorkflow("Implement JWT authentication")
    expect(wf.status).toBe("pending")

    // Stage 2: Architect Analysis (provide structured plan for deterministic test)
    const customPlan = createPlan({
      title: "JWT Authentication Architecture",
      objective: "Implement JWT authentication",
      architectureOverview: "Modular token validation pattern",
      tasks: [
        {
          id: "t1",
          title: "Implement Token Service",
          description: "Write JWT sign & verify functions",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: ["auth.ts"],
        },
        {
          id: "t2",
          title: "Attach Auth Middleware",
          description: "Protect HTTP routes with auth check",
          assignedAgent: devId,
          dependencies: ["t1"],
          affectedFiles: ["routes.ts"],
        },
      ],
    })

    const analyzed = await orchestrator.startArchitectAnalysis(wf.id, customPlan)
    expect(analyzed.status).toBe("awaiting_approval")
    expect(analyzed.tasks).toHaveLength(2)

    // Stage 3: Approval Gate
    const approved = await orchestrator.approvePlan(wf.id)
    // The orchestrator auto-runs Developer tasks (t1, then t2), Testing, and Reviewing
    expect(approved.status).toBe("completed")
    expect(approved.finalReport).toBeDefined()
    expect(approved.finalReport?.status).toBe("completed")
    expect(approved.finalReport?.completedTasks).toBe(2)
    expect(approved.finalReport?.failedTasks).toBe(0)
    expect(approved.finalReport?.modifiedFiles).toEqual(["auth.ts", "routes.ts"])

    // Verify all specialized roles were engaged
    expect(executedAgents).toContain("developer")
    expect(executedAgents).toContain("tester")
    expect(executedAgents).toContain("reviewer")

    // Verify events sequence
    const eventTypes = events.map((e) => e.type)
    expect(eventTypes).toContain("workflow.created")
    expect(eventTypes).toContain("workflow.analyzing")
    expect(eventTypes).toContain("workflow.plan_ready")
    expect(eventTypes).toContain("workflow.approved")
    expect(eventTypes).toContain("workflow.task_started")
    expect(eventTypes).toContain("workflow.task_completed")
    expect(eventTypes).toContain("workflow.testing_started")
    expect(eventTypes).toContain("workflow.review_started")
    expect(eventTypes).toContain("workflow.completed")
  })

  it("supports rejecting a plan for revision", async () => {
    const orchestrator = new OpenForgeOrchestrator({ rootPath: tempDir })
    const wf = await orchestrator.createWorkflow("Draft feature")
    await orchestrator.startArchitectAnalysis(wf.id)

    const rejected = await orchestrator.rejectPlan(wf.id, "Please split the database migration into a separate task")
    expect(rejected.status).toBe("analyzing")
    expect(rejected.revisionFeedback).toBe("Please split the database migration into a separate task")
  })

  it("invokes Debugger Agent on task failure and recovers via retry", async () => {
    let devAttempt = 0
    let debuggerInvoked = false

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        const now = Date.now()

        if (req.assignedAgent === "debugger") {
          debuggerInvoked = true
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "Root cause: missing import of hashPassword. Recommendation: import bcrypt from 'bcrypt'.",
            startedAt: now,
            completedAt: now + 20,
          }
        }

        if (req.assignedAgent === "developer") {
          devAttempt++
          if (devAttempt === 1) {
            // First attempt fails
            return {
              workflowId: req.workflowId,
              taskId: req.taskId,
              assignedAgent: req.assignedAgent,
              status: "failed",
              output: "",
              error: "ReferenceError: hashPassword is not defined",
              startedAt: now,
              completedAt: now + 10,
            }
          }
          // Retry succeeds
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "Fixed import and implemented user registration",
            modifiedFiles: ["user.ts"],
            startedAt: now,
            completedAt: now + 20,
          }
        }

        return {
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: "Success",
          startedAt: now,
          completedAt: now + 10,
        }
      },
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: tempDir,
      executor: mockExecutor,
    })

    const wf = await orchestrator.createWorkflow("Build user registration")
    const plan = createPlan({
      title: "User Reg",
      objective: "User Reg",
      tasks: [
        {
          id: "t_user",
          title: "User Endpoint",
          description: "Register user",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: ["user.ts"],
        },
      ],
    })

    await orchestrator.startArchitectAnalysis(wf.id, plan)
    const result = await orchestrator.approvePlan(wf.id)

    expect(debuggerInvoked).toBe(true)
    expect(devAttempt).toBe(2)
    expect(result.status).toBe("completed")
    expect(result.tasks[0].status).toBe("completed")
  })

  it("fails the workflow if a task exceeds retry limits", async () => {
    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        const now = Date.now()
        // Always fail
        return {
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "failed",
          output: "",
          error: "Unrecoverable hardware error",
          startedAt: now,
          completedAt: now + 10,
        }
      },
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: tempDir,
      executor: mockExecutor,
      config: { maxRetriesPerTask: 1 },
    })

    const wf = await orchestrator.createWorkflow("Failing task")
    const plan = createPlan({
      title: "Fail Plan",
      objective: "Fail Plan",
      tasks: [
        {
          id: "t_fail",
          title: "Broken Step",
          description: "Always fails",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: [],
        },
      ],
    })

    await orchestrator.startArchitectAnalysis(wf.id, plan)
    const result = await orchestrator.approvePlan(wf.id)

    expect(result.status).toBe("failed")
    expect(result.tasks[0].status).toBe("failed")
  })

  it("supports cancellation and ceases further scheduling", async () => {
    const orchestrator = new OpenForgeOrchestrator({ rootPath: tempDir })
    const wf = await orchestrator.createWorkflow("Cancellation test")
    const plan = createPlan({
      title: "Cancel Plan",
      objective: "Cancel Plan",
      tasks: [
        {
          id: "step1",
          title: "Step 1",
          description: "First",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: [],
        },
        {
          id: "step2",
          title: "Step 2",
          description: "Second",
          assignedAgent: devId,
          dependencies: ["step1"],
          affectedFiles: [],
        },
      ],
    })

    await orchestrator.startArchitectAnalysis(wf.id, plan)
    const cancelled = await orchestrator.cancelWorkflow(wf.id, "Emergency stop requested")

    expect(cancelled.status).toBe("cancelled")
    expect(cancelled.cancellationReason).toBe("Emergency stop requested")
    expect(cancelled.tasks.every((t) => t.status === "skipped")).toBe(true)

    // Further task executions do nothing
    const noop = await orchestrator.executeNextTasks(wf.id)
    expect(noop.status).toBe("cancelled")
  })

  it("fails the workflow if Code Reviewer finds blockers", async () => {
    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        const now = Date.now()
        if (req.assignedAgent === "reviewer") {
          return {
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "[BLOCKER] Hardcoded database password in database.ts:42",
            startedAt: now,
            completedAt: now + 20,
          }
        }
        return {
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: "Done",
          startedAt: now,
          completedAt: now + 10,
        }
      },
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: tempDir,
      executor: mockExecutor,
    })

    const wf = await orchestrator.createWorkflow("Blocker test")
    const plan = createPlan({
      title: "Blocker Plan",
      objective: "Blocker Plan",
      tasks: [
        {
          id: "t_block",
          title: "Task with security flaw",
          description: "Task",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: ["database.ts"],
        },
      ],
    })

    await orchestrator.startArchitectAnalysis(wf.id, plan)
    const result = await orchestrator.approvePlan(wf.id)

    expect(result.status).toBe("failed")
    expect(result.reviews).toHaveLength(1)
    expect(result.reviews[0].verdict).toBe("changes_requested")
    expect(result.reviews[0].findings[0].severity).toBe("blocker")
  })
})
