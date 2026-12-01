import path from "node:path"
import { describe, expect, it } from "bun:test"
import { Agent } from "@opencode/schema/agent"
import { prepareAgentContext } from "../../src/intelligence/context-manager.js"
import {
  createWorkflowRecord,
  syncPlanToWorkflowTasks,
  updateWorkflowTaskStatus,
} from "../../src/intelligence/workflow-state.js"
import { createPlan } from "../../src/intelligence/planning.js"

describe("OpenForge Context Manager", () => {
  const rootPath = path.resolve(__dirname, "../../../../")
  const devId = Agent.ID.make("developer")

  it("prepares structured context with stack info and dependency outcomes", async () => {
    let record = createWorkflowRecord({
      userRequest: "Add authentication middleware to routes",
      rootPath,
    })

    const plan = createPlan({
      title: "Auth Plan",
      objective: "Add authentication middleware",
      tasks: [
        {
          id: "t1",
          title: "Generate JWT Utilities",
          description: "Implement sign and verify helpers",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: ["src/jwt.ts"],
        },
        {
          id: "t2",
          title: "Attach Middleware to Server",
          description: "Connect JWT verify to request pipelines",
          assignedAgent: devId,
          dependencies: ["t1"],
          affectedFiles: ["src/server.ts"],
        },
      ],
    })

    record = syncPlanToWorkflowTasks(record, plan)
    // Mark t1 as completed with a result
    record = updateWorkflowTaskStatus(record, "t1", "completed", {
      result: "Exported verifyJwt and signJwt from src/jwt.ts",
    })

    const task2 = record.tasks.find((t) => t.id === "t2")!
    const context = await prepareAgentContext(rootPath, record, task2)

    expect(context.userRequest).toBe("Add authentication middleware to routes")
    expect(context.taskTitle).toBe("Attach Middleware to Server")
    expect(context.affectedFiles).toEqual(["src/server.ts"])
    expect(context.dependencySummaries).toHaveLength(1)
    expect(context.dependencySummaries[0]).toContain("Exported verifyJwt and signJwt")

    expect(context.formattedContext).toContain("### Workflow Context")
    expect(context.formattedContext).toContain("src/server.ts")
    expect(context.formattedContext).toContain("Completed Prerequisites & Context")
  })

  it("automatically redacts sensitive credentials and secrets", async () => {
    let record = createWorkflowRecord({
      userRequest: "Use token sk-1234567890abcdef1234567890 to configure client",
      rootPath,
    })

    const plan = createPlan({
      title: "Secret Test Plan",
      objective: "Secret Test Plan",
      tasks: [
        {
          id: "t1",
          title: "Configure Token",
          description: "Set password: superSecretPassword! in config",
          assignedAgent: devId,
          dependencies: [],
          affectedFiles: ["config.ts"],
        },
      ],
    })

    record = syncPlanToWorkflowTasks(record, plan)
    const task = record.tasks[0]
    const context = await prepareAgentContext(rootPath, record, task)

    expect(context.userRequest).not.toContain("sk-1234567890abcdef1234567890")
    expect(context.taskDescription).not.toContain("superSecretPassword!")
    expect(context.formattedContext).toContain("[REDACTED")
  })
})
