import { randomUUID } from "node:crypto"
import { existsSync, realpathSync } from "node:fs"
import { dirname, isAbsolute, resolve, sep } from "node:path"
import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { redactSecrets } from "../lifecycle/process-supervisor.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawAgentInfo } from "../types.js"

function resolveCanonicalWithAncestor(targetPath: string): string {
  const abs = resolve(targetPath)
  if (existsSync(abs)) {
    return realpathSync(abs)
  }
  const missingSegments: string[] = []
  let current = abs
  while (!existsSync(current)) {
    const parent = dirname(current)
    if (parent === current) break
    missingSegments.unshift(current.slice(parent.length).replace(/^[\\/]+/, ""))
    current = parent
  }
  const base = existsSync(current) ? realpathSync(current) : current
  return resolve(base, ...missingSegments)
}

function isWithinRoot(candidate: string, root: string): boolean {
  const normCand = candidate.endsWith(sep) ? candidate : candidate
  const normRoot = root.endsWith(sep) ? root.slice(0, -1) : root
  return normCand === normRoot || normCand.startsWith(normRoot + sep)
}

export function assertSafeWorkspacePath(
  workspace?: string,
  options?: { allowedRoots?: readonly string[] },
): string | undefined {
  if (workspace === undefined) return undefined
  const trimmed = workspace.trim()
  if (!trimmed) return undefined
  if (trimmed.includes("\0")) {
    throw new Error("Workspace path contains invalid null byte")
  }
  if (/^(\\\\|\/\/)/.test(trimmed)) {
    throw new Error("UNC network workspace paths are not allowed")
  }
  if (/^[A-Za-z]:(?![\\/])/.test(trimmed)) {
    throw new Error("Drive-relative Windows workspace paths are not allowed")
  }
  const segments = trimmed.split(/[\\/]+/)
  if (segments.includes("..")) {
    throw new Error("Workspace path traversal ('..') is not allowed")
  }
  const canonical = isAbsolute(trimmed) ? resolveCanonicalWithAncestor(trimmed) : resolveCanonicalWithAncestor(trimmed)
  if (options?.allowedRoots && options.allowedRoots.length > 0) {
    const canonicalRoots = options.allowedRoots.map((r) => resolveCanonicalWithAncestor(r))
    if (!canonicalRoots.some((root) => isWithinRoot(canonical, root))) {
      throw new Error("Workspace path resolves outside allowed workspace roots")
    }
  }
  return canonical
}

export class OpenClawAgentBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  async listAgents(): Promise<readonly OpenClawAgentInfo[]> {
    const res = await this.gateway.rpc<{
      defaultId?: string
      agents?: Array<Record<string, unknown>>
    }>("agents.list", {})
    const defaultId = typeof res?.defaultId === "string" ? res.defaultId : "main"
    const raw = Array.isArray(res?.agents) ? res.agents : []
    return raw.map((a) => {
      const id = String(a.id ?? a.agentId ?? "main")
      const identity = (a.identity && typeof a.identity === "object" ? a.identity : undefined) as
        | Record<string, unknown>
        | undefined
      return {
        id,
        name: String(a.name ?? identity?.name ?? a.displayName ?? id),
        isDefault: id === defaultId,
        model: typeof a.model === "string" ? a.model : undefined,
        workspace: typeof a.workspace === "string" ? a.workspace : undefined,
        emoji: typeof identity?.emoji === "string" ? identity.emoji : undefined,
        status: (a.status as OpenClawAgentInfo["status"]) ?? "idle",
        skills: Array.isArray(a.skills) ? a.skills.map(String) : undefined,
        channelBindings: Array.isArray(a.channelBindings) ? a.channelBindings.map(String) : undefined,
      }
    })
  }

  async getAgent(agentId: string): Promise<OpenClawAgentInfo> {
    const id = agentId.trim()
    if (!id) throw new Error("agentId is required")
    const agents = await this.listAgents()
    const found = agents.find((a) => a.id === id)
    if (!found) throw new Error(`Agent "${id}" not found`)
    return found
  }

  async createAgent(input: {
    name: string
    workspace?: string
    model?: string
    emoji?: string
    avatar?: string
  }): Promise<OpenClawAgentInfo> {
    const name = input.name.trim()
    if (!name || name.length > 120) {
      throw new Error("Agent name must be 1–120 characters")
    }
    const workspace = assertSafeWorkspacePath(input.workspace)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: name,
      action: "openclaw:agent.execute",
    })
    try {
      const res = await this.gateway.rpc<Record<string, unknown>>("agents.create", {
        name,
        ...(workspace ? { workspace } : {}),
        ...(input.model?.trim() ? { model: input.model.trim() } : {}),
        ...(input.emoji?.trim() ? { emoji: input.emoji.trim() } : {}),
        ...(input.avatar?.trim() ? { avatar: input.avatar.trim() } : {}),
      })
      return {
        id: String(res?.agentId ?? res?.id ?? name),
        name: String(res?.name ?? name),
        isDefault: false,
        model: input.model?.trim() || undefined,
        workspace: typeof res?.workspace === "string" ? res.workspace : workspace,
        emoji: input.emoji?.trim() || undefined,
        status: "idle",
      }
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async updateAgent(
    agentId: string,
    patch: { name?: string; workspace?: string; model?: string | null; emoji?: string; avatar?: string },
  ): Promise<void> {
    const id = agentId.trim()
    if (!id) throw new Error("agentId is required")
    if (patch.name !== undefined && (!patch.name.trim() || patch.name.trim().length > 120)) {
      throw new Error("Agent name must be 1–120 characters")
    }
    const workspace = assertSafeWorkspacePath(patch.workspace)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: id,
      action: "openclaw:agent.execute",
    })
    try {
      await this.gateway.rpc("agents.update", {
        agentId: id,
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(workspace !== undefined ? { workspace } : {}),
        ...(patch.model !== undefined ? { model: patch.model } : {}),
        ...(patch.emoji !== undefined ? { emoji: patch.emoji } : {}),
        ...(patch.avatar !== undefined ? { avatar: patch.avatar } : {}),
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async deleteAgent(agentId: string, options?: { deleteFiles?: boolean }): Promise<void> {
    const id = agentId.trim()
    if (!id) throw new Error("agentId is required")
    if (id === "main") {
      throw new Error('Default agent "main" cannot be deleted')
    }
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: id,
      action: "openclaw:agent.execute",
    })
    try {
      await this.gateway.rpc("agents.delete", {
        agentId: id,
        deleteFiles: options?.deleteFiles ?? false,
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async sendChat(input: {
    sessionKey: string
    message: string
    agentId?: string
    model?: string
    idempotencyKey?: string
  }): Promise<unknown> {
    if (!input.sessionKey.trim()) throw new Error("sessionKey is required")
    if (!input.message.trim()) throw new Error("message is required")
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: input.agentId ?? "main",
      action: "openclaw:agent.execute",
    })
    try {
      return await this.gateway.rpc("chat.send", {
        ...input,
        idempotencyKey: input.idempotencyKey ?? randomUUID(),
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async abortChat(sessionKey: string, runId?: string): Promise<void> {
    try {
      await this.gateway.rpc("chat.abort", { sessionKey, ...(runId ? { runId } : {}) })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async getHistory(sessionKey: string, limit = 50): Promise<unknown[]> {
    try {
      const res = await this.gateway.rpc<{ messages?: unknown[] }>("chat.history", { sessionKey, limit })
      return Array.isArray(res?.messages) ? res.messages : []
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }
}
