import { OpenClawChannelBridge } from "./channel-bridge/channel-bridge.js"
import { CrossEnginePermissionBroker } from "./permission-bridge/permission-broker.js"
import { OpenClawSessionBridge } from "./session-bridge/session-bridge.js"
import type { CodingDelegationRequest, CodingDelegationResult } from "./types.js"

export type CodeForgeCodingExecutor = (input: {
  sessionId?: string
  workspaceDir: string
  prompt: string
  model?: string
  onProgress?: (chunk: string) => void
  signal?: AbortSignal
}) => Promise<{ sessionId: string; summary: string }>

/**
 * Coordinates Unified Mode workflows:
 * e.g. Telegram -> OpenClaw Gateway -> PermissionBroker -> CodeForge Coding Session -> Streamed Progress -> Channel.
 */
export class UnifiedModeOrchestrator {
  private executor: CodeForgeCodingExecutor | null = null
  private activeDelegations = new Map<string, AbortController>()
  private sessionLocks = new Map<string, Promise<unknown>>()
  private history: CodingDelegationResult[] = []

  constructor(
    private readonly sessions: OpenClawSessionBridge,
    private readonly channels: OpenClawChannelBridge,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  registerCodingExecutor(executor: CodeForgeCodingExecutor): void {
    this.executor = executor
  }

  hydrateDelegations(items: readonly CodingDelegationResult[]): void {
    if (this.history.length === 0 && items.length > 0) {
      this.history = [...items]
    }
  }

  listDelegations(): readonly CodingDelegationResult[] {
    return this.history
  }

  cancelDelegation(requestId: string): boolean {
    const controller = this.activeDelegations.get(requestId)
    if (!controller) return false
    controller.abort()
    return true
  }

  async delegateCodingTask(
    request: CodingDelegationRequest,
    executorOverride?: CodeForgeCodingExecutor,
  ): Promise<CodingDelegationResult> {
    const prev = this.sessionLocks.get(request.openclawSessionKey) ?? Promise.resolve()
    const current = prev.then(
      () => this.runDelegation(request, executorOverride),
      () => this.runDelegation(request, executorOverride),
    )
    this.sessionLocks.set(request.openclawSessionKey, current)
    try {
      return await current
    } finally {
      if (this.sessionLocks.get(request.openclawSessionKey) === current) {
        this.sessionLocks.delete(request.openclawSessionKey)
      }
    }
  }

  private async runDelegation(
    request: CodingDelegationRequest,
    executorOverride?: CodeForgeCodingExecutor,
  ): Promise<CodingDelegationResult> {
    const start = Date.now()
    const evalResult = this.broker.evaluate({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: request.openclawAgentId,
      action: "codeforge:delegate_coding",
      sessionId: request.openclawSessionKey,
    })

    if (!evalResult.allowed) {
      const denied: CodingDelegationResult = {
        requestId: request.requestId,
        codeforgeSessionId: "",
        status: "denied",
        summary: `Delegation denied: ${evalResult.reason}`,
        error: evalResult.reason,
        durationMs: Date.now() - start,
      }
      this.history.push(denied)
      return denied
    }

    const activeExecutor = executorOverride ?? this.executor
    if (!activeExecutor) {
      const failed: CodingDelegationResult = {
        requestId: request.requestId,
        codeforgeSessionId: "",
        status: "failed",
        summary: "CodeForge coding executor is not attached",
        error: "CodeForge coding executor unavailable",
        durationMs: Date.now() - start,
      }
      this.history.push(failed)
      return failed
    }

    const existingLink = this.sessions.getByOpenClawKey(request.openclawSessionKey)
    const controller = new AbortController()
    this.activeDelegations.set(request.requestId, controller)

    try {
      const result = await activeExecutor({
        sessionId: existingLink?.codeforgeSessionId,
        workspaceDir: request.workspaceDir,
        prompt: request.prompt,
        model: request.model,
        signal: controller.signal,
      })

      this.sessions.linkSession({
        openclawSessionKey: request.openclawSessionKey,
        codeforgeSessionId: result.sessionId,
        channel: request.channel,
        peerId: request.peerId,
        agentId: request.openclawAgentId,
      })
      this.sessions.updateStatus(request.openclawSessionKey, "completed")

      if (request.channel && request.peerId) {
        const sendEval = this.broker.evaluate({
          sourceEngine: "codeforge",
          targetEngine: "openclaw",
          subjectType: "channel",
          subjectId: request.channel,
          action: "openclaw:channel.send",
        })
        if (sendEval.allowed) {
          await this.channels
            .sendMessage({
              channel: request.channel,
              target: request.peerId,
              message: result.summary,
            })
            .catch(() => undefined)
        }
      }

      const completed: CodingDelegationResult = {
        requestId: request.requestId,
        codeforgeSessionId: result.sessionId,
        status: "completed",
        summary: result.summary,
        durationMs: Date.now() - start,
      }
      this.history.push(completed)
      return completed
    } catch (err) {
      const cancelled = controller.signal.aborted
      this.sessions.updateStatus(request.openclawSessionKey, "failed")
      const failed: CodingDelegationResult = {
        requestId: request.requestId,
        codeforgeSessionId: existingLink?.codeforgeSessionId ?? "",
        status: cancelled ? "cancelled" : "failed",
        summary: err instanceof Error ? err.message : String(err),
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - start,
      }
      this.history.push(failed)
      return failed
    } finally {
      this.activeDelegations.delete(request.requestId)
    }
  }
}
