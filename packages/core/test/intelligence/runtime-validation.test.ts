import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { Agent } from "@opencode/schema/agent"
import { OPENFORGE_AGENTS } from "../../src/intelligence/agent-definitions.js"
import { OpenForgeOrchestrator } from "../../src/intelligence/orchestrator.js"
import { SessionAgentExecutor } from "../../src/intelligence/session-executor.js"
import { Plugin as OpenForgePlugin } from "../../src/intelligence/plugin.js"
import type { AgentExecutor, DelegatedTaskRequest } from "../../src/intelligence/workflow-types.js"
import { createPlan } from "../../src/intelligence/planning.js"
import { updateWorkflowTaskStatus } from "../../src/intelligence/workflow-state.js"

describe("Phase 4.1: OpenForge Orchestration Runtime Validation", () => {
  // =========================================================================
  // 1. REAL AGENT EXECUTION & SESSION AGENT EXECUTOR
  // =========================================================================
  describe("1. Real Agent Execution via SessionAgentExecutor", () => {
    test("creates child sessions under the designated specialized agent and passes context", async () => {
      const createdSessions: any[] = []
      const promptedSessions: any[] = []
      const resumedSessions: any[] = []

      const mockSessions: any = {
        create: (input: any) =>
          Effect.sync(() => {
            const session = {
              id: `session_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
              ...input,
            }
            createdSessions.push(session)
            return session
          }),
        prompt: (input: any) =>
          Effect.sync(() => {
            promptedSessions.push(input)
            return { id: "msg_user_1" }
          }),
        messages: (input: any) =>
          Effect.sync(() => [
            {
              id: "msg_ast_1",
              sessionID: input.sessionID,
              type: "assistant",
              content: [{ type: "text", text: "Successfully implemented feature according to spec." }],
            },
          ]),
        diff: (_input: any) => Effect.sync(() => [{ file: "src/auth/jwt.ts", additions: 45, deletions: 0 }]),
      }

      const mockExecution: any = {
        resume: (sessionID: string) =>
          Effect.sync(() => {
            resumedSessions.push(sessionID)
          }),
        awaitIdle: (_sessionID: string) => Effect.void,
      }

      const executor = new SessionAgentExecutor({
        sessions: mockSessions,
        execution: mockExecution,
        parentSessionID: "parent_session_123" as any,
      })

      const request: DelegatedTaskRequest = {
        workflowId: "wf_test_1",
        taskId: "task_dev_1",
        assignedAgent: Agent.ID.make("developer"),
        title: "Implement JWT token generator",
        description: "Write JWT token utility in src/auth/jwt.ts",
        context: "OpenForge Stack: Bun, TypeScript, Node.js",
        dependencies: [],
      }

      const response = await executor.execute(request)

      // Verifications:
      expect(response.status).toBe("completed")
      expect(response.output).toContain("Successfully implemented feature")
      expect(response.modifiedFiles).toEqual(["src/auth/jwt.ts"])

      // Child session verification
      expect(createdSessions.length).toBe(1)
      expect(createdSessions[0].agent).toBe("developer")
      expect(createdSessions[0].parentID).toBe("parent_session_123")
      expect(createdSessions[0].title).toBe("[OpenForge] Implement JWT token generator")

      // Prompt and execution verification
      expect(promptedSessions.length).toBe(1)
      expect(promptedSessions[0].text).toContain("### Task Instructions")
      expect(promptedSessions[0].text).toContain("Write JWT token utility")
      expect(resumedSessions).toContain(createdSessions[0].id)
    })

    test("handles child session execution failure cleanly and records error", async () => {
      const mockSessions: any = {
        create: () => Effect.fail(new Error("Database connection error inside session service")),
      }

      const executor = new SessionAgentExecutor({
        sessions: mockSessions,
      })

      const response = await executor.execute({
        workflowId: "wf_test_fail",
        taskId: "task_fail_1",
        assignedAgent: Agent.ID.make("developer"),
        title: "Failing task",
        description: "Should fail gracefully",
        context: "Context",
        dependencies: [],
      })

      expect(response.status).toBe("failed")
      expect(response.error).toContain("Database connection error")
      expect(response.output).toBe("")
    })
  })

  // =========================================================================
  // 2. RUNTIME INTEGRATION (COMMAND & TOOL ACCESS POINTS)
  // =========================================================================
  describe("2. Runtime Integration: Non-invasive Application Entry Points", () => {
    test("registers /orchestrate slash command accessible without any UI modification", async () => {
      const commands = new Map<string, any>()
      const mockCommandEditor = {
        add: (cmd: any) => commands.set(cmd.name, cmd),
      }

      const mockCtx: any = {
        agent: {
          transform: () => Effect.void,
        },
        command: {
          transform: (fn: any) => {
            fn(mockCommandEditor)
            return Effect.void
          },
        },
      }

      await Effect.runPromise(Effect.scoped(OpenForgePlugin.effect(mockCtx)))

      expect(commands.has("orchestrate")).toBe(true)
      const orchestrateCmd = commands.get("orchestrate")
      expect(orchestrateCmd.name).toBe("orchestrate")
      expect(orchestrateCmd.description).toContain("/orchestrate <goal>")

      // Test invoking with empty text fails with usage
      const failInvocation: any = {
        sessionID: "s1",
        prompt: { text: "   " },
        delivery: "realtime",
      }

      let errorCaught: any = null
      try {
        await Effect.runPromise(orchestrateCmd.execute(failInvocation))
      } catch (err) {
        errorCaught = err
      }
      expect(errorCaught).not.toBeNull()
      expect(String(errorCaught)).toContain("Usage: /orchestrate <goal description>")

      // Test invoking with valid goal prompts session
      const prompted: any[] = []
      const validCtx: any = {
        agent: {
          transform: () => Effect.void,
        },
        session: {
          prompt: (input: any) =>
            Effect.sync(() => {
              prompted.push(input)
            }),
        },
      }

      // Re-register with session capability
      const commandsWithSession = new Map<string, any>()
      await Effect.runPromise(
        Effect.scoped(
          OpenForgePlugin.effect({
            ...validCtx,
            command: {
              transform: (fn: any) => {
                fn({ add: (c: any) => commandsWithSession.set(c.name, c) })
                return Effect.void
              },
            },
          }),
        ),
      )

      await Effect.runPromise(
        commandsWithSession.get("orchestrate").execute({
          sessionID: "sess_42",
          prompt: { text: "Add OAuth2 authentication" },
          delivery: "realtime",
        }),
      )

      expect(prompted.length).toBe(1)
      expect(prompted[0].sessionID).toBe("sess_42")
      expect(prompted[0].text).toContain("Add OAuth2 authentication")
      expect(prompted[0].text).toContain('orchestrate" tool with action="start"')
    })

    test("registers 'orchestrate' tool with start, approve, reject, status, and cancel actions", async () => {
      const tools = new Map<string, any>()
      const mockToolEditor = {
        add: (t: any) => tools.set(t.name, t),
      }

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge_tool_test_"))
      try {
        const mockCtx: any = {
          agent: {
            transform: () => Effect.void,
          },
          location: {
            project: { directory: tmpDir },
          },
          session: {
            create: (input: any) =>
              Effect.sync(() => ({
                id: `sess_${Date.now()}`,
                ...input,
              })),
            prompt: () => Effect.void,
            messages: () =>
              Effect.sync(() => [
                {
                  type: "assistant",
                  content: [{ type: "text", text: "Architectural plan generated" }],
                },
              ]),
            diff: () => Effect.sync(() => []),
          },
          tool: {
            transform: (fn: any) => {
              fn(mockToolEditor)
              return Effect.void
            },
          },
        }

        await Effect.runPromise(Effect.scoped(OpenForgePlugin.effect(mockCtx)))

        expect(tools.has("orchestrate")).toBe(true)
        const tool = tools.get("orchestrate")

        // 1. Action: start
        const startResult: any = await Effect.runPromise(
          tool.execute({ action: "start", goal: "Build user profile API" }, { sessionID: "parent_s" }),
        )
        expect(startResult.output.status).toBe("awaiting_approval")
        expect(startResult.output.workflowId).toBeDefined()
        const workflowId = startResult.output.workflowId

        // 2. Action: status
        const statusResult: any = await Effect.runPromise(
          tool.execute({ action: "status", workflowId }, { sessionID: "parent_s" }),
        )
        expect(statusResult.output.status).toBe("awaiting_approval")

        // 3. Action: reject
        const rejectResult: any = await Effect.runPromise(
          tool.execute(
            { action: "reject", workflowId, feedback: "Need more granularity in database models" },
            { sessionID: "parent_s" },
          ),
        )
        expect(rejectResult.output.status).toBe("analyzing")

        // 4. Action: cancel
        const cancelResult: any = await Effect.runPromise(
          tool.execute({ action: "cancel", workflowId, feedback: "User changed mind" }, { sessionID: "parent_s" }),
        )
        expect(cancelResult.output.status).toBe("cancelled")
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })

  // =========================================================================
  // 3. WORKFLOW CANCELLATION TESTS ACROSS ALL STATES
  // =========================================================================
  describe("3. Workflow Cancellation Across Lifecycle States", () => {
    let tmpDir: string

    const setupOrchestrator = (executor?: AgentExecutor) => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge_cancel_test_"))
      const exec =
        executor ??
        ({
          execute: async (req: DelegatedTaskRequest) => ({
            workflowId: req.workflowId,
            taskId: req.taskId,
            assignedAgent: req.assignedAgent,
            status: "completed",
            output: "Output",
            startedAt: Date.now(),
            completedAt: Date.now(),
          }),
        } as AgentExecutor)

      return new OpenForgeOrchestrator({
        rootPath: tmpDir,
        executor: exec,
      })
    }

    test("cancelling while awaiting_approval marks workflow cancelled and halts progression", async () => {
      const orchestrator = setupOrchestrator()
      try {
        const record = await orchestrator.startWorkflow("Build microservice")
        expect(record.status).toBe("awaiting_approval")

        const cancelled = await orchestrator.cancelWorkflow(record.id, "Aborted during review")
        expect(cancelled.status).toBe("cancelled")
        expect(cancelled.cancellationReason).toBe("Aborted during review")

        // Further approve should throw
        let approveErr: any = null
        try {
          await orchestrator.approvePlan(record.id)
        } catch (err) {
          approveErr = err
        }
        expect(approveErr).not.toBeNull()
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    test("cancelling with pending tasks marks pending tasks as skipped", async () => {
      const orchestrator = setupOrchestrator()
      try {
        const record = await orchestrator.createWorkflow("Multi-task feature")
        const plan = createPlan({
          title: "Multi-task Plan",
          objective: "Goal",
          architectureOverview: "Overview",
          tasks: [
            {
              id: "task_1",
              title: "Task 1",
              description: "Desc",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: [],
              affectedFiles: ["a.ts"],
            },
            {
              id: "task_2",
              title: "Task 2",
              description: "Desc",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: ["task_1"],
              affectedFiles: ["b.ts"],
            },
          ],
        })

        await orchestrator.startArchitectAnalysis(record.id, plan)
        const cancelled = await orchestrator.cancelWorkflow(record.id, "Priorities shifted")

        expect(cancelled.status).toBe("cancelled")
        expect(cancelled.tasks.every((t) => t.status === "skipped")).toBe(true)
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    test("cancelling actively executing task invokes executor.cancel and interrupts child session", async () => {
      let cancelCalledForTaskId = ""
      const interruptedSessions: string[] = []

      const mockSessions: any = {
        create: () => Effect.sync(() => ({ id: "child_sess_active" })),
        prompt: () => Effect.void,
        interrupt: (input: any) =>
          Effect.sync(() => {
            interruptedSessions.push(input.sessionID)
          }),
        messages: () => Effect.sync(() => []),
        diff: () => Effect.sync(() => []),
      }

      const sessionExecutor = new SessionAgentExecutor({
        sessions: mockSessions,
      })

      // Wrap executor to observe cancellation
      const observedExecutor: AgentExecutor = {
        execute: async (req) => {
          return sessionExecutor.execute(req)
        },
        cancel: async (taskId) => {
          cancelCalledForTaskId = taskId
          return sessionExecutor.cancel(taskId)
        },
      }

      const orchestrator = setupOrchestrator(observedExecutor)
      try {
        let record = await orchestrator.createWorkflow("Cancel in flight")
        const plan = createPlan({
          title: "In Flight Plan",
          objective: "Cancel test",
          architectureOverview: "Arch",
          tasks: [
            {
              id: "task_inflight",
              title: "Active task",
              description: "Will be cancelled while running",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: [],
              affectedFiles: ["work.ts"],
            },
          ],
        })

        record = await orchestrator.startArchitectAnalysis(record.id, plan)

        // Simulate active session registered in executor and task marked in_progress
        ;(sessionExecutor as any).activeSessions.set("task_inflight", "child_sess_active")
        record = updateWorkflowTaskStatus(record, "task_inflight", "in_progress")
        await (orchestrator as any).persist(record)

        const cancelled = await orchestrator.cancelWorkflow(record.id, "Cancel running task")

        expect(cancelled.status).toBe("cancelled")
        expect(cancelCalledForTaskId).toBe("task_inflight")
        expect(interruptedSessions).toContain("child_sess_active")
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    test("cancelling when multiple parallel tasks are executing interrupts all active tasks", async () => {
      const cancelledTaskIds: string[] = []
      const interruptedSessionIds: string[] = []

      const mockSessions: any = {
        interrupt: (input: any) =>
          Effect.sync(() => {
            interruptedSessionIds.push(input.sessionID)
          }),
      }

      const sessionExecutor = new SessionAgentExecutor({
        sessions: mockSessions,
      })

      // Simulate 3 parallel tasks running in executor
      ;(sessionExecutor as any).activeSessions.set("task_parallel_1", "child_sess_1")
      ;(sessionExecutor as any).activeSessions.set("task_parallel_2", "child_sess_2")
      ;(sessionExecutor as any).activeSessions.set("task_parallel_3", "child_sess_3")

      const observedExecutor: AgentExecutor = {
        execute: async (req) => ({
          workflowId: req.workflowId,
          taskId: req.taskId,
          assignedAgent: req.assignedAgent,
          status: "completed",
          output: "ok",
          startedAt: Date.now(),
          completedAt: Date.now(),
        }),
        cancel: async (taskId) => {
          cancelledTaskIds.push(taskId)
          return sessionExecutor.cancel(taskId)
        },
      }

      const orchestrator = setupOrchestrator(observedExecutor)
      try {
        let record = await orchestrator.createWorkflow("Parallel cancel test")
        const plan = createPlan({
          title: "Parallel Tasks Plan",
          objective: "Parallel",
          architectureOverview: "Arch",
          tasks: [
            {
              id: "task_parallel_1",
              title: "Task 1",
              description: "Desc",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: [],
              affectedFiles: ["file1.ts"],
            },
            {
              id: "task_parallel_2",
              title: "Task 2",
              description: "Desc",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: [],
              affectedFiles: ["file2.ts"],
            },
            {
              id: "task_parallel_3",
              title: "Task 3",
              description: "Desc",
              assignedAgent: Agent.ID.make("developer"),
              dependencies: [],
              affectedFiles: ["file3.ts"],
            },
          ],
        })

        record = await orchestrator.startArchitectAnalysis(record.id, plan)

        // Mark all 3 tasks in_progress
        record = updateWorkflowTaskStatus(record, "task_parallel_1", "in_progress")
        record = updateWorkflowTaskStatus(record, "task_parallel_2", "in_progress")
        record = updateWorkflowTaskStatus(record, "task_parallel_3", "in_progress")
        await (orchestrator as any).persist(record)

        // Cancel workflow
        const cancelled = await orchestrator.cancelWorkflow(record.id, "Emergency stop")

        expect(cancelled.status).toBe("cancelled")
        // All active tasks received cancellation signal
        expect(cancelledTaskIds).toContain("task_parallel_1")
        expect(cancelledTaskIds).toContain("task_parallel_2")
        expect(cancelledTaskIds).toContain("task_parallel_3")
        // All sessions were interrupted
        expect(interruptedSessionIds).toContain("child_sess_1")
        expect(interruptedSessionIds).toContain("child_sess_2")
        expect(interruptedSessionIds).toContain("child_sess_3")
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })

  // =========================================================================
  // 4. PERMISSION BOUNDARIES & ENFORCEMENT VERIFICATION
  // =========================================================================
  describe("4. Permission Enforcement & Agent Boundary Verification", () => {
    test("Architect Agent is strictly forbidden from editing, writing, or patching files", () => {
      const architect = OPENFORGE_AGENTS.find((a) => a.id === "architect")
      expect(architect).toBeDefined()

      const deniedTools = architect!.permissions.filter((p) => p.effect === "deny").map((p) => p.action)

      // Must explicitly deny file modification
      expect(deniedTools).toContain("edit")
      expect(deniedTools).toContain("write")
      expect(deniedTools).toContain("patch")

      // Must NOT deny read, glob, or grep
      expect(deniedTools).not.toContain("read")
      expect(deniedTools).not.toContain("glob")
      expect(deniedTools).not.toContain("grep")
    })

    test("Code Reviewer Agent is strictly read-only: denies file edit/write and shell execution", () => {
      const reviewer = OPENFORGE_AGENTS.find((a) => a.id === "reviewer")
      expect(reviewer).toBeDefined()

      const deniedTools = reviewer!.permissions.filter((p) => p.effect === "deny").map((p) => p.action)

      // Strict read-only: deny edits AND shell
      expect(deniedTools).toContain("edit")
      expect(deniedTools).toContain("write")
      expect(deniedTools).toContain("patch")
      expect(deniedTools).toContain("shell")

      // Allows inspection tools
      const allowedTools = reviewer!.permissions.filter((p) => p.effect === "allow").map((p) => p.action)

      expect(allowedTools).toContain("read")
      expect(allowedTools).toContain("glob")
      expect(allowedTools).toContain("grep")
    })

    test("Developer Agent enforces mandatory safeguard on .env and secret files", () => {
      const developer = OPENFORGE_AGENTS.find((a) => a.id === "developer")
      expect(developer).toBeDefined()

      // Must protect sensitive files with 'ask' rule
      const askRules = developer!.permissions.filter((p) => p.effect === "ask")
      const protectedResources = askRules.map((p) => p.resource)

      expect(protectedResources).toContain("*.env")
      expect(protectedResources).toContain("*.env.*")
    })

    test("SessionAgentExecutor assigns the exact agent identity ensuring permission boundaries are preserved", async () => {
      const createdAgents: string[] = []

      const mockSessions: any = {
        create: (input: any) =>
          Effect.sync(() => {
            createdAgents.push(input.agent)
            return { id: `sess_${input.agent}` }
          }),
        prompt: () => Effect.void,
        messages: () => Effect.sync(() => []),
        diff: () => Effect.sync(() => []),
      }

      const executor = new SessionAgentExecutor({
        sessions: mockSessions,
      })

      // 1. Architect delegation
      await executor.execute({
        workflowId: "wf_p1",
        taskId: "t1",
        assignedAgent: Agent.ID.make("architect"),
        title: "Arch task",
        description: "Analyze",
        context: "ctx",
        dependencies: [],
      })

      // 2. Reviewer delegation
      await executor.execute({
        workflowId: "wf_p1",
        taskId: "t2",
        assignedAgent: Agent.ID.make("reviewer"),
        title: "Review task",
        description: "Review",
        context: "ctx",
        dependencies: [],
      })

      // 3. Developer delegation
      await executor.execute({
        workflowId: "wf_p1",
        taskId: "t3",
        assignedAgent: Agent.ID.make("developer"),
        title: "Dev task",
        description: "Develop",
        context: "ctx",
        dependencies: [],
      })

      // Verify that each child session was strictly bound to its assigned persona
      expect(createdAgents).toEqual(["architect", "reviewer", "developer"])
    })
  })

  // =========================================================================
  // 5. END-TO-END INTEGRATION TEST: ARCHITECT -> APPROVAL -> DEV -> TEST -> REVIEW
  // =========================================================================
  describe("5. End-to-End Collaborative Lifecycle Integration", () => {
    test("runs the complete collaborative lifecycle producing real structured records and final report", async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge_e2e_test_"))
      try {
        const executedStages: string[] = []
        const createdSessions: any[] = []

        // Real SessionAgentExecutor backed by controlled session responses
        const mockSessions: any = {
          create: (input: any) =>
            Effect.sync(() => {
              const session = { id: `e2e_${input.agent}_${Date.now()}`, ...input }
              createdSessions.push(session)
              return session
            }),
          prompt: (input: any) =>
            Effect.sync(() => {
              executedStages.push(input.sessionID)
            }),
          messages: (input: any) =>
            Effect.sync(() => {
              const sessionID = input.sessionID
              let text = "Task completed successfully."
              if (sessionID.includes("architect")) {
                text = "Architectural review complete: component separation and data contracts validated."
              } else if (sessionID.includes("developer")) {
                text = "Implemented auth middleware with JWT signature validation."
              } else if (sessionID.includes("tester")) {
                text = "Tests executed: 8 passed, 0 failed."
              } else if (sessionID.includes("reviewer")) {
                text = "Code review passed: clean structure, no security vulnerabilities detected."
              }
              return [
                {
                  type: "assistant",
                  content: [{ type: "text", text }],
                },
              ]
            }),
          diff: (input: any) =>
            Effect.sync(() => {
              if (input.sessionID.includes("developer")) {
                return [{ file: "src/auth/jwt-middleware.ts", additions: 60, deletions: 0 }]
              }
              return []
            }),
        }

        const executor = new SessionAgentExecutor({
          sessions: mockSessions,
        })

        const orchestrator = new OpenForgeOrchestrator({
          rootPath: tmpDir,
          executor,
        })

        // Stage 1 & 2: User Request + Architect Analysis
        const initialRecord = await orchestrator.startWorkflow("Build secure JWT authentication middleware")

        expect(initialRecord.status).toBe("awaiting_approval")
        expect(initialRecord.plan).toBeDefined()
        expect(initialRecord.tasks.length).toBeGreaterThan(0)
        expect(createdSessions.some((s) => s.agent === "architect")).toBe(true)

        // Stage 3: Explicit User Approval
        const approvedRecord = await orchestrator.approvePlan(initialRecord.id)

        // Workflow completes full lifecycle through Developer, Tester, Reviewer, and Final Report
        expect(approvedRecord.status).toBe("completed")
        expect(approvedRecord.finalReport).toBeDefined()

        const report = approvedRecord.finalReport!
        expect(report.totalTasks).toBe(approvedRecord.tasks.length)
        expect(report.completedTasks).toBe(approvedRecord.tasks.length)
        expect(report.failedTasks).toBe(0)
        expect(report.status).toBe("completed")
        expect(report.markdownSummary).toContain("# OpenForge Workflow Final Report")

        // Confirm all 5 specialized agent personas were engaged during the lifecycle
        const agentsInvolved = createdSessions.map((s) => s.agent)
        expect(agentsInvolved).toContain("architect")
        expect(agentsInvolved).toContain("developer")
        expect(agentsInvolved).toContain("tester")
        expect(agentsInvolved).toContain("reviewer")

        // Confirm results are persisted to disk in .openforge/workflows/
        const stored = await orchestrator.getWorkflowStatus(initialRecord.id)
        expect(stored).toBeDefined()
        expect(stored!.id).toBe(initialRecord.id)
        expect(stored!.status).toBe("completed")
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })
})
