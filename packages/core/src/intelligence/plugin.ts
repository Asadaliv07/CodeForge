export * as OpenForgeIntelligencePlugin from "./plugin.js"

import { ToolFailure } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { OPENFORGE_AGENTS } from "./agent-definitions.js"
import { OpenForgeOrchestrator } from "./orchestrator.js"
import { SessionAgentExecutor } from "./session-executor.js"
import type { WorkflowTask } from "./workflow-types.js"
import { Database } from "../database/database.js"
import { RetrievalEngine } from "../context/retrieval/retrieval-engine.js"
import { getProjectIdForRoot } from "../context/persistence/incremental-indexer.js"

export const OrchestrateToolInput = Schema.Struct({
  action: Schema.Literals(["start", "approve", "reject", "status", "cancel"]).annotate({
    description:
      "Action to perform: 'start' (create workflow & run Architect analysis), 'approve' (execute tasks with Developer, Tester, Reviewer), 'reject' (reject plan with feedback), 'status' (get current workflow progress), 'cancel' (cancel active workflow)",
  }),
  goal: Schema.optional(Schema.String).annotate({
    description: "Development goal description (required when action is 'start')",
  }),
  workflowId: Schema.optional(Schema.String).annotate({
    description: "The unique workflow ID (required for 'approve', 'reject', 'status', 'cancel')",
  }),
  feedback: Schema.optional(Schema.String).annotate({
    description: "Optional feedback for rejection or reason for cancellation",
  }),
})

export const OrchestrateToolOutput = Schema.Struct({
  workflowId: Schema.String,
  status: Schema.String,
  message: Schema.String,
  details: Schema.optional(Schema.Unknown),
})

