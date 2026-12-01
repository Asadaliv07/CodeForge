import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CodeForgeOpenClawBridge, CrossEnginePermissionBroker, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 8 Beta Validation & Release Candidate", () => {
  test("Permission Scenarios A-F: deny, once, session, temporary+restart, revoke, concurrent", async () => {
    const broker = new CrossEnginePermissionBroker()

    // Scenario A: Denied operation
    const reqA = broker.createPendingRequest({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "beta-agent",
      action: "codeforge:terminal.exec",
      reason: "Scenario A deny",
    })
    broker.resolvePendingRequest({ id: reqA.id, decision: "deny", scope: "deny" })
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "beta-agent",
        action: "codeforge:terminal.exec",
      }).allowed,
    ).toBe(false)

    // Scenario B: One-time approval
    const reqB = broker.createPendingRequest({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "beta-agent",
      action: "codeforge:file.write",
      reason: "Scenario B once",
    })
    broker.resolvePendingRequest({ id: reqB.id, decision: "allow", scope: "once" })
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "beta-agent",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "beta-agent",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(false)

    // Scenario C: Session permission isolation
    broker.setGrant({
      subjectType: "agent",
      subjectId: "beta-agent",
      sessionId: "ses-beta-1",
      scope: "session",
      action: "codeforge:file.write",
      decision: "allow",
    })
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "beta-agent",
        sessionId: "ses-beta-1",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "beta-agent",
        sessionId: "ses-beta-2",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(false)

    // Scenario D: Temporary permission + restart hydration
    const tempGrant = broker.setGrant({
      subjectType: "tool",
      subjectId: "browser",
      scope: "temporary",
      expiresAt: Date.now() + 60,
      action: "openclaw:browser.use",
      decision: "allow",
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
    const brokerRestarted = new CrossEnginePermissionBroker()
    brokerRestarted.hydrate([tempGrant], [])
    expect(
      brokerRestarted.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "openclaw",
        subjectType: "tool",
        subjectId: "browser",
        action: "openclaw:browser.use",
      }).allowed,
    ).toBe(false)

    // Scenario E: Revocation
    const permGrant = broker.setGrant({
      subjectType: "agent",
      subjectId: "beta-agent",
      scope: "permanent",
      action: "openclaw:cron.manage",
      decision: "allow",
    })
    expect(
      broker.evaluate({
        sourceEngine: "codeforge",
        targetEngine: "openclaw",
        subjectType: "agent",
        subjectId: "beta-agent",
        action: "openclaw:cron.manage",
      }).allowed,
    ).toBe(true)
    expect(broker.revokeGrant(permGrant.id)).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "codeforge",
        targetEngine: "openclaw",
        subjectType: "agent",
        subjectId: "beta-agent",
        action: "openclaw:cron.manage",
      }).allowed,
    ).toBe(false)

    // Scenario F: Concurrent independent pending requests
    const c1 = broker.createPendingRequest({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "agent-1",
      action: "codeforge:terminal.exec",
      reason: "Concurrent 1",
    })
    const c2 = broker.createPendingRequest({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "agent-2",
      action: "codeforge:terminal.exec",
      reason: "Concurrent 2",
    })
    broker.resolvePendingRequest({ id: c1.id, decision: "allow", scope: "once" })
    expect(broker.listPendingRequests().map((r) => r.id)).toEqual([c2.id])
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "agent-2",
        action: "codeforge:terminal.exec",
      }).allowed,
    ).toBe(false)
  })

  test("Runtime stability: port conflict, corrupted metadata recovery, duplicate start prevention & 20-RPC burst", async () => {
    const tempState = mkdtempSync(join(tmpdir(), "oc-p8-stab-"))
    const port = 19200 + Math.floor(Math.random() * 120)

    // 1. Port conflict detection
    const blocker = createServer()
    await new Promise<void>((resolve) => blocker.listen(port, "127.0.0.1", () => resolve()))
    try {
      const bridgeConflict = new CodeForgeOpenClawBridge({
        upstreamRoot: resolveDefaultUpstreamRoot(),
        port,
        autoRestart: false,
        stateDir: tempState,
      })
      const det = await bridgeConflict.runtime.detect()
      expect(det.portAvailable).toBe(false)
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }

    // 2. Corrupted installation metadata recovery
    writeFileSync(join(tempState, "openclaw-install-state.json"), "{CORRUPT_JSON", "utf8")
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port,
      bind: "loopback",
      autoRestart: false,
      stateDir: tempState,
    })

    try {
      const corruptStatus = await bridge.installer.getStatus()
      expect(corruptStatus.state).toBe("recovery_required")

      const recovered = await bridge.installer.recover()
      expect(["installed", "stopped"]).toContain(recovered.state)

      // 3. Duplicate start prevention
      const [s1, s2] = await Promise.all([bridge.gateway.start(), bridge.gateway.start()])
      expect(s1.pid).not.toBeNull()
      expect(s1.pid).toBe(s2.pid)
      expect(s1.connected).toBe(true)

      // 4. Sustained 20-RPC burst
      const t0 = performance.now()
      const burst = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          i % 2 === 0 ? bridge.agents.listAgents() : bridge.channels.listChannels(),
        ),
      )
      const burstMs = Math.round(performance.now() - t0)
      expect(burst.length).toBe(20)
      const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
      console.log(`[PHASE8_SUSTAINED] burst20RpcMs=${burstMs} hostRssMb=${rssMb}`)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempState, { recursive: true, force: true })
    }
  }, 45_000)
})

