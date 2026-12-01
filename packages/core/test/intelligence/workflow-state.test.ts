import { describe, expect, it } from "bun:test"
import { Agent } from "@opencode/schema/agent"
import {
  canTransition,
  assertTransition,
  createWorkflowRecord,
  transitionWorkflow,
  syncPlanToWorkflowTasks,
  updateWorkflowTaskStatus,
  getReadyWorkflowTasks,
  cancelWorkflow,
} from "../../src/intelligence/workflow-state.js"
import { createPlan } from "../../src/intelligence/planning.js"

describe("OpenForge Workflow State Machine", () => {
  const devId = Agent.ID.make("developer")

  describe("canTransition & assertTransition", () => {
    it("allows valid forward transitions", () => {
      expect(canTransition("pending", "analyzing")).toBe(true)
      expect(canTransition("analyzing", "awaiting_approval")).toBe(true)
      expect(canTransition("awaiting_approval", "approved")).toBe(true)
      expect(canTransition("approved", "in_progress")).toBe(true)
      expect(canTransition("in_progress", "testing")).toBe(true)
      expect(canTransition("testing", "reviewing")).toBe(true)
      expect(canTransition("reviewing", "completed")).toBe(true)
    })

    it("allows revision loop from awaiting_approval back to analyzing", () => {
      expect(canTransition("awaiting_approval", "analyzing")).toBe(true)
    })

    it("allows loop back from testing or reviewing to in_progress on rework", () => {
      expect(canTransition("testing", "in_progress")).toBe(true)
      expect(canTransition("reviewing", "in_progress")).toBe(true)
    })

    it("allows cancellation from non-terminal states", () => {
      expect(canTransition("pending", "cancelled")).toBe(true)
      expect(canTransition("analyzing", "cancelled")).toBe(true)
      expect(canTransition("in_progress", "cancelled")).toBe(true)
    })

    it("disallows illegal skipping of approval or backward jumps", () => {
      expect(canTransition("pending", "in_progress")).toBe(false)
      expect(canTransition("pending", "completed")).toBe(false)
      expect(canTransition("completed", "in_progress")).toBe(false)
      expect(canTransition("cancelled", "in_progress")).toBe(false)

      expect(() => assertTransition("pending", "completed")).toThrow(
        'Invalid workflow transition from "pending" to "completed"',
      )
    })
  })

  describe("createWorkflowRecord & transitionWorkflow", () => {
    it("initializes record in pending status", () => {
      const record = createWorkflowRecord({
        userRequest: "Implement payment webhook",
        rootPath: "/test/project",
      })

      expect(record.id).toBeDefined()
      expect(record.status).toBe("pending")
      expect(record.userRequest).toBe("Implement payment webhook")
      expect(record.tasks).toHaveLength(0)
    })

    it("transitions safely through authorized states", () => {
      let record = createWorkflowRecord({
        userRequest: "Test workflow",
        rootPath: "/test/project",
      })

      record = transitionWorkflow(record, "analyzing")
      expect(record.status).toBe("analyzing")

      record = transitionWorkflow(record, "awaiting_approval")
      expect(record.status).toBe("awaiting_approval")

      record = transitionWorkflow(record, "approved")
      expect(record.status).toBe("approved")
    })
  })

  describe("syncPlanToWorkflowTasks & updateWorkflowTaskStatus", () => {
    it("converts plan tasks into workflow tasks", () => {
      let record = createWorkflowRecord({
        userRequest: "Build API",
        rootPath: "/test/project",
      })

      const plan = createPlan({
        title: "API Plan",
        objective: "Build API",
        tasks: [
          {
            id: "t1",
            title: "Route Setup",
            description: "Setup routes",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["routes.ts"],
          },
          {
            id: "t2",
            title: "Handler Implementation",
            description: "Write handlers",
            assignedAgent: devId,
            dependencies: ["t1"],
            affectedFiles: ["handlers.ts"],
          },
        ],
      })

      record = syncPlanToWorkflowTasks(record, plan)
      expect(record.tasks).toHaveLength(2)
      expect(record.tasks[0].id).toBe("t1")
      expect(record.tasks[0].status).toBe("pending")
      expect(record.tasks[0].retryCount).toBe(0)
    })

    it("updates task progress and records results", () => {
      let record = createWorkflowRecord({
        userRequest: "Build API",
        rootPath: "/test/project",
      })
      const plan = createPlan({
        title: "API Plan",
        objective: "Build API",
        tasks: [
          {
            id: "t1",
            title: "Route Setup",
            description: "Setup routes",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["routes.ts"],
          },
        ],
      })
      record = syncPlanToWorkflowTasks(record, plan)

      record = updateWorkflowTaskStatus(record, "t1", "in_progress")
      expect(record.tasks[0].status).toBe("in_progress")
      expect(record.tasks[0].startedAt).toBeDefined()

      record = updateWorkflowTaskStatus(record, "t1", "completed", {
        result: "Routes registered cleanly",
        modifiedFiles: ["routes.ts"],
      })
      expect(record.tasks[0].status).toBe("completed")
      expect(record.tasks[0].result).toBe("Routes registered cleanly")
      expect(record.tasks[0].modifiedFiles).toEqual(["routes.ts"])
      expect(record.tasks[0].completedAt).toBeDefined()
    })
  })

  describe("getReadyWorkflowTasks", () => {
    it("respects dependencies and concurrency limits", () => {
      let record = createWorkflowRecord({
        userRequest: "Task scheduling test",
        rootPath: "/test/project",
      })
      const plan = createPlan({
        title: "Test Plan",
        objective: "Test Plan",
        tasks: [
          {
            id: "step1",
            title: "Step 1",
            description: "First",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["file1.ts"],
          },
          {
            id: "step2",
            title: "Step 2",
            description: "Independent second",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["file2.ts"],
          },
          {
            id: "step3",
            title: "Step 3",
            description: "Depends on step1",
            assignedAgent: devId,
            dependencies: ["step1"],
            affectedFiles: ["file3.ts"],
          },
        ],
      })
      record = syncPlanToWorkflowTasks(record, plan)
      record = transitionWorkflow(record, "analyzing")
      record = transitionWorkflow(record, "awaiting_approval")
      record = transitionWorkflow(record, "approved")
      record = transitionWorkflow(record, "in_progress")

      // Concurrency limit of 1: only first ready task returned
      let ready = getReadyWorkflowTasks(record, 1)
      expect(ready).toHaveLength(1)
      expect(ready[0].id).toBe("step1")

      // Concurrency limit of 2: both step1 and step2 are ready
      ready = getReadyWorkflowTasks(record, 2)
      expect(ready).toHaveLength(2)
      expect(ready.map((t) => t.id)).toEqual(["step1", "step2"])

      // Simulate step1 running: only step2 is returned within limit of 2
      record = updateWorkflowTaskStatus(record, "step1", "in_progress")
      ready = getReadyWorkflowTasks(record, 2)
      expect(ready).toHaveLength(1)
      expect(ready[0].id).toBe("step2")

      // Complete step1: step3 is now eligible
      record = updateWorkflowTaskStatus(record, "step1", "completed")
      ready = getReadyWorkflowTasks(record, 2)
      expect(ready.map((t) => t.id)).toEqual(["step2", "step3"])
    })

    it("prevents scheduling tasks with overlapping affected files concurrently", () => {
      let record = createWorkflowRecord({
        userRequest: "Overlap test",
        rootPath: "/test/project",
      })
      const plan = createPlan({
        title: "Overlap Plan",
        objective: "Overlap Plan",
        tasks: [
          {
            id: "task_a",
            title: "Modify Shared File Part 1",
            description: "Edit common.ts",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["src/common.ts"],
          },
          {
            id: "task_b",
            title: "Modify Shared File Part 2",
            description: "Also edit common.ts",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: ["src/common.ts"],
          },
        ],
      })
      record = syncPlanToWorkflowTasks(record, plan)
      record = transitionWorkflow(record, "analyzing")
      record = transitionWorkflow(record, "awaiting_approval")
      record = transitionWorkflow(record, "approved")
      record = transitionWorkflow(record, "in_progress")

      // Even with concurrency 2, only one task can be scheduled because of file conflict!
      const ready = getReadyWorkflowTasks(record, 2)
      expect(ready).toHaveLength(1)
      expect(ready[0].id).toBe("task_a")
    })
  })

  describe("cancelWorkflow", () => {
    it("cancels running workflow and marks remaining tasks as skipped", () => {
      let record = createWorkflowRecord({
        userRequest: "Cancellation test",
        rootPath: "/test/project",
      })
      const plan = createPlan({
        title: "Cancel Plan",
        objective: "Cancel Plan",
        tasks: [
          {
            id: "t1",
            title: "Task 1",
            description: "In progress",
            assignedAgent: devId,
            dependencies: [],
            affectedFiles: [],
          },
          {
            id: "t2",
            title: "Task 2",
            description: "Pending",
            assignedAgent: devId,
            dependencies: ["t1"],
            affectedFiles: [],
          },
        ],
      })
      record = syncPlanToWorkflowTasks(record, plan)
      record = transitionWorkflow(record, "analyzing")
      record = transitionWorkflow(record, "awaiting_approval")
      record = transitionWorkflow(record, "approved")
      record = transitionWorkflow(record, "in_progress")
      record = updateWorkflowTaskStatus(record, "t1", "in_progress")

      record = cancelWorkflow(record, "User requested stop")
      expect(record.status).toBe("cancelled")
      expect(record.cancellationReason).toBe("User requested stop")
      expect(record.tasks[0].status).toBe("skipped")
      expect(record.tasks[1].status).toBe("skipped")

      // No tasks should be scheduled once cancelled
      expect(getReadyWorkflowTasks(record)).toHaveLength(0)
    })
  })
})
