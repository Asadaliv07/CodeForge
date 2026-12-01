import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { redactSecrets } from "../lifecycle/process-supervisor.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawCronJob } from "../types.js"

export type CronScheduleKind = "cron" | "every" | "at"

export interface OpenClawCronJobDetail extends OpenClawCronJob {
  readonly scheduleKind?: CronScheduleKind | string
  readonly tz?: string
  readonly description?: string
  readonly sessionTarget?: string
}

export function validateCronJobId(jobId: string): string {
  const trimmed = jobId.trim()
  if (!trimmed || trimmed.length > 160) {
    throw new Error("Automation job ID must be 1–160 characters")
  }
  if (trimmed.includes("\0") || /[/\\]/.test(trimmed) || trimmed.includes("..")) {
    throw new Error("Automation job ID contains invalid path characters")
  }
  return trimmed
}

export function validateTimeZone(tz?: string): string | undefined {
  if (tz === undefined) return undefined
  const trimmed = tz.trim()
  if (!trimmed) return undefined
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed })
    return trimmed
  } catch {
    throw new Error(`Invalid IANA timezone: "${trimmed}"`)
  }
}

export function buildUpstreamSchedule(input: {
  scheduleKind?: CronScheduleKind
  schedule?: string
  everyMs?: number
  tz?: string
}): Record<string, unknown> {
  const kind = input.scheduleKind ?? "cron"
  const tz = validateTimeZone(input.tz)
  if (kind === "every") {
    const ms = Number(input.everyMs)
    if (!Number.isFinite(ms) || ms < 1000) {
      throw new Error("Interval schedule (everyMs) must be at least 1000 ms")
    }
    return { kind: "every", everyMs: Math.floor(ms) }
  }
  if (kind === "at") {
    const raw = (input.schedule ?? "").trim()
    const parsed = Date.parse(raw)
    if (!raw || Number.isNaN(parsed)) {
      throw new Error("One-time schedule ('at') must be a valid ISO-8601 timestamp")
    }
    if (parsed <= Date.now()) {
      throw new Error("One-time schedule ('at') must be in the future")
    }
    return { kind: "at", at: raw }
  }
  const expr = (input.schedule ?? "").trim()
  const fields = expr.split(/\s+/).filter(Boolean)
  if (fields.length < 5 || fields.length > 6) {
    throw new Error("Cron expression must have 5 or 6 space-separated fields")
  }
  return { kind: "cron", expr, ...(tz ? { tz } : {}) }
}

