import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  buildUpstreamSchedule,
  OpenClawAutomationBridge,
  validateTimeZone,
} from "../src/automation-bridge/automation-bridge.js"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  resolveDefaultUpstreamRoot,
  type OpenClawGatewayManager,
} from "../src/index.js"

function createMockGateway(rpcImpl: (method: string, params: Record<string, unknown>) => Promise<unknown>): OpenClawGatewayManager {
  return { rpc: rpcImpl } as unknown as OpenClawGatewayManager
}

describe("Phase 16.1 Automation Reliability & Security Acceptance Audit", () => {
  test("16.1-2 & 16.1-4: Concurrency guard blocks duplicate runJobNow, past 'at' rejected, and timezones (UTC, Asia/Kolkata, America/New_York) preserved", async () => {
    expect(validateTimeZone("UTC")).toBe("UTC")
    expect(validateTimeZone("Asia/Kolkata")).toBe("Asia/Kolkata")
    expect(validateTimeZone("America/New_York")).toBe("America/New_York")
    expect(() => buildUpstreamSchedule({ scheduleKind: "at", schedule: "2020-01-01T00:00:00Z" })).toThrow("in the future")

    let releaseRun!: () => void
    const runGate = new Promise<void>((r) => {
      releaseRun = r
    })
    let runCalls = 0
    const gw = createMockGateway(async (method) => {
      if (method === "cron.run") {
        runCalls += 1
        await runGate
        return { ok: true, status: "ok" }
      }
      if (method === "cron.runs") return { entries: [] }
      return {}
    })
    const broker = new CrossEnginePermissionBroker()
    broker.setPolicy({ profile: "autonomous", defaultAction: "allow" })
    const ab = new OpenClawAutomationBridge(gw, broker)

    const p1 = ab.runJobNow("job-conc-1")
    await expect(ab.runJobNow("job-conc-1")).rejects.toThrow("already has a run in progress")
    releaseRun()
    await p1
    expect(runCalls).toBe(1)

    // Missing execution history returns []
    expect(await ab.getRunHistory("job-conc-1")).toEqual([])
  })

  test("16.1-3 & 16.1-5: Permission revocation blocks runJobNow and records audit; Gateway disconnect/timeout errors redact secrets", async () => {
    const gw = createMockGateway(async (method) => {
      if (method === "cron.run") throw new Error("Gateway disconnected: x-api-key: sk-live-secret-999999999")
      return {}
    })
    const broker = new CrossEnginePermissionBroker()
    broker.setPolicy({ profile: "strict", defaultAction: "deny" })
    const grant = broker.setGrant({
      subjectType: "agent",
      subjectId: "job-sec-1",
      action: "openclaw:cron.manage",
      decision: "allow",
      scope: "permanent",
    })
    const ab = new OpenClawAutomationBridge(gw, broker)

    await expect(ab.runJobNow("job-sec-1")).rejects.toThrow("Gateway disconnected: x-api-key: [REDACTED]")
    expect(broker.revokeGrant(grant.id)).toBe(true)
    await expect(ab.runJobNow("job-sec-1")).rejects.toThrow("Permission")
    expect(broker.listAudit(10).some((a) => a.action === "openclaw:cron.manage" && !a.allowed)).toBe(true)
  })

  test("16.1-1 & 16.1-4 Live Gateway: Full CodeForge bridge restart preserves cron jobs, Asia/Kolkata & UTC timezones, with zero duplicates", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p161-live-"))
    const port = 19004

    const b1 = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port,
    })

    let jobId1 = ""
    let jobId2 = ""
    try {
      b1.permissions.setPolicy({ profile: "autonomous", defaultAction: "allow" })
      await b1.gateway.start()

      const r1 = (await b1.automation.createJob({
        name: "Kolkata Job",
        scheduleKind: "cron",
        schedule: "30 8 * * *",
        tz: "Asia/Kolkata",
        agentId: "main",
        model: "openai/gpt-4o",
        prompt: "Check morning build",
      })) as { id?: string; job?: { id?: string } }
      jobId1 = String(r1?.id ?? r1?.job?.id ?? "")

      const r2 = (await b1.automation.createJob({
        name: "UTC Interval Job",
        scheduleKind: "every",
        everyMs: 3600000,
        agentId: "main",
        model: "openai/gpt-4o",
        prompt: "Hourly check",
      })) as { id?: string; job?: { id?: string } }
      jobId2 = String(r2?.id ?? r2?.job?.id ?? "")
    } finally {
      await b1.gateway.stop()
    }

    // Fresh CodeForgeOpenClawBridge instance simulating full CodeForge + Gateway restart
    const b2 = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port,
    })
    try {
      b2.permissions.setPolicy({ profile: "autonomous", defaultAction: "allow" })
      await b2.gateway.start()

      const jobs = await b2.automation.listJobs()
      const kJobs = jobs.filter((j) => j.id === jobId1)
      const uJobs = jobs.filter((j) => j.id === jobId2)
      expect(kJobs.length).toBe(1)
      expect(kJobs[0]?.tz).toBe("Asia/Kolkata")
      expect(uJobs.length).toBe(1)
      expect(uJobs[0]?.scheduleKind).toBe("every")

      await b2.automation.removeJob(jobId1)
      await b2.automation.removeJob(jobId2)
    } finally {
      await b2.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 60000)
})