export const Plugin = define({
  id: "openforge.intelligence",
  effect: Effect.fn(function* (ctx) {
    // 1. Register specialized OpenForge agent personas
    if (ctx.agent?.transform) {
      yield* ctx.agent.transform((editor) => {
        for (const def of OPENFORGE_AGENTS) {
          editor.update(def.id, (item) => {
            item.name = def.name
            item.description = def.description
            item.system = def.system
            item.mode = def.mode
            item.permissions = [...def.permissions]
          })
        }
      })
    }

    // 2. Register /orchestrate slash command (accessible from existing chat composer without UI changes)
    if (ctx.command?.transform) {
      yield* ctx.command.transform((editor) => {
        editor.add({
          name: "orchestrate",
          description: "Orchestrate multi-agent development: /orchestrate <goal>",
          execute: (input) =>
            Effect.gen(function* () {
              const goal = input.prompt.text.trim()
              if (!goal) {
                return yield* Effect.fail(
                  new Error(
                    "Usage: /orchestrate <goal description>\nExample: /orchestrate Build authentication with JWT tokens",
                  ),
                )
              }

              yield* ctx.session.prompt({
                ...input.prompt,
                sessionID: input.sessionID,
                text: `User initiated CodeForge multi-agent orchestration for goal:\n"${goal}"\n\nPlease initialize the workflow by calling the "orchestrate" tool with action="start" and goal="${goal}". Present the generated architectural plan to the user for review.`,
                delivery: input.delivery,
              })
            }),
        })
      })
    }

    // 3. Register orchestrate tool (for automated multi-agent coordination)
    const dbOption = yield* Effect.serviceOption(Database.Service)
    if (ctx.tool?.transform) {
      yield* ctx.tool.transform((editor) => {
        editor.add({
          name: "orchestrate",
          description:
            "CodeForge Multi-Agent Orchestrator: Coordinates specialized agents (Architect, Developer, Debugger, Reviewer, Tester) across a structured, permission-aware development lifecycle.",
          options: { codemode: false },
          input: OrchestrateToolInput,
          output: OrchestrateToolOutput,
          execute: (input, context) =>
            Effect.tryPromise({
              try: async () => {
                const rootPath = ctx.location.project.directory
                const executor = new SessionAgentExecutor({
                  sessions: ctx.session,
                  parentSessionID: context.sessionID,
                })
                const retrievalEngine = dbOption._tag === "Some" ? new RetrievalEngine(dbOption.value.db) : undefined
                const projectId = getProjectIdForRoot(rootPath)
                const orchestrator = new OpenForgeOrchestrator({
                  rootPath,
                  executor,
                  retrievalEngine,
                  projectId,
                })

                switch (input.action) {
                  case "start": {
                    if (!input.goal || input.goal.trim() === "") {
                      throw new Error("Parameter 'goal' is required for action 'start'")
                    }
                    const record = await orchestrator.startWorkflow(input.goal.trim())
                    return {
                      output: {
                        workflowId: record.id,
                        status: record.status,
                        message: "Architect analysis complete. Plan created and awaiting approval.",
                        details: {
                          plan: record.plan,
                          taskCount: record.tasks.length,
                        },
                      },
                      content: `### OpenForge Workflow Created: ${record.id}\n**Status:** ${record.status}\n**Goal:** ${record.userRequest}\n\n#### Architectural Plan\n${record.plan?.architectureOverview ?? "No architecture overview provided."}\n\n**Tasks (${record.tasks.length}):**\n${record.tasks.map((t: WorkflowTask, idx: number) => `${idx + 1}. [${t.assignedAgent}] ${t.title}`).join("\n")}\n\n*To execute this plan, call \`orchestrate\` with action="approve" and workflowId="${record.id}".*`,
                    }
                  }

                  case "approve": {
                    if (!input.workflowId) {
                      throw new Error("Parameter 'workflowId' is required for action 'approve'")
                    }
                    const record = await orchestrator.approvePlan(input.workflowId)
                    const latestReview = record.reviews[record.reviews.length - 1]
                    const totalTests = record.testResults.reduce((acc, t) => acc + t.passed + t.failed, 0)
                    const passedTests = record.testResults.reduce((acc, t) => acc + t.passed, 0)
                    return {
                      output: {
                        workflowId: record.id,
                        status: record.status,
                        message: `Workflow completed with status: ${record.status}`,
                        details: {
                          report: record.finalReport,
                        },
                      },
                      content: `### OpenForge Workflow ${record.id}: Execution Complete\n**Final Status:** ${record.status}\n\n${record.finalReport?.markdownSummary ?? "Execution finished."}\n\n**Tasks Executed:** ${record.tasks.length}\n**Tests:** ${passedTests}/${totalTests} passed\n**Review:** ${latestReview?.verdict ?? "N/A"}`,
                    }
                  }

                  case "reject": {
                    if (!input.workflowId) {
                      throw new Error("Parameter 'workflowId' is required for action 'reject'")
                    }
                    const record = await orchestrator.rejectPlan(input.workflowId, input.feedback)
                    return {
                      output: {
                        workflowId: record.id,
                        status: record.status,
                        message: "Workflow plan rejected.",
                        details: {
                          revisionFeedback: record.revisionFeedback,
                        },
                      },
                      content: `Workflow ${record.id} plan was rejected. Feedback recorded: "${input.feedback ?? "No specific feedback provided."}"`,
                    }
                  }

                  case "status": {
                    if (!input.workflowId) {
                      throw new Error("Parameter 'workflowId' is required for action 'status'")
                    }
                    const record = await orchestrator.getWorkflowStatus(input.workflowId)
                    if (!record) {
                      throw new Error(`Workflow "${input.workflowId}" not found`)
                    }
                    return {
                      output: {
                        workflowId: record.id,
                        status: record.status,
                        message: `Current status: ${record.status}`,
                        details: {
                          tasks: record.tasks,
                        },
                      },
                      content: `### Workflow Status: ${record.id}\n**Status:** ${record.status}\n**Tasks:** ${record.tasks.filter((t: WorkflowTask) => t.status === "completed").length}/${record.tasks.length} completed`,
                    }
                  }

                  case "cancel": {
                    if (!input.workflowId) {
                      throw new Error("Parameter 'workflowId' is required for action 'cancel'")
                    }
                    const reason = input.feedback ?? "Cancelled by user"
                    const record = await orchestrator.cancelWorkflow(input.workflowId, reason)
                    return {
                      output: {
                        workflowId: record.id,
                        status: record.status,
                        message: `Workflow cancelled: ${reason}`,
                      },
                      content: `Workflow ${record.id} has been cancelled. Reason: ${reason}`,
                    }
                  }

                  default:
                    throw new Error(`Unknown action: ${(input as any).action}`)
                }
              },
              catch: (error: any) =>
                new ToolFailure({
                  message: `OpenForge orchestration failed: ${error?.message ?? String(error)}`,
                }),
            }),
        })
      })
    }
  }),
})
