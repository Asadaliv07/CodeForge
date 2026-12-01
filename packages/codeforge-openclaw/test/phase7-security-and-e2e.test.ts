import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  OpenClawBackupManager,
  resolveDefaultUpstreamRoot,
  testProviderConnection,
} from "../src/index.js"

describe("Phase 7 Independent Security & E2E Acceptance", () => {
  test("P7-01 regression: once grants are never hydrated across restart, session grants remain isolated", () => {
    const broker = new CrossEnginePermissionBroker()
    broker.hydrate(
      [
        {
          id: "g-once",
          subjectType: "agent",
          subjectId: "main",
          action: "codeforge:terminal.exec",
          decision: "allow",
          scope: "once",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
        {
          id: "g-ses-a",
          subjectType: "agent",
          subjectId: "main",
          action: "codeforge:file.write",
          decision: "allow",
          scope: "session",
          sessionId: "ses-A",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
      [],
    )

    // "once" grant must NOT be hydrated across restart
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "main",
        action: "codeforge:terminal.exec",
      }).allowed,
    ).toBe(false)

    // "session" grant works for ses-A, denied/ask for ses-B
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "main",
        sessionId: "ses-A",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "main",
        sessionId: "ses-B",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(false)
  })

  test("P7-03 regression: ProviderValidator blocks SSRF metadata URLs and reports inferenceVerified=false", async () => {
    const ssrf = await testProviderConnection({
      provider: "openai-compatible",
      apiKey: "sk-test",
      baseUrl: "http://169.254.169.254/latest/meta-data",
    })
    expect(ssrf.state).toBe("unsupported")
    expect(ssrf.ok).toBe(false)

    const fileScheme = await testProviderConnection({
      provider: "openai-compatible",
      apiKey: "sk-test",
      baseUrl: "file:///etc/passwd",
    })
    expect(fileScheme.state).toBe("unsupported")

    const listed = await testProviderConnection({
      provider: "openai",
      apiKey: "sk-valid",
      model: "gpt-4o",
      fetchFn: (async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), { status: 200 })) as unknown as typeof fetch,
    })
    expect(listed.capabilitiesVerified.credentialValid).toBe(true)
    expect(listed.capabilitiesVerified.modelListed).toBe(true)
    expect(listed.capabilitiesVerified.inferenceVerified).toBe(false)
  })

  test("Full local E2E user journey: install -> gateway -> WS v4 -> pending perm -> delegate -> revoke -> backup -> stop", async () => {
    const tempState = mkdtempSync(join(tmpdir(), "oc-p7-e2e-"))
    const backupDir = mkdtempSync(join(tmpdir(), "oc-p7-bk-"))
    const port = 19350 + Math.floor(Math.random() * 150)

    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port,
      bind: "loopback",
      autoRestart: false,
      stateDir: tempState,
    })

    try {
      const inst = await bridge.installer.install()
      expect(["installed", "stopped"]).toContain(inst.state)

      const gw = await bridge.gateway.start()
      expect(gw.state).toBe("running")
      expect(gw.connected).toBe(true)

      // Deny one pending request, approve another
      const reqDenied = bridge.permissions.createPendingRequest({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "e2e-agent",
        action: "codeforge:terminal.exec",
        reason: "E2E deny test",
      })
      bridge.permissions.resolvePendingRequest({ id: reqDenied.id, decision: "deny", scope: "deny" })
      expect(
        bridge.permissions.evaluate({
          sourceEngine: "openclaw",
          targetEngine: "codeforge",
          subjectType: "agent",
          subjectId: "e2e-agent",
          action: "codeforge:terminal.exec",
        }).allowed,
      ).toBe(false)

      // Approve permanent grant, execute delegation, then revoke
      const grant = bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "e2e-agent",
        action: "codeforge:delegate_coding",
        decision: "allow",
        scope: "permanent",
      })
      bridge.unified.registerCodingExecutor(async (input) => ({
        sessionId: input.sessionId ?? "ses_e2e_1",
        summary: "E2E coding complete",
      }))
      const del1 = await bridge.unified.delegateCodingTask({
        requestId: "e2e-del-1",
        openclawSessionKey: "e2e:1",
        openclawAgentId: "e2e-agent",
        workspaceDir: tempState,
        prompt: "Verify E2E",
      })
      expect(del1.status).toBe("completed")

      // Revoke and verify subsequent delegation is denied under strict profile
      expect(bridge.permissions.revokeGrant(grant.id)).toBe(true)
      bridge.permissions.setPolicy({ profile: "strict" })
      const del2 = await bridge.unified.delegateCodingTask({
        requestId: "e2e-del-2",
        openclawSessionKey: "e2e:2",
        openclawAgentId: "e2e-agent",
        workspaceDir: tempState,
        prompt: "Should be denied after revoke",
      })
      expect(del2.status).toBe("denied")

      // Backup & verify
      const bkMgr = new OpenClawBackupManager(backupDir)
      const bk = bkMgr.createBackup({
        policy: bridge.permissions.getPolicy(),
        grants: bridge.permissions.listGrants(),
        sessionLinks: bridge.sessions.listLinks(),
      })
      expect(bk.valid).toBe(true)
      expect(bkMgr.previewBackup(bk.id).sessionLinkCount).toBe(1)

      // Diagnostics
      const diag = await bridge.runtime.buildDiagnostics(bridge.gateway.getStatus(), bridge.gateway.getLogs(50))
      expect(diag.gateway.connected).toBe(true)
    } finally {
      await bridge.gateway.stop()
      expect(bridge.gateway.getStatus().state).toBe("stopped")
      rmSync(tempState, { recursive: true, force: true })
      rmSync(backupDir, { recursive: true, force: true })
    }
  }, 45_000)
})

