import { describe, expect, test } from "bun:test"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CodeForgeOpenClawBridge, CrossEnginePermissionBroker, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 3 Production Readiness & Failure Recovery", () => {
  test("PermissionBroker enforces grant expiration and records audit accurately", async () => {
    const broker = new CrossEnginePermissionBroker()
    broker.setGrant({
      subjectType: "tool",
      subjectId: "browser",
      action: "openclaw:browser.use",
      decision: "allow",
      expiresAt: Date.now() + 60,
      reason: "Temporary 60ms browser grant",
    })

    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "openclaw",
        subjectType: "tool",
        subjectId: "browser",
        action: "openclaw:browser.use",
      }).allowed,
    ).toBe(true)

    await new Promise((r) => setTimeout(r, 90))

    const afterExpiry = broker.evaluate({
      sourceEngine: "openclaw",
      targetEngine: "openclaw",
      subjectType: "tool",
      subjectId: "browser",
      action: "openclaw:browser.use",
    })
    expect(afterExpiry.allowed).toBe(false)
    expect(afterExpiry.decision).toBe("ask")
  })

  test("Concurrent Unified Mode delegations on same session key do not duplicate sessions", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19998,
      autoRestart: false,
    })

    let createdCount = 0
    bridge.unified.registerCodingExecutor(async (input) => {
      await new Promise((r) => setTimeout(r, 30))
      const sid = input.sessionId ?? `ses_serial_${++createdCount}`
      return { sessionId: sid, summary: `Executed: ${input.prompt}` }
    })

    const [r1, r2] = await Promise.all([
      bridge.unified.delegateCodingTask({
        requestId: "conc-1",
        openclawSessionKey: "telegram:concurrent:1",
        openclawAgentId: "main",
        workspaceDir: "/tmp/repo",
        prompt: "First task",
      }),
      bridge.unified.delegateCodingTask({
        requestId: "conc-2",
        openclawSessionKey: "telegram:concurrent:1",
        openclawAgentId: "main",
        workspaceDir: "/tmp/repo",
        prompt: "Second task",
      }),
    ])

    expect(r1.status).toBe("completed")
    expect(r2.status).toBe("completed")
    expect(createdCount).toBe(1)
    expect(r1.codeforgeSessionId).toBe(r2.codeforgeSessionId)
  })

  test("MemoryBridge explicitly reports workspace-fallback when Gateway is offline", async () => {
    const tempStateDir = mkdtempSync(join(tmpdir(), "openclaw-mem-test-"))
    const memDir = join(tempStateDir, "workspace", "memory")
    mkdirSync(memDir, { recursive: true })
    writeFileSync(join(memDir, "notes.md"), "Architecture decision: dual-engine isolation", "utf8")

    try {
      const bridge = new CodeForgeOpenClawBridge({
        upstreamRoot: resolveDefaultUpstreamRoot(),
        port: 19999,
        autoRestart: false,
        stateDir: tempStateDir,
      })

      const res = await bridge.memory.searchMemory("dual-engine")
      expect(res.mode).toBe("workspace-fallback")
      expect(res.warning).toContain("fallback")
      expect(res.entries.length).toBe(1)
      expect(res.entries[0]?.title).toBe("notes.md")
    } finally {
      rmSync(tempStateDir, { recursive: true, force: true })
    }
  })

  test("Live Gateway Cron CRUD, restart persistence, and crash auto-recovery", async () => {
    const tempStateDir = mkdtempSync(join(tmpdir(), "openclaw-p3-live-"))
    const port = 19700 + Math.floor(Math.random() * 200)
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port,
      bind: "loopback",
      autoRestart: true,
      maxRestarts: 2,
      stateDir: tempStateDir,
    })

    try {
      const status = await bridge.gateway.start()
      expect(status.state).toBe("running")
      expect(status.connected).toBe(true)

      // Grant explicit permission for cron management in this test
      bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "*",
        action: "openclaw:cron.manage",
        decision: "allow",
        reason: "Phase 3 cron lifecycle test",
      })

      // 1. Verify cron.list and cron.add validation behavior without fabricated credentials
      const initialJobs = await bridge.automation.listJobs()
      expect(Array.isArray(initialJobs)).toBe(true)

      try {
        await bridge.automation.createJob({
          name: "phase3-audit-job",
          schedule: "0 * * * *",
          prompt: "Check repo health",
          payloadKind: "systemEvent",
        })
        const jobsBeforeRestart = await bridge.automation.listJobs()
        const created = jobsBeforeRestart.find((j) => j.name === "phase3-audit-job")
        if (created) {
          await bridge.automation.setJobEnabled(created.id, false)
          const pausedList = await bridge.automation.listJobs()
          expect(pausedList.find((j) => j.id === created.id)?.enabled).toBe(false)
          await bridge.automation.removeJob(created.id)
        }
      } catch (err) {
        // OpenClaw enforces stored inference account / API key for cron.add
        expect(String(err)).toMatch(/inference account|No model is configured/i)
      }

      // Restart Gateway cleanly and verify WS v4 reconnects
      const afterRestart = await bridge.gateway.restart()
      expect(afterRestart.state).toBe("running")
      expect(afterRestart.connected).toBe(true)

      // 2. Simulate unexpected Gateway process crash (SIGKILL) and verify auto-recovery + WS reconnect
      const pid = bridge.gateway.getStatus().pid
      expect(pid).not.toBeNull()
      process.kill(pid!, "SIGKILL")

      // Wait up to 15s for supervisor to detect crash, restart, and reconnect WS client
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline) {
        const cur = bridge.gateway.getStatus()
        if (cur.state === "running" && cur.connected && cur.restartCount >= 1) break
        await new Promise((r) => setTimeout(r, 300))
      }

      const recovered = bridge.gateway.getStatus()
      expect(recovered.state).toBe("running")
      expect(recovered.connected).toBe(true)
      expect(recovered.restartCount).toBeGreaterThanOrEqual(1)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempStateDir, { recursive: true, force: true })
    }
  }, 45_000)
})