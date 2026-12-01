import { Effect } from "effect"
import type { SessionExecution } from "../session/execution.js"
import type { Job } from "../job.js"
import type { SessionSchema } from "../session/schema.js"
import type { Location } from "../location.js"
import type { Model } from "@opencode/schema/model"
import { AbsolutePath } from "@opencode/schema/schema"
import type { AgentExecutor, DelegatedTaskRequest, DelegatedTaskResponse } from "./workflow-types.js"

export interface SessionAgentExecutorOptions {
  readonly sessions: any
  readonly execution?: SessionExecution.Interface | any
  readonly jobs?: Job.Interface | any
  readonly parentSessionID?: SessionSchema.ID
  readonly model?: Model.Ref
  readonly location?: Location.Ref
}

/**
 * Executes delegated tasks using real OpenForge sessions and the SessionExecution service.
 * Child sessions inherit the designated agent persona and its security ruleset.
 */
export class SessionAgentExecutor implements AgentExecutor {
  private readonly activeSessions: Map<string, SessionSchema.ID> = new Map()

  constructor(private readonly options: SessionAgentExecutorOptions) {}

  public async execute(request: DelegatedTaskRequest): Promise<DelegatedTaskResponse> {
    const startedAt = Date.now()
    const { sessions, execution, parentSessionID, model, location } = this.options

    try {
      // 1. Create a dedicated child session under the requested specialized agent
      const childSession: any = await Effect.runPromise(
        sessions.create(
          parentSessionID
            ? {
                parentID: parentSessionID,
                title: `[CodeForge] ${request.title}`,
                agent: request.assignedAgent,
                model,
              }
            : {
                location: location ?? { directory: AbsolutePath.make(process.cwd()) },
                title: `[CodeForge] ${request.title}`,
                agent: request.assignedAgent,
                model,
              },
        ),
      )

      this.activeSessions.set(request.taskId, childSession.id)

      // 2. Queue prompt with task context and instructions (avoiding duplicate task instructions if context already contains them)
      const promptText =
        request.context && request.context.includes(request.description)
          ? request.context
          : `${request.context}\n\n### Task Instructions\n${request.description}`
      await Effect.runPromise(
        sessions.prompt({
          sessionID: childSession.id,
          text: promptText,
          resume: execution ? false : true,
        }),
      )

      // 3. Resume session execution and await completion if execution service is available
      if (execution) {
        await Effect.runPromise(
          Effect.all([execution.resume(childSession.id), execution.awaitIdle(childSession.id)]) as Effect.Effect<
            any,
            any,
            never
          >,
        )
      }

      // 4. Collect real assistant message response
      let outputText = "Task completed without text output."
      if (typeof sessions.messages === "function") {
        try {
          const messages: any = await Effect.runPromise(sessions.messages({ sessionID: childSession.id }))
          const assistantMessages = Array.isArray(messages) ? messages.filter((m: any) => m.type === "assistant") : []
          const lastAssistant = assistantMessages[assistantMessages.length - 1]

          if (lastAssistant && Array.isArray(lastAssistant.content)) {
            const textParts = lastAssistant.content
              .filter((p: any) => p.type === "text")
              .map((p: any) => p.text)
              .filter(Boolean)
            if (textParts.length > 0) {
              outputText = textParts.join("\n\n")
            }
          }
        } catch {}
      }

      // 5. Collect modified files from session diff
      let modifiedFiles: string[] = []
      try {
        const diffs: any = await Effect.runPromise(sessions.diff({ sessionID: childSession.id }))
        if (Array.isArray(diffs)) {
          modifiedFiles = diffs.map((d: any) => d.file)
        }
      } catch {}

      const completedAt = Date.now()
      this.activeSessions.delete(request.taskId)

      return {
        workflowId: request.workflowId,
        taskId: request.taskId,
        assignedAgent: request.assignedAgent,
        status: "completed",
        output: outputText,
        modifiedFiles: modifiedFiles.length > 0 ? modifiedFiles : undefined,
        startedAt,
        completedAt,
      }
    } catch (error: any) {
      const completedAt = Date.now()
      this.activeSessions.delete(request.taskId)

      return {
        workflowId: request.workflowId,
        taskId: request.taskId,
        assignedAgent: request.assignedAgent,
        status: "failed",
        output: "",
        error: error?.message ?? String(error),
        startedAt,
        completedAt,
      }
    }
  }

  /**
   * Interrupts an executing task's session.
   */
  public async cancel(taskId: string): Promise<boolean> {
    const sessionID = this.activeSessions.get(taskId)
    if (!sessionID) return false

    try {
      if (this.options.sessions?.interrupt) {
        await Effect.runPromise(this.options.sessions.interrupt({ sessionID }))
      }
      if (this.options.execution) {
        await Effect.runPromise(this.options.execution.interrupt(sessionID))
      }
      if (this.options.jobs) {
        await Effect.runPromise(this.options.jobs.cancel(sessionID))
      }
      this.activeSessions.delete(taskId)
      return true
    } catch {
      return false
    }
  }

  public getActiveSessionID(taskId: string): SessionSchema.ID | undefined {
    return this.activeSessions.get(taskId)
  }
}
