import { randomUUID } from "node:crypto"
import type {
  CrossEngineAction,
  CrossEngineAuditEntry,
  PendingPermissionRequest,
  PermissionDecision,
  PermissionGrant,
  PermissionScope,
} from "../types.js"

export interface PermissionPolicySnapshot {
  readonly profile: "strict" | "balanced" | "autonomous" | "custom"
  readonly paused: boolean
  readonly lockdown: boolean
}

const DEFAULT_POLICY_BY_PROFILE: Record<
  Exclude<PermissionPolicySnapshot["profile"], "custom">,
  Record<CrossEngineAction, PermissionDecision>
> = {
  strict: {
    "openclaw:gateway.manage": "ask",
    "openclaw:agent.execute": "ask",
    "openclaw:channel.send": "ask",
    "openclaw:channel.manage": "ask",
    "openclaw:memory.read": "ask",
    "openclaw:memory.write": "deny",
    "openclaw:skill.manage": "ask",
    "openclaw:plugin.manage": "deny",
    "openclaw:cron.manage": "ask",
    "openclaw:browser.use": "ask",
    "openclaw:device.invoke": "deny",
    "codeforge:delegate_coding": "ask",
    "codeforge:file.read": "ask",
    "codeforge:file.write": "deny",
    "codeforge:terminal.exec": "deny",
    "codeforge:session.inspect": "ask",
  },
  balanced: {
    "openclaw:gateway.manage": "allow",
    "openclaw:agent.execute": "allow",
    "openclaw:channel.send": "ask",
    "openclaw:channel.manage": "ask",
    "openclaw:memory.read": "allow",
    "openclaw:memory.write": "ask",
    "openclaw:skill.manage": "ask",
    "openclaw:plugin.manage": "ask",
    "openclaw:cron.manage": "ask",
    "openclaw:browser.use": "ask",
    "openclaw:device.invoke": "ask",
    "codeforge:delegate_coding": "allow",
    "codeforge:file.read": "allow",
    "codeforge:file.write": "ask",
    "codeforge:terminal.exec": "ask",
    "codeforge:session.inspect": "allow",
  },
  autonomous: {
    "openclaw:gateway.manage": "allow",
    "openclaw:agent.execute": "allow",
    "openclaw:channel.send": "allow",
    "openclaw:channel.manage": "allow",
    "openclaw:memory.read": "allow",
    "openclaw:memory.write": "allow",
    "openclaw:skill.manage": "allow",
    "openclaw:plugin.manage": "ask",
    "openclaw:cron.manage": "allow",
    "openclaw:browser.use": "allow",
    "openclaw:device.invoke": "ask",
    "codeforge:delegate_coding": "allow",
    "codeforge:file.read": "allow",
    "codeforge:file.write": "allow",
    "codeforge:terminal.exec": "allow",
    "codeforge:session.inspect": "allow",
  },
}

const MAX_AUDIT = 500

export class CrossEnginePermissionBroker {
  private policy: PermissionPolicySnapshot = {
    profile: "balanced",
    paused: false,
    lockdown: false,
  }
  private grants = new Map<string, PermissionGrant>()
  private pendingRequests = new Map<string, PendingPermissionRequest>()
  private auditLog: CrossEngineAuditEntry[] = []

  setPolicy(next: Partial<PermissionPolicySnapshot>): PermissionPolicySnapshot {
    this.policy = { ...this.policy, ...next }
    return this.policy
  }

  getPolicy(): PermissionPolicySnapshot {
    return this.policy
  }

  private grantKey(
    subjectType: PermissionGrant["subjectType"],
    subjectId: string,
    action: CrossEngineAction,
    sessionId?: string,
  ): string {
    return `${subjectType}:${subjectId}:${action}:${sessionId ?? "*"}`
  }