export class OpenClawAutomationBridge {
  private inFlightRuns = new Set<string>()

  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  async getStatus(): Promise<Record<string, unknown>> {
    try {
      return await this.gateway.rpc<Record<string, unknown>>("cron.status", {})
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async listJobs(): Promise<readonly OpenClawCronJobDetail[]> {
    try {
      const res = await this.gateway.rpc<{ jobs?: Array<Record<string, unknown>> }>("cron.list", {
        includeDisabled: true,
      })
      const jobs = Array.isArray(res?.jobs) ? res.jobs : []
      return jobs.map((j) => {
        const sched = (j.schedule && typeof j.schedule === "object" ? j.schedule : undefined) as
          | Record<string, unknown>
          | undefined
        const state = (j.state && typeof j.state === "object" ? j.state : undefined) as
          | Record<string, unknown>
          | undefined
        const scheduleText =
          typeof j.schedule === "string"
            ? j.schedule
            : sched?.kind === "cron"
              ? `${String(sched.expr ?? "")}${sched.tz ? ` (${String(sched.tz)})` : ""}`
              : sched?.kind === "every"
                ? `every ${String(sched.everyMs ?? 0)}ms`
                : sched?.kind === "at"
                  ? `at ${String(sched.at ?? "")}`
                  : JSON.stringify(j.schedule ?? "")
        return {
          id: String(j.id ?? j.jobId ?? ""),
          name: String(j.name ?? "Scheduled Job"),
          schedule: scheduleText,
          ...(typeof sched?.kind === "string" ? { scheduleKind: sched.kind } : {}),
          ...(typeof sched?.tz === "string" ? { tz: sched.tz } : {}),
          agentId: typeof j.agentId === "string" ? j.agentId : undefined,
          prompt: String(
            (j.payload as Record<string, unknown> | undefined)?.message ??
              (j.payload as Record<string, unknown> | undefined)?.text ??
              j.prompt ??
              "",
          ),
          enabled: Boolean(j.enabled ?? true),
          lastRunAt:
            typeof state?.lastRunAtMs === "number"
              ? state.lastRunAtMs
              : typeof j.lastRunAtMs === "number"
                ? j.lastRunAtMs
                : undefined,
          nextRunAt:
            typeof state?.nextRunAtMs === "number"
              ? state.nextRunAtMs
              : typeof j.nextRunAtMs === "number"
                ? j.nextRunAtMs
                : undefined,
          lastStatus: ((state?.lastRunStatus ?? j.lastStatus) as OpenClawCronJob["lastStatus"]) ?? undefined,
          lastError:
            typeof state?.lastError === "string"
              ? redactSecrets(state.lastError)
              : typeof j.lastError === "string"
                ? redactSecrets(j.lastError)
                : undefined,
          ...(typeof j.description === "string" ? { description: j.description } : {}),
          ...(typeof j.sessionTarget === "string" ? { sessionTarget: j.sessionTarget } : {}),
        }
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async getJob(jobId: string): Promise<Record<string, unknown>> {
    const id = validateCronJobId(jobId)
    try {
      return await this.gateway.rpc<Record<string, unknown>>("cron.get", { id })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async createJob(input: {
    name: string
    schedule?: string
    scheduleKind?: CronScheduleKind
    everyMs?: number
    tz?: string
    prompt: string
    agentId?: string
    model?: string
    payloadKind?: "agentTurn" | "systemEvent"
    sessionTarget?: "main" | "isolated"
    wakeMode?: "next-heartbeat" | "now"
    deleteAfterRun?: boolean
    description?: string
    enabled?: boolean
  }): Promise<unknown> {
    const name = input.name.trim()
    if (!name || name.length > 160) throw new Error("Automation name must be 1–160 characters")
    if (!input.prompt.trim()) throw new Error("Automation prompt is required")
    const schedule = buildUpstreamSchedule(input)
    const agentId = input.agentId?.trim() || undefined
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: agentId ?? "main",
      action: "openclaw:cron.manage",
    })
    const payload =
      input.payloadKind === "systemEvent"
        ? { kind: "systemEvent", text: input.prompt.trim() }
        : {
            kind: "agentTurn",
            message: input.prompt.trim(),
            ...(input.model?.trim() ? { model: input.model.trim() } : {}),
          }
    try {
      return await this.gateway.rpc("cron.add", {
        name,
        schedule,
        sessionTarget: input.sessionTarget ?? (input.payloadKind === "systemEvent" ? "main" : "isolated"),
        wakeMode: input.wakeMode ?? "next-heartbeat",
        payload,
        enabled: input.enabled ?? true,
        ...(agentId ? { agentId } : {}),
        ...(input.deleteAfterRun !== undefined ? { deleteAfterRun: input.deleteAfterRun } : {}),
        ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async updateJob(
    jobId: string,
    patch: {
      name?: string
      enabled?: boolean
      schedule?: string
      scheduleKind?: CronScheduleKind
      everyMs?: number
      tz?: string
      prompt?: string
      agentId?: string
      model?: string
      description?: string
    },
  ): Promise<unknown> {
    const id = validateCronJobId(jobId)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: patch.agentId?.trim() || id,
      action: "openclaw:cron.manage",
    })
    const cronPatch: Record<string, unknown> = {}
    if (patch.name !== undefined) {
      if (!patch.name.trim()) throw new Error("Automation name cannot be empty")
      cronPatch.name = patch.name.trim()
    }
    if (patch.enabled !== undefined) cronPatch.enabled = patch.enabled
    if (patch.schedule !== undefined || patch.everyMs !== undefined || patch.scheduleKind !== undefined) {
      cronPatch.schedule = buildUpstreamSchedule({
        scheduleKind: patch.scheduleKind,
        schedule: patch.schedule,
        everyMs: patch.everyMs,
        tz: patch.tz,
      })
    }
    if (patch.prompt !== undefined) {
      if (!patch.prompt.trim()) throw new Error("Automation prompt cannot be empty")
      cronPatch.payload = {
        kind: "agentTurn",
        message: patch.prompt.trim(),
        ...(patch.model?.trim() ? { model: patch.model.trim() } : {}),
      }
    }
    if (patch.agentId !== undefined) cronPatch.agentId = patch.agentId.trim() || null
    if (patch.description !== undefined) cronPatch.description = patch.description.trim()
    try {
      return await this.gateway.rpc("cron.update", { id, patch: cronPatch })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async setJobEnabled(jobId: string, enabled: boolean): Promise<unknown> {
    return this.updateJob(jobId, { enabled })
  }

  async runJobNow(jobId: string): Promise<unknown> {
    const id = validateCronJobId(jobId)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: id,
      action: "openclaw:cron.manage",
    })
    if (this.inFlightRuns.has(id)) {
      throw new Error(`Automation job "${id}" already has a run in progress`)
    }
    this.inFlightRuns.add(id)
    try {
      return await this.gateway.rpc("cron.run", { id, mode: "force" })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    } finally {
      this.inFlightRuns.delete(id)
    }
  }

  async removeJob(jobId: string): Promise<void> {
    const id = validateCronJobId(jobId)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: id,
      action: "openclaw:cron.manage",
    })
    try {
      await this.gateway.rpc("cron.remove", { id })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async getRunHistory(jobId?: string, limit = 50): Promise<unknown[]> {
    const id = jobId ? validateCronJobId(jobId) : undefined
    try {
      const res = await this.gateway.rpc<{ entries?: unknown[] }>("cron.runs", {
        scope: id ? "job" : "all",
        view: "full",
        ...(id ? { id } : {}),
        limit: Math.min(Math.max(1, limit), 200),
      })
      return Array.isArray(res?.entries) ? res.entries : []
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async acknowledgeFailure(jobId: string, failedAtMs: number): Promise<unknown> {
    const id = validateCronJobId(jobId)
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: id,
      action: "openclaw:cron.manage",
    })
    try {
      return await this.gateway.rpc("cron.acknowledgeFailure", { id, failedAtMs })
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }
}
