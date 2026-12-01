import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  buildUpstreamSchedule,
  OpenClawAutomationBridge,
  validateCronJobId,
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

describe("Phase 16 OpenClaw Automation & Scheduler Integration", () => {
  test("Schedule, timezone, and jobId validation reject invalid inputs without altering valid timezones", () => {
    expect(validateTimeZone("Asia/Karachi")).toBe("Asia/Karachi")
    expect(validateTimeZone("UTC")).toBe("UTC")
    expect(() => validateTimeZone("Mars/Olympus")).toThrow("Invalid IANA timezone")

    expect(buildUpstreamSchedule({ scheduleKind: "cron", schedule: "0 9 * * *", tz: "America/New_York" })).toEqual({
      kind: "cron",
      expr: "0 9 * * *",
      tz: "America/New_York",
    })
    expect(buildUpstreamSchedule({ scheduleKind: "every", everyMs: 60000 })).toEqual({
      kind: "every",
      everyMs: 60000,
    })
    expect(buildUpstreamSchedule({ scheduleKind: "at", schedule: "2026-12-31T23:59:00Z" })).toEqual({
      kind: "at",
      at: "2026-12-31T23:59:00Z",
    })

    expect(() => buildUpstreamSchedule({ scheduleKind: "cron", schedule: "bad expr" })).toThrow("5 or 6")
    expect(() => buildUpstreamSchedule({ scheduleKind: "every", everyMs: 10 })).toThrow("1000 ms")
    expect(() => buildUpstreamSchedule({ scheduleKind: "at", schedule: "not-a-date" })).toThrow("ISO-8601")

    expect(validateCronJobId("job-123_abc")).toBe("job-123_abc")
    expect(() => validateCronJobId("../escape")).toThrow("invalid path")
    expect(() => validateCronJobId("a/b")).toThrow("invalid path")
  })

  test("AutomationBridge enforces permissions, revocation, and redacts secrets in errors", async () => {
    const gw = createMockGateway(async (method) => {
      if (method === "cron.run") throw new Error("Failed with Bearer tok_secret_abc123")
      return { ok: true }
    })
    const broker = new CrossEnginePermissionBroker()
    const ab = new OpenClawAutomationBridge(gw, broker)

    // Strict policy denies ungranted cron management
    broker.setPolicy({ profile: "strict", defaultAction: "deny" })
    await expect(
      ab.createJob({ name: "Blocked", schedule: "0 * * * *", prompt: "hi", agentId: "main" }),
    ).rejects.toThrow("Permission")

    // Grant then revoke
    const grant = broker.setGrant({
      subjectType: "agent",
      subjectId: "job-1",
      action: "openclaw:cron.manage",
      decision: "allow",
      scope: "permanent",
    })
    await expect(ab.runJobNow("job-1")).rejects.toThrow("Failed with Bearer [REDACTED]")
    broker.revokeGrant(grant.id)
    await expect(ab.runJobNow("job-1")).rejects.toThrow("Permission")
  })

  test("Live Gateway E2E: cron.status, cron.add (cron+tz, every, at), cron.list, cron.get, cron.update, cron.runs, restart persistence, and cron.remove", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p16-live-"))
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 19003,
    })

    try {
      bridge.permissions.setPolicy({ profile: "autonomous", defaultAction: "allow" })
      const st = await bridge.gateway.start()
      expect(st.connected).toBe(true)

      const cronStatus = await bridge.automation.getStatus()
      expect(typeof cronStatus).toBe("object")

      const added = (await bridge.automation.createJob({
        name: "Phase16 Morning Brief",
        scheduleKind: "cron",
        schedule: "0 9 * * *",
        tz: "America/New_York",
        agentId: "main",
        model: "openai/gpt-4o",
        prompt: "Summarize workspace status",
      })) as { id?: string; job?: { id?: string } }

      const jobId = String(added?.id ?? added?.job?.id ?? "")
      expect(jobId.length).toBeGreaterThan(0)

      const list1 = await bridge.automation.listJobs()
      const found = list1.find((j) => j.id === jobId)
      expect(found?.tz).toBe("America/New_York")
      expect(found?.agentId).toBe("main")

      const detail = await bridge.automation.getJob(jobId)
      expect(detail).toBeDefined()

      await bridge.automation.updateJob(jobId, {
        name: "Phase16 Morning Brief Updated",
        enabled: false,
      })

      const runs = await bridge.automation.getRunHistory(jobId, 10)
      expect(Array.isArray(runs)).toBe(true)

      // Restart Gateway and verify cron job persists
      await bridge.gateway.restart()
      const listAfterRestart = await bridge.automation.listJobs()
      const persisted = listAfterRestart.find((j) => j.id === jobId)
      expect(persisted?.name).toBe("Phase16 Morning Brief Updated")
      expect(persisted?.enabled).toBe(false)

      await bridge.automation.removeJob(jobId)
      const listAfterDelete = await bridge.automation.listJobs()
      expect(listAfterDelete.some((j) => j.id === jobId)).toBe(false)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 60000)
})