  setGrant(input: {
    subjectType: PermissionGrant["subjectType"]
    subjectId: string
    action: CrossEngineAction
    decision: PermissionDecision
    scope?: PermissionScope
    sessionId?: string
    expiresAt?: number
    reason?: string
  }): PermissionGrant {
    const scope = input.scope ?? (input.expiresAt ? "temporary" : input.sessionId ? "session" : "permanent")
    const key = this.grantKey(input.subjectType, input.subjectId, input.action, scope === "session" ? input.sessionId : undefined)
    const now = Date.now()
    const existing = this.grants.get(key)
    const grant: PermissionGrant = {
      id: existing?.id ?? randomUUID(),
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      action: input.action,
      decision: input.decision,
      scope,
      ...(scope === "session" && input.sessionId ? { sessionId: input.sessionId } : {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      reason: input.reason,
    }
    this.grants.set(key, grant)
    return grant
  }

  hydrate(grants: readonly PermissionGrant[], audit: readonly CrossEngineAuditEntry[]): void {
    const now = Date.now()
    for (const grant of grants) {
      if (grant.scope === "once") continue
      if (grant.expiresAt !== undefined && grant.expiresAt <= now) continue
      this.grants.set(
        this.grantKey(grant.subjectType, grant.subjectId, grant.action, grant.sessionId),
        grant,
      )
    }
    if (audit.length > 0) {
      this.auditLog = [...audit].slice(-MAX_AUDIT)
    }
  }

  replaceGrants(grants: readonly PermissionGrant[]): void {
    this.grants.clear()
    this.hydrate(grants, [])
  }

  revokeGrant(id: string): boolean {
    for (const [key, grant] of this.grants.entries()) {
      if (grant.id === id) {
        this.grants.delete(key)
        this.recordAudit({
          sourceEngine: "codeforge",
          targetEngine: "openclaw",
          subjectId: grant.subjectId,
          action: grant.action,
          decision: "deny",
          allowed: false,
          reason: `Grant ${id} revoked`,
        })
        return true
      }
    }
    return false
  }

  listGrants(): readonly PermissionGrant[] {
    const now = Date.now()
    const valid: PermissionGrant[] = []
    for (const [key, grant] of this.grants.entries()) {
      if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
        this.grants.delete(key)
        continue
      }
      valid.push(grant)
    }
    return valid
  }

  createPendingRequest(input: {
    sourceEngine: "openclaw" | "codeforge"
    targetEngine: "openclaw" | "codeforge"
    subjectType: PermissionGrant["subjectType"]
    subjectId: string
    sessionId?: string
    action: CrossEngineAction
    resource?: string
    reason: string
  }): PendingPermissionRequest {
    const req: PendingPermissionRequest = {
      id: randomUUID(),
      ...input,
      requestedAt: Date.now(),
      status: "pending",
    }
    this.pendingRequests.set(req.id, req)
    return req
  }

  listPendingRequests(): readonly PendingPermissionRequest[] {
    return Array.from(this.pendingRequests.values()).filter((r) => r.status === "pending")
  }

  resolvePendingRequest(input: {
    id: string
    decision: "allow" | "deny"
    scope?: PermissionScope
    expiresAt?: number
    reason?: string
  }): { request: PendingPermissionRequest; grant?: PermissionGrant } {
    const req = this.pendingRequests.get(input.id)
    if (!req) {
      throw new Error(`Pending permission request not found: ${input.id}`)
    }
    const updated: PendingPermissionRequest = {
      ...req,
      status: input.decision === "allow" ? "approved" : "denied",
    }
    this.pendingRequests.set(req.id, updated)

    let grant: PermissionGrant | undefined
    if (input.decision === "allow" || input.scope === "deny") {
      grant = this.setGrant({
        subjectType: req.subjectType,
        subjectId: req.subjectId,
        action: req.action,
        decision: input.decision,
        scope: input.scope ?? "once",
        sessionId: req.sessionId,
        expiresAt: input.expiresAt,
        reason: input.reason ?? `Resolved pending request ${req.id}`,
      })
    }
    this.recordAudit({
      sourceEngine: req.sourceEngine,
      targetEngine: req.targetEngine,
      subjectId: req.subjectId,
      action: req.action,
      decision: input.decision,
      allowed: input.decision === "allow",
      reason: input.reason ?? `User ${updated.status} request ${req.id}`,
    })
    return { request: updated, grant }
  }

  listAudit(
    limit = 200,
    filter?: { engine?: "openclaw" | "codeforge"; decision?: PermissionDecision; action?: string },
  ): readonly CrossEngineAuditEntry[] {
    let items = this.auditLog
    if (filter?.engine) {
      items = items.filter((e) => e.sourceEngine === filter.engine || e.targetEngine === filter.engine)
    }
    if (filter?.decision) {
      items = items.filter((e) => e.decision === filter.decision)
    }
    if (filter?.action) {
      items = items.filter((e) => e.action.includes(filter.action!))
    }
    return items.slice(-limit)
  }

  private recordAudit(input: Omit<CrossEngineAuditEntry, "id" | "timestamp">) {
    const entry: CrossEngineAuditEntry = {
      id: randomUUID(),
      timestamp: Date.now(),
      ...input,
    }
    this.auditLog.push(entry)
    if (this.auditLog.length > MAX_AUDIT) {
      this.auditLog.shift()
    }
  }

  private lookupGrant(
    subjectType: PermissionGrant["subjectType"],
    subjectId: string,
    action: CrossEngineAction,
    sessionId?: string,
  ): { key: string; grant: PermissionGrant } | undefined {
    const now = Date.now()
    const candidates = [
      ...(sessionId ? [this.grantKey(subjectType, subjectId, action, sessionId)] : []),
      this.grantKey(subjectType, subjectId, action),
      ...(sessionId ? [this.grantKey(subjectType, "*", action, sessionId)] : []),
      this.grantKey(subjectType, "*", action),
    ]
    for (const key of candidates) {
      const grant = this.grants.get(key)
      if (!grant) continue
      if (grant.expiresAt !== undefined && grant.expiresAt <= now) {
        this.grants.delete(key)
        continue
      }
      if (grant.scope === "session" && grant.sessionId !== sessionId) {
        continue
      }
      return { key, grant }
    }
    return undefined
  }

  evaluate(input: {
    sourceEngine: "openclaw" | "codeforge"
    targetEngine: "openclaw" | "codeforge"
    subjectType: PermissionGrant["subjectType"]
    subjectId: string
    sessionId?: string
    action: CrossEngineAction
  }): { allowed: boolean; decision: PermissionDecision; reason: string } {
    let decision: PermissionDecision = "ask"
    let reason = "Default deny/ask policy"

    if (this.policy.lockdown || this.policy.paused) {
      decision = "deny"
      reason = this.policy.lockdown ? "Emergency lockdown active" : "Execution paused"
    } else {
      const matched = this.lookupGrant(input.subjectType, input.subjectId, input.action, input.sessionId)
      if (matched) {
        decision = matched.grant.decision
        reason = matched.grant.reason ?? `Explicit ${matched.grant.scope ?? "permanent"} grant for ${input.subjectId}`
        if (matched.grant.scope === "once") {
          this.grants.delete(matched.key)
        }
      } else {
        const profile = this.policy.profile === "custom" ? "balanced" : this.policy.profile
        decision = DEFAULT_POLICY_BY_PROFILE[profile][input.action] ?? "ask"
        reason = `Profile policy (${this.policy.profile})`
      }
    }

    const allowed = decision === "allow"
    this.recordAudit({
      sourceEngine: input.sourceEngine,
      targetEngine: input.targetEngine,
      subjectId: input.subjectId,
      action: input.action,
      decision,
      allowed,
      reason,
    })
    return { allowed, decision, reason }
  }

  assertAllowed(input: {
    sourceEngine: "openclaw" | "codeforge"
    targetEngine: "openclaw" | "codeforge"
    subjectType: PermissionGrant["subjectType"]
    subjectId: string
    sessionId?: string
    action: CrossEngineAction
  }): void {
    const res = this.evaluate(input)
    if (!res.allowed) {
      throw new Error(`Permission ${res.decision} for ${input.action} (${input.subjectId}): ${res.reason}`)
    }
  }
}
