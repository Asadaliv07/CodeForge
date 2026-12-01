import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  OpenClawSessionBridge,
  redactSecrets,
  resolveDefaultUpstreamRoot,
} from "../src/index.js"

describe("CodeForge-OpenClaw Bridge", () => {
  test("redacts tokens and secrets from gateway logs", () => {
    const raw = "OPENCLAW_GATEWAY_TOKEN=supersecret123 Bearer abcdef.12345 sk-1234567890abcdef 123456789:ABCDEFghijKLMnopQRSTuvwxyz1234567890"
    const sanitized = redactSecrets(raw)
    expect(sanitized).not.toContain("supersecret123")
    expect(sanitized).not.toContain("abcdef.12345")
    expect(sanitized).not.toContain("sk-1234567890abcdef")
    expect(sanitized).not.toContain("ABCDEFghijKLMnopQRSTuvwxyz1234567890")
    expect(sanitized).toContain("[REDACTED]")
  })

  test("CrossEnginePermissionBroker enforces profile, grants, lockdown, and audit", () => {
    const broker = new CrossEnginePermissionBroker()
    expect(broker.getPolicy().profile).toBe("balanced")

    // Balanced allows coding delegation, asks for channel.send
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "main",
        action: "codeforge:delegate_coding",
      }).allowed,
    ).toBe(true)

    expect(
      broker.evaluate({
        sourceEngine: "codeforge",
        targetEngine: "openclaw",
        subjectType: "channel",
        subjectId: "telegram",
        action: "openclaw:channel.send",
      }).decision,
    ).toBe("ask")

    // Explicit grant overrides default ask
    const grant = broker.setGrant({
      subjectType: "channel",
      subjectId: "telegram",
      action: "openclaw:channel.send",
      decision: "allow",
      reason: "User approved Telegram replies",
    })
    expect(
      broker.evaluate({
        sourceEngine: "codeforge",
        targetEngine: "openclaw",
        subjectType: "channel",
        subjectId: "telegram",
        action: "openclaw:channel.send",
      }).allowed,
    ).toBe(true)

    // Lockdown denies everything
    broker.setPolicy({ lockdown: true })
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "main",
        action: "codeforge:delegate_coding",
      }).allowed,
    ).toBe(false)

    // Revoke grant and clear lockdown
    broker.setPolicy({ lockdown: false })
    expect(broker.revokeGrant(grant.id)).toBe(true)
    expect(broker.listAudit().length).toBeGreaterThanOrEqual(4)
  })

  test("SessionBridge isolates and links OpenClaw and CodeForge sessions", () => {
    const sessions = new OpenClawSessionBridge()
    const link = sessions.linkSession({
      openclawSessionKey: "telegram:12345:main",
      codeforgeSessionId: "ses_abc123",
      channel: "telegram",
      peerId: "12345",
      agentId: "main",
    })
    expect(link.codeforgeSessionId).toBe("ses_abc123")
    expect(sessions.getByOpenClawKey("telegram:12345:main")?.status).toBe("active")
    sessions.updateStatus("telegram:12345:main", "completed")
    expect(sessions.getByOpenClawKey("telegram:12345:main")?.status).toBe("completed")
    expect(sessions.listLinks().length).toBe(1)
  })

  test("UnifiedModeOrchestrator enforces permissions and executes coding delegation", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19991,
      autoRestart: false,
    })

    // Denied under strict profile
    bridge.permissions.setPolicy({ profile: "strict" })
    const denied = await bridge.unified.delegateCodingTask({
      requestId: "req-1",
      openclawSessionKey: "telegram:1:main",
      openclawAgentId: "main",
      workspaceDir: process.cwd(),
      prompt: "Fix bug",
    })
    expect(denied.status).toBe("denied")

    // Allowed under balanced profile with attached CodeForge executor
    bridge.permissions.setPolicy({ profile: "balanced" })
    bridge.unified.registerCodingExecutor(async (input) => ({
      sessionId: input.sessionId ?? "ses_cf_001",
      summary: `Completed coding task in ${input.workspaceDir}: ${input.prompt}`,
    }))

    const completed = await bridge.unified.delegateCodingTask({
      requestId: "req-2",
      openclawSessionKey: "telegram:1:main",
      openclawAgentId: "main",
      workspaceDir: "/tmp/repo",
      prompt: "Add unit test",
    })
    expect(completed.status).toBe("completed")
    expect(completed.codeforgeSessionId).toBe("ses_cf_001")
    expect(bridge.sessions.getByOpenClawKey("telegram:1:main")?.codeforgeSessionId).toBe("ses_cf_001")
  })

  test("discovers real bundled skills and extensions from upstream/openclaw", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19992,
      autoRestart: false,
    })
    const skills = await bridge.skills.listSkills()
    const plugins = await bridge.plugins.listPlugins()
    expect(skills.length).toBeGreaterThan(10)
    expect(plugins.length).toBeGreaterThan(50)
  })

  test("starts real OpenClaw Gateway, connects via WS v4 RPC, and shuts down cleanly", async () => {
    const tempStateDir = mkdtempSync(join(tmpdir(), "openclaw-gw-test-"))
    const port = 19876 + Math.floor(Math.random() * 500)
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port,
      bind: "loopback",
      autoRestart: false,
      stateDir: tempStateDir,
    })

    try {
      const status = await bridge.gateway.start()
      expect(status.state).toBe("running")
      expect(status.pid).not.toBeNull()
      expect(status.connected).toBe(true)
      expect(status.upstreamVersion).toBe("2026.11.10")

      const agents = await bridge.agents.listAgents()
      expect(Array.isArray(agents)).toBe(true)

      const channels = await bridge.channels.listChannels()
      expect(Array.isArray(channels)).toBe(true)

      const tools = await bridge.tools.getToolCatalog()
      expect(Array.isArray(tools)).toBe(true)

      const cronJobs = await bridge.automation.listJobs()
      expect(Array.isArray(cronJobs)).toBe(true)

      const devices = await bridge.devices.listDevices()
      expect(Array.isArray(devices)).toBe(true)

      const models = await bridge.providers.listModels()
      expect(Array.isArray(models)).toBe(true)

      const memStatus = await bridge.memory.getStatus()
      expect(memStatus).toBeDefined()
    } finally {
      await bridge.gateway.stop()
      expect(bridge.gateway.getStatus().state).toBe("stopped")
      rmSync(tempStateDir, { recursive: true, force: true })
    }
  }, 30_000)
})
