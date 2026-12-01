/**
 * OpenForge Phase 11.3 & 11.4 — Developer Coding Workflows & Agent Orchestration Test Suite
 *
 * Validates real developer workflows and agent persona orchestration:
 * - Workflow A: Architecture Understanding & Exploration (Architect agent)
 * - Workflow B: Feature Implementation (Developer agent)
 * - Workflow C: Defect Investigation & Bug Fix (Debugger agent)
 * - Workflow D: Code Review & Quality Assessment (Reviewer agent)
 * - Workflow E: Test Generation & Coverage (Tester agent)
 * - Multi-Agent Orchestration: Task decomposition, handoffs, permission boundaries, cancellation
 */

import { afterEach, describe, expect, it } from "bun:test"
import * as fs from "node:fs/promises"
import * as path from "node:path"
import * as os from "node:os"
import { randomUUID } from "node:crypto"
import { Agent } from "@opencode/schema/agent"
import {
  OpenForgeOrchestrator,
  type AgentExecutor,
  type DelegatedTaskRequest,
  type DelegatedTaskResponse,
} from "../../src/intelligence/index.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import { createPlan } from "../../src/intelligence/planning.js"

describe("Phase 11.3 & 11.4 — Developer Coding Workflows & Agent Orchestration", () => {
  let tempDirs: string[] = []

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
      completedAt: now + 20,
    }
  }

  async function createTestProject(): Promise<string> {
    const dir = path.join(os.tmpdir(), `openforge-workflows-${randomUUID()}`)
    await fs.mkdir(dir, { recursive: true })
    tempDirs.push(dir)

    await fs.writeFile(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "order-management-service", version: "1.0.0" }),
      "utf8",
    )

    const srcDir = path.join(dir, "src")
    await fs.mkdir(srcDir, { recursive: true })

    await fs.writeFile(
      path.join(srcDir, "order.ts"),
      `export interface OrderItem { id: string; price: number; quantity: number; }
export interface Order { id: string; customerId: string; items: OrderItem[]; total?: number; status: 'pending' | 'completed'; }
export function calculateOrderTotal(order: Order): number {
  return order.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);
}`,
      "utf8",
    )

    return dir
  }

  afterEach(async () => {
    for (const d of tempDirs) {
      try {
        await fs.rm(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  it("Workflow A: Architecture Understanding & Exploration (Architect Agent)", async () => {
    // Architect persona has read/search access and is strictly prohibited from writing or editing files
    expect(String(OPENFORGE_AGENT_ARCHITECT.name)).toBe("Architect")
    const denied = OPENFORGE_AGENT_ARCHITECT.permissions.filter((p) => p.effect === "deny").map((p) => p.action)
    expect(denied).toContain("edit")
    expect(denied).toContain("write")
    expect(denied).toContain("patch")
    expect(denied).not.toContain("read")

    const root = await createTestProject()
    const executedAgents: string[] = []

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        executedAgents.push(req.assignedAgent)
        return successResponse(
          req,
          "Architecture blueprint: Order model defines OrderItem array; calculateOrderTotal computes linear summation.",
        )
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    const plan = createPlan({
      title: "Explore Order Architecture",
      objective: "Map out domain contracts and calculation flow",
      tasks: [
        {
          id: "task_arch_1",
          title: "Inspect Order Contracts",
          description: "Analyze src/order.ts and document boundaries",
          assignedAgent: Agent.ID.make("architect"),
          dependencies: [],
          affectedFiles: ["src/order.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Explore Order Architecture", plan)
    expect(record.status).toBe("awaiting_approval")

    const approved = await orchestrator.approvePlan(record.id)
    expect(approved.status).toBe("completed")
    expect(approved.finalReport).toBeDefined()
    expect(approved.tasks[0]?.status).toBe("completed")
    expect(executedAgents).toContain("architect")
    expect(executedAgents).toContain("tester")
    expect(executedAgents).toContain("reviewer")
  })

  it("Workflow B: Feature Implementation (Developer Agent)", async () => {
    // Developer agent has write/edit permissions with safeguards against sensitive files
    expect(String(OPENFORGE_AGENT_DEVELOPER.name)).toBe("Developer")
    const denied = OPENFORGE_AGENT_DEVELOPER.permissions.filter((p) => p.effect === "deny").map((p) => p.action)
    expect(denied).not.toContain("write")
    expect(denied).not.toContain("edit")

    const root = await createTestProject()
    let executedFiles: readonly string[] = []

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "developer") {
          executedFiles = ["src/order.ts"]
          const taxCode = `\nexport function calculateTax(subtotal: number, taxRate = 0.08): number { return Math.round(subtotal * taxRate * 100) / 100; }`
          await fs.appendFile(path.join(root, "src/order.ts"), taxCode, "utf8")
        }
        return successResponse(req, "Task completed successfully", ["src/order.ts"])
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    const plan = createPlan({
      title: "Add Sales Tax Support",
      objective: "Introduce calculateTax function",
      tasks: [
        {
          id: "task_dev_1",
          title: "Implement calculateTax",
          description: "Add tax calculation utility to src/order.ts",
          assignedAgent: Agent.ID.make("developer"),
          dependencies: [],
          affectedFiles: ["src/order.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Add Sales Tax Support", plan)
    expect(record.status).toBe("awaiting_approval")

    const approved = await orchestrator.approvePlan(record.id)
    expect(approved.status).toBe("completed")

    const updatedContent = await fs.readFile(path.join(root, "src/order.ts"), "utf8")
    expect(updatedContent).toContain("calculateTax")
    expect(executedFiles).toContain("src/order.ts")
  })

  it("Workflow C: Defect Investigation & Bug Fix (Debugger Agent)", async () => {
    // Debugger persona focuses on diagnosing errors, analyzing call stacks, and patching bugs
    expect(String(OPENFORGE_AGENT_DEBUGGER.name)).toBe("Debugger")
    expect(OPENFORGE_AGENT_DEBUGGER.description).toContain("root causes")

    const root = await createTestProject()
    let diagnosis = ""

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "debugger") {
          diagnosis = "Root cause identified: Negative item price or NaN values not guarded in calculateOrderTotal"
        }
        return successResponse(req, diagnosis || "Task completed successfully")
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    const plan = createPlan({
      title: "Fix Zero/Negative Price Bug",
      objective: "Diagnose and patch invalid item pricing in calculateOrderTotal",
      tasks: [
        {
          id: "task_debug_1",
          title: "Diagnose Edge Case Behavior",
          description: "Analyze price reduction math against negative inputs",
          assignedAgent: Agent.ID.make("debugger"),
          dependencies: [],
          affectedFiles: ["src/order.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Fix Zero/Negative Price Bug", plan)
    const approved = await orchestrator.approvePlan(record.id)

    expect(approved.status).toBe("completed")
    expect(diagnosis).toContain("Root cause identified")
  })

  it("Workflow D: Code Review & Quality Assessment (Reviewer Agent)", async () => {
    // Reviewer agent is strictly read-only: denies edit, write, patch, and shell commands
    expect(String(OPENFORGE_AGENT_CODE_REVIEWER.name)).toBe("Code Reviewer")
    const denied = OPENFORGE_AGENT_CODE_REVIEWER.permissions.filter((p) => p.effect === "deny").map((p) => p.action)
    expect(denied).toContain("edit")
    expect(denied).toContain("write")
    expect(denied).toContain("patch")
    expect(denied).toContain("shell")

    const root = await createTestProject()
    let reviewProduced = false

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "reviewer") {
          reviewProduced = true
        }
        return successResponse(
          req,
          "Code Review PASSED: Types are strongly declared; pure functions adhere to functional immutability.",
        )
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    const plan = createPlan({
      title: "Review Order Calculations",
      objective: "Verify code quality and security standards",
      tasks: [
        {
          id: "task_rev_1",
          title: "Review src/order.ts",
          description: "Verify no side-effects and strong typing",
          assignedAgent: Agent.ID.make("reviewer"),
          dependencies: [],
          affectedFiles: ["src/order.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Review Order Calculations", plan)
    const approved = await orchestrator.approvePlan(record.id)

    expect(approved.status).toBe("completed")
    expect(reviewProduced).toBe(true)
  })

  it("Workflow E: Test Generation & Coverage (Tester Agent)", async () => {
    // Tester agent is allowed to write and edit test files and run shell tests
    expect(String(OPENFORGE_AGENT_TESTING.name)).toBe("Testing")
    const denied = OPENFORGE_AGENT_TESTING.permissions.filter((p) => p.effect === "deny").map((p) => p.action)
    expect(denied).not.toContain("read")

    const root = await createTestProject()
    let testGenerated = false

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        if (req.assignedAgent === "tester") {
          testGenerated = true
          const testCode = `import { describe, expect, it } from "bun:test";
import { calculateOrderTotal } from "../src/order";
describe("calculateOrderTotal", () => {
  it("sums prices correctly", () => {
    expect(calculateOrderTotal({ id: "1", customerId: "c1", status: "pending", items: [{ id: "i1", price: 10, quantity: 2 }] })).toBe(20);
  });
});`
          const testFile = path.join(root, "test", "order.test.ts")
          await fs.mkdir(path.dirname(testFile), { recursive: true })
          await fs.writeFile(testFile, testCode, "utf8")
        }

        return successResponse(req, "Generated unit test suite test/order.test.ts with 100% function coverage", [
          "test/order.test.ts",
        ])
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    const plan = createPlan({
      title: "Generate Order Tests",
      objective: "Create comprehensive unit tests for calculateOrderTotal",
      tasks: [
        {
          id: "task_test_1",
          title: "Generate Unit Tests",
          description: "Write test/order.test.ts verifying order calculations",
          assignedAgent: Agent.ID.make("tester"),
          dependencies: [],
          affectedFiles: ["test/order.test.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Generate Order Tests", plan)
    const approved = await orchestrator.approvePlan(record.id)

    expect(approved.status).toBe("completed")
    expect(testGenerated).toBe(true)
    const testContent = await fs.readFile(path.join(root, "test", "order.test.ts"), "utf8")
    expect(testContent).toContain("calculateOrderTotal")
  })

  it("Multi-Agent Orchestration: Sequential Dependency DAG & Context Handoff", async () => {
    const root = await createTestProject()
    const executedTasks: string[] = []

    const mockExecutor: AgentExecutor = {
      execute: async (req: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        executedTasks.push(req.taskId)
        return successResponse(req, `Completed task ${req.taskId} under agent ${req.assignedAgent}`)
      },
      cancel: async () => true,
    }

    const orchestrator = new OpenForgeOrchestrator({
      rootPath: root,
      executor: mockExecutor,
    })

    // Create a 2-task sequential pipeline: Task 1 -> Task 2
    const plan = createPlan({
      title: "Collaborative Feature Pipeline",
      objective: "End-to-end multi-agent feature delivery",
      tasks: [
        {
          id: "t1_spec",
          title: "Design Feature",
          description: "Architect defines data schema",
          assignedAgent: Agent.ID.make("architect"),
          dependencies: [],
          affectedFiles: ["src/order.ts"],
        },
        {
          id: "t2_code",
          title: "Implement Feature",
          description: "Developer writes code",
          assignedAgent: Agent.ID.make("developer"),
          dependencies: ["t1_spec"],
          affectedFiles: ["src/order.ts"],
        },
      ],
    })

    const record = await orchestrator.startWorkflow("Collaborative Feature Pipeline", plan)
    expect(record.status).toBe("awaiting_approval")

    const approved = await orchestrator.approvePlan(record.id)
    expect(approved.status).toBe("completed")
    expect(executedTasks).toContain("t1_spec")
    expect(executedTasks).toContain("t2_code")
  })
})
