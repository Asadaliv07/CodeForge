import { describe, expect, it } from "bun:test"
import { Agent } from "@opencode/schema/agent"
import {
  createPlan,
  validatePlan,
  updateTaskStatus,
  getNextAvailableTasks,
  addPlanReview,
  formatPlanSummary,
} from "../../src/intelligence/planning.js"

describe("OpenForge Task Planning Foundation", () => {
  const architectId = Agent.ID.make("architect")
  const developerId = Agent.ID.make("developer")
  const testerId = Agent.ID.make("tester")

  it("creates a structured plan in draft status", () => {
    const plan = createPlan({
      title: "Add Authentication Layer",
      objective: "Integrate OAuth2 authentication flow into API backend",
      architectureOverview: "Auth proxy pattern using JWT tokens",
      affectedModules: ["packages/core/src/auth", "packages/server"],
      tasks: [
        {
          id: "task_1",
          title: "Architecture Analysis",
          description: "Inspect existing auth flow and endpoints",
          assignedAgent: architectId,
          dependencies: [],
          affectedFiles: ["packages/core/src/auth.ts"],
        },
        {
          id: "task_2",
          title: "Implement OAuth Client",
          description: "Write OAuth2 client class",
          assignedAgent: developerId,
          dependencies: ["task_1"],
          affectedFiles: ["packages/core/src/auth/client.ts"],
        },
      ],
      risks: ["Session invalidation on restart"],
    })

    expect(plan.id).toBeDefined()
    expect(plan.title).toBe("Add Authentication Layer")
    expect(plan.status).toBe("draft")
    expect(plan.tasks).toHaveLength(2)
    expect(plan.tasks[0].status).toBe("pending")
    expect(plan.tasks[1].status).toBe("pending")
  })

  describe("validatePlan", () => {
    it("validates a healthy acyclic plan", () => {
      const plan = createPlan({
        title: "Valid DAG Plan",
        objective: "Execute tasks in valid order",
        tasks: [
          {
            id: "t1",
            title: "Task 1",
            description: "First task",
            assignedAgent: developerId,
            dependencies: [],
            affectedFiles: [],
          },
          {
            id: "t2",
            title: "Task 2",
            description: "Second task depends on t1",
            assignedAgent: testerId,
            dependencies: ["t1"],
            affectedFiles: [],
          },
        ],
      })

      const validation = validatePlan(plan)
      expect(validation.valid).toBe(true)
      expect(validation.errors).toHaveLength(0)
    })

    it("detects missing task dependencies", () => {
      const plan = createPlan({
        title: "Broken Dependency Plan",
        objective: "Task with missing dep",
        tasks: [
          {
            id: "t1",
            title: "Task 1",
            description: "Task depending on non-existent t99",
            assignedAgent: developerId,
            dependencies: ["t99"],
            affectedFiles: [],
          },
        ],
      })

      const validation = validatePlan(plan)
      expect(validation.valid).toBe(false)
      expect(validation.errors.some((e) => e.includes('non-existent task "t99"'))).toBe(true)
    })

    it("detects circular dependencies via DFS cycle detection", () => {
      const plan = createPlan({
        title: "Circular Plan",
        objective: "Tasks that circularly depend on each other",
        tasks: [
          {
            id: "a",
            title: "Task A",
            description: "Depends on B",
            assignedAgent: developerId,
            dependencies: ["b"],
            affectedFiles: [],
          },
          {
            id: "b",
            title: "Task B",
            description: "Depends on C",
            assignedAgent: developerId,
            dependencies: ["c"],
            affectedFiles: [],
          },
          {
            id: "c",
            title: "Task C",
            description: "Depends on A",
            assignedAgent: developerId,
            dependencies: ["a"],
            affectedFiles: [],
          },
        ],
      })

      const validation = validatePlan(plan)
      expect(validation.valid).toBe(false)
      expect(validation.errors.some((e) => e.includes("Circular dependency detected"))).toBe(true)
    })
  })

  describe("updateTaskStatus and getNextAvailableTasks", () => {
    it("progresses task status and unlocks dependent tasks", () => {
      let plan = createPlan({
        title: "Workflow Plan",
        objective: "Multi-stage workflow",
        tasks: [
          {
            id: "step1",
            title: "Step 1",
            description: "Design",
            assignedAgent: architectId,
            dependencies: [],
            affectedFiles: [],
          },
          {
            id: "step2",
            title: "Step 2",
            description: "Code",
            assignedAgent: developerId,
            dependencies: ["step1"],
            affectedFiles: [],
          },
          {
            id: "step3",
            title: "Step 3",
            description: "Test",
            assignedAgent: testerId,
            dependencies: ["step2"],
            affectedFiles: [],
          },
        ],
      })

      // Initially only step1 is unblocked
      let ready = getNextAvailableTasks(plan)
      expect(ready.map((t) => t.id)).toEqual(["step1"])

      // Start step1
      plan = updateTaskStatus(plan, "step1", "in_progress")
      expect(plan.status).toBe("in_progress")
      ready = getNextAvailableTasks(plan)
      expect(ready).toHaveLength(0) // step1 is in progress, step2 still blocked

      // Complete step1
      plan = updateTaskStatus(plan, "step1", "completed", { result: "Design ready" })
      ready = getNextAvailableTasks(plan)
      expect(ready.map((t) => t.id)).toEqual(["step2"])

      // Complete step2
      plan = updateTaskStatus(plan, "step2", "completed")
      ready = getNextAvailableTasks(plan)
      expect(ready.map((t) => t.id)).toEqual(["step3"])

      // Complete step3
      plan = updateTaskStatus(plan, "step3", "completed")
      expect(plan.status).toBe("completed")
      expect(getNextAvailableTasks(plan)).toHaveLength(0)
    })

    it("marks plan as failed when a critical task fails", () => {
      let plan = createPlan({
        title: "Failing Plan",
        objective: "Test failure handling",
        tasks: [
          {
            id: "f1",
            title: "Fail Task",
            description: "Throws error",
            assignedAgent: developerId,
            dependencies: [],
            affectedFiles: [],
          },
        ],
      })

      plan = updateTaskStatus(plan, "f1", "failed", { error: "Compilation error" })
      expect(plan.status).toBe("failed")
      expect(plan.tasks[0].error).toBe("Compilation error")
    })
  })

  describe("addPlanReview and formatPlanSummary", () => {
    it("records reviews and updates plan status", () => {
      let plan = createPlan({
        title: "Reviewed Plan",
        objective: "Requires architectural sign-off",
        tasks: [
          {
            id: "t1",
            title: "Task",
            description: "Do work",
            assignedAgent: developerId,
            dependencies: [],
            affectedFiles: [],
          },
        ],
      })

      plan = addPlanReview(plan, {
        reviewer: "architect",
        verdict: "approved",
        notes: "Architecture is sound and meets non-functional requirements",
      })

      expect(plan.status).toBe("approved")
      expect(plan.reviews).toHaveLength(1)
      expect(plan.reviews[0].reviewer).toBe("architect")
    })

    it("formats plan summary into valid Markdown", () => {
      const plan = createPlan({
        title: "Markdown Plan",
        objective: "Test summary formatting",
        architectureOverview: "Clean architecture overview",
        affectedModules: ["core", "app"],
        tasks: [
          {
            id: "t1",
            title: "First Task",
            description: "Done",
            assignedAgent: developerId,
            dependencies: [],
            affectedFiles: ["src/index.ts"],
          },
        ],
        risks: ["Low risk"],
      })

      const summary = formatPlanSummary(plan)
      expect(summary).toContain("# Implementation Plan: Markdown Plan")
      expect(summary).toContain("Test summary formatting")
      expect(summary).toContain("Clean architecture overview")
      expect(summary).toContain("First Task")
      expect(summary).toContain("Low risk")
    })
  })
})
