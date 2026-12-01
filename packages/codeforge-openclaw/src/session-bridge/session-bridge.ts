import { randomUUID } from "node:crypto"
import type { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { redactSecrets } from "../lifecycle/process-supervisor.js"
import type { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawSessionLink } from "../types.js"

export type SessionSyncState = "synced" | "upstream_only" | "local_only"

export interface OpenClawGatewaySession {
  readonly key: string
  readonly agentId?: string
  readonly displayName?: string
  readonly label?: string
  readonly model?: string
  readonly updatedAt?: number
  readonly sessionId?: string
  readonly syncState: SessionSyncState
}

export interface SessionReconciliationReport {
  readonly checkedAt: number
  readonly synced: readonly string[]
  readonly upstreamOnly: readonly string[]
  readonly localOnly: readonly string[]
  readonly agentMismatches: readonly { key: string; localAgentId?: string; upstreamAgentId?: string }[]
  readonly adoptedCount: number
}

export function validateSessionKey(key: string): string {
  const trimmed = key.trim()
  if (!trimmed || trimmed.length > 200) {
    throw new Error("Session key must be 1–200 characters")
  }
  if (trimmed.includes("\0") || /\s/.test(trimmed)) {
    throw new Error("Session key contains invalid whitespace or null byte")
  }
  if (trimmed.split(/[\\/]+/).includes("..")) {
    throw new Error("Session key path traversal ('..') is not allowed")
  }
  return trimmed
}

/**
 * Maintains bidirectional association between OpenClaw session keys and CodeForge coding session IDs,
 * and synchronizes session lifecycle with the OpenClaw Gateway (`sessions.*`).
 */
export class OpenClawSessionBridge {
  private linksByKey = new Map<string, OpenClawSessionLink>()
  private inFlightCreates = new Map<string, Promise<{ key: string; agentId?: string; link: OpenClawSessionLink }>>()

  constructor(
    private readonly gateway?: OpenClawGatewayManager,
    private readonly broker?: CrossEnginePermissionBroker,
  ) {}

  private requireGateway(): OpenClawGatewayManager {
    if (!this.gateway) throw new Error("OpenClaw Gateway manager is not attached to SessionBridge")
    return this.gateway
  }

  private assertAuthorized(subjectId: string, sessionId?: string): void {
    this.broker?.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId,
      action: "openclaw:agent.execute",
      sessionId,
    })
  }

  linkSession(input: {
    openclawSessionKey: string
    codeforgeSessionId: string
    channel?: string
    peerId?: string
    agentId?: string
  }): OpenClawSessionLink {
    const now = Date.now()
    const existing = this.linksByKey.get(input.openclawSessionKey)
    const link: OpenClawSessionLink = {
      id: existing?.id ?? randomUUID(),
      openclawSessionKey: input.openclawSessionKey,
      codeforgeSessionId: input.codeforgeSessionId,
      channel: input.channel ?? existing?.channel,
      peerId: input.peerId ?? existing?.peerId,
      agentId: input.agentId ?? existing?.agentId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      status: "active",
    }
    this.linksByKey.set(input.openclawSessionKey, link)
    return link
  }

  updateStatus(openclawSessionKey: string, status: OpenClawSessionLink["status"]): OpenClawSessionLink | undefined {
    const existing = this.linksByKey.get(openclawSessionKey)
    if (!existing) return undefined
    const updated: OpenClawSessionLink = {
      ...existing,
      status,
      updatedAt: Date.now(),
    }
    this.linksByKey.set(openclawSessionKey, updated)
    return updated
  }

  getByOpenClawKey(openclawSessionKey: string): OpenClawSessionLink | undefined {
    return this.linksByKey.get(openclawSessionKey)
  }

  hydrate(links: readonly OpenClawSessionLink[]): void {
    for (const link of links) {
      this.linksByKey.set(link.openclawSessionKey, link)
    }
  }

  listLinks(): readonly OpenClawSessionLink[] {
    return Array.from(this.linksByKey.values())
  }

  async listGatewaySessions(): Promise<readonly OpenClawGatewaySession[]> {
    const gw = this.requireGateway()
    try {
      const res = await gw.rpc<{ sessions?: Array<Record<string, unknown>> }>("sessions.list", {})
      const raw = Array.isArray(res?.sessions) ? res.sessions : []
      return raw.map((s) => {
        const key = String(s.key ?? "")
        const linked = this.linksByKey.has(key)
        return {
          key,
          ...(typeof s.agentId === "string" ? { agentId: s.agentId } : {}),
          ...(typeof s.displayName === "string" ? { displayName: s.displayName } : {}),
          ...(typeof s.label === "string" ? { label: s.label } : {}),
          ...(typeof s.model === "string" ? { model: s.model } : {}),
          ...(typeof s.updatedAt === "number" ? { updatedAt: s.updatedAt } : {}),
          ...(typeof s.sessionId === "string" ? { sessionId: s.sessionId } : {}),
          syncState: linked ? ("synced" as const) : ("upstream_only" as const),
        }
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async createGatewaySession(input: {
    key?: string
    agentId?: string
    label?: string
    displayName?: string
    idempotencyKey?: string
    codeforgeSessionId?: string
  }): Promise<{ key: string; agentId?: string; link: OpenClawSessionLink }> {
    const gw = this.requireGateway()
    const key = input.key !== undefined ? validateSessionKey(input.key) : undefined
    const agentId = input.agentId?.trim() || "main"
    this.assertAuthorized(agentId, key)

    const dedupeKey = input.idempotencyKey ?? key
    if (dedupeKey) {
      const existingInFlight = this.inFlightCreates.get(dedupeKey)
      if (existingInFlight) return existingInFlight
    }

    const idempotencyKey = input.idempotencyKey ?? randomUUID()
    const run = (async () => {
      try {
        const res = await gw.rpc<Record<string, unknown>>("sessions.create", {
          ...(key ? { key } : {}),
          agentId,
          idempotencyKey,
          ...(input.label?.trim() ? { label: input.label.trim() } : {}),
          ...(input.displayName?.trim() ? { displayName: input.displayName.trim() } : {}),
        })
        const resolvedKey = String(res?.key ?? key ?? `agent:${agentId}:${randomUUID().slice(0, 8)}`)
        const existingLink = this.linksByKey.get(resolvedKey)
        const link = this.linkSession({
          openclawSessionKey: resolvedKey,
          codeforgeSessionId: existingLink?.codeforgeSessionId ?? input.codeforgeSessionId ?? `oc:${resolvedKey}`,
          agentId: existingLink?.agentId ?? agentId,
        })
        return { key: resolvedKey, agentId: link.agentId, link }
      } catch (err) {
        throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
      }
    })()

    if (dedupeKey) {
      this.inFlightCreates.set(dedupeKey, run)
      try {
        return await run
      } finally {
        this.inFlightCreates.delete(dedupeKey)
      }
    }
    return run
  }

  async patchGatewaySession(input: {
    key: string
    agentId?: string
    label?: string | null
    model?: string | null
  }): Promise<void> {
    const gw = this.requireGateway()
    const key = validateSessionKey(input.key)
    const existing = this.linksByKey.get(key)
    const agentId = input.agentId?.trim() || existing?.agentId || "main"
    this.assertAuthorized(agentId, key)
    try {
      await gw.rpc("sessions.patch", {
        key,
        ...(input.agentId !== undefined ? { agentId: input.agentId } : {}),
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.model !== undefined ? { model: input.model } : {}),
      })
      if (existing && input.agentId) {
        this.linksByKey.set(key, { ...existing, agentId: input.agentId, updatedAt: Date.now() })
      }
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async resetGatewaySession(input: {
    key: string
    agentId?: string
    reason?: "reset" | "new"
  }): Promise<void> {
    const gw = this.requireGateway()
    const key = validateSessionKey(input.key)
    const existing = this.linksByKey.get(key)
    const agentId = input.agentId?.trim() || existing?.agentId || "main"
    this.assertAuthorized(agentId, key)
    try {
      await gw.rpc("sessions.reset", {
        key,
        ...(input.agentId ? { agentId: input.agentId } : {}),
        reason: input.reason ?? "reset",
      })
      if (existing) {
        this.linksByKey.set(key, { ...existing, status: "active", updatedAt: Date.now() })
      }
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async deleteGatewaySession(input: {
    key: string
    agentId?: string
    deleteTranscript?: boolean
  }): Promise<{ deletedUpstream: boolean; deletedLocal: boolean; alreadyMissing: boolean }> {
    const gw = this.requireGateway()
    const key = validateSessionKey(input.key)
    const existing = this.linksByKey.get(key)
    const agentId = input.agentId?.trim() || existing?.agentId || "main"
    this.assertAuthorized(agentId, key)
    try {
      const res = await gw.rpc<{ deleted?: boolean }>("sessions.delete", {
        key,
        ...(input.agentId ? { agentId: input.agentId } : {}),
        deleteTranscript: input.deleteTranscript ?? false,
      })
      const deletedLocal = this.linksByKey.delete(key)
      const deletedUpstream = res?.deleted !== false
      return { deletedUpstream, deletedLocal, alreadyMissing: res?.deleted === false }
    } catch (err) {
      if (existing) {
        this.linksByKey.set(key, { ...existing, status: "failed", updatedAt: Date.now() })
      }
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async reconcile(options?: { adoptUpstream?: boolean }): Promise<SessionReconciliationReport> {
    const gwSessions = await this.listGatewaySessions()
    const gwKeys = new Set(gwSessions.map((s) => s.key))
    const synced: string[] = []
    const upstreamOnly: string[] = []
    const localOnly: string[] = []
    const agentMismatches: Array<{ key: string; localAgentId?: string; upstreamAgentId?: string }> = []
    let adoptedCount = 0

    for (const s of gwSessions) {
      const local = this.linksByKey.get(s.key)
      if (local) {
        synced.push(s.key)
        if (local.agentId && s.agentId && local.agentId !== s.agentId) {
          agentMismatches.push({ key: s.key, localAgentId: local.agentId, upstreamAgentId: s.agentId })
        }
      } else {
        upstreamOnly.push(s.key)
        if (options?.adoptUpstream) {
          this.linkSession({
            openclawSessionKey: s.key,
            codeforgeSessionId: `oc:${s.key}`,
            agentId: s.agentId,
          })
          adoptedCount += 1
        }
      }
    }

    for (const key of this.linksByKey.keys()) {
      if (!gwKeys.has(key)) {
        localOnly.push(key)
      }
    }

    return {
      checkedAt: Date.now(),
      synced,
      upstreamOnly,
      localOnly,
      agentMismatches,
      adoptedCount,
    }
  }
}
