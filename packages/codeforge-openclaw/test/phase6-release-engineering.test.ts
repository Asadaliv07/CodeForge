import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  decryptBackupSecrets,
  OpenClawBackupManager,
  OpenClawUpstreamManager,
  resolveDefaultUpstreamRoot,
  testProviderConnection,
} from "../src/index.js"

describe("Phase 6 Release Engineering & Security", () => {
  test("InstallationManager detects, verifies idempotently, and handles missing upstream", async () => {
    const tempState = mkdtempSync(join(tmpdir(), "oc-inst-"))
    try {
      const bridge = new CodeForgeOpenClawBridge({
        upstreamRoot: resolveDefaultUpstreamRoot(),
        port: 19670,
        autoRestart: false,
        stateDir: tempState,
      })
      const st = await bridge.installer.getStatus()
      expect(["installed", "stopped"]).toContain(st.state)
      expect(st.detection.upstreamBuilt).toBe(true)

      const verified = await bridge.installer.install()
      expect(["installed", "stopped"]).toContain(verified.state)

      // Uninstall preserving user data by default
      const un = await bridge.installer.uninstall({ removeUserData: false })
      expect(un.uninstalled).toBe(true)
      expect(un.removedUserData).toBe(false)

      // Missing upstream fails cleanly
      const missingBridge = new CodeForgeOpenClawBridge({
        upstreamRoot: join(tempState, "nonexistent"),
        port: 19671,
        autoRestart: false,
        stateDir: tempState,
      })
      await expect(missingBridge.installer.install()).rejects.toThrow(/missing/i)
    } finally {
      rmSync(tempState, { recursive: true, force: true })
    }
  })

  test("PermissionBroker enforces once, session isolation, pending requests, and filtered audit", () => {
    const broker = new CrossEnginePermissionBroker()

    // Pending request workflow
    const req = broker.createPendingRequest({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "assistant-1",
      sessionId: "ses-A",
      action: "codeforge:terminal.exec",
      resource: "git status",
      reason: "Inspect repo status",
    })
    expect(broker.listPendingRequests().length).toBe(1)

    // Approve once
    const resolved = broker.resolvePendingRequest({ id: req.id, decision: "allow", scope: "once" })
    expect(resolved.request.status).toBe("approved")
    expect(broker.listPendingRequests().length).toBe(0)

    // First evaluation allowed, second denied/ask because scope was "once"
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "assistant-1",
        sessionId: "ses-A",
        action: "codeforge:terminal.exec",
      }).allowed,
    ).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "assistant-1",
        sessionId: "ses-A",
        action: "codeforge:terminal.exec",
      }).allowed,
    ).toBe(false)

    // Session-scoped grant never leaks to ses-B
    broker.setGrant({
      subjectType: "agent",
      subjectId: "assistant-1",
      sessionId: "ses-A",
      scope: "session",
      action: "codeforge:file.write",
      decision: "allow",
    })
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "assistant-1",
        sessionId: "ses-A",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(true)
    expect(
      broker.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "assistant-1",
        sessionId: "ses-B",
        action: "codeforge:file.write",
      }).allowed,
    ).toBe(false)

    // Filtered audit
    const deniedAudit = broker.listAudit(50, { decision: "ask", action: "terminal.exec" })
    expect(deniedAudit.length).toBeGreaterThanOrEqual(1)
  })

  test("ProviderValidator (controlled mock fetchFn) handles missing key, auth failure, rate limit, model mismatch, and valid connection", async () => {
    const missing = await testProviderConnection({ provider: "openai", apiKey: "" })
    expect(missing.state).toBe("not_configured")

    const authFail = await testProviderConnection({
      provider: "openai",
      apiKey: "sk-test-invalid",
      fetchFn: (async () => new Response("Unauthorized", { status: 401 })) as unknown as typeof fetch,
    })
    expect(authFail.state).toBe("auth_failed")

    const rateLimited = await testProviderConnection({
      provider: "anthropic",
      apiKey: "sk-ant-test",
      fetchFn: (async () => new Response("Too Many Requests", { status: 429 })) as unknown as typeof fetch,
    })
    expect(rateLimited.state).toBe("rate_limited")

    const modelMismatch = await testProviderConnection({
      provider: "openai",
      apiKey: "sk-valid",
      model: "nonexistent-model",
      fetchFn: (async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), { status: 200 })) as unknown as typeof fetch,
    })
    expect(modelMismatch.state).toBe("model_unavailable")

    const ok = await testProviderConnection({
      provider: "openai",
      apiKey: "sk-valid",
      model: "gpt-4o",
      fetchFn: (async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o" }] }), { status: 200 })) as unknown as typeof fetch,
    })
    expect(ok.state).toBe("connected")
    expect(ok.ok).toBe(true)
    expect(ok.discoveredModels).toContain("gpt-4o")
  })

  test("BackupManager supports encrypted secrets, preview, delete, and blocks path traversal", () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-p6-bk-"))
    try {
      const mgr = new OpenClawBackupManager(dir)
      expect(() => mgr.verifyAndLoadBackup("../../etc/passwd")).toThrow(/Invalid backup ID/i)

      const created = mgr.createBackup({
        policy: { profile: "balanced", paused: false, lockdown: false },
        grants: [],
        sessionLinks: [],
        secrets: { OPENAI_API_KEY: "sk-secret-123" },
        encryptionPassword: "strong-passphrase-99",
      })
      expect(created.includesSecrets).toBe(true)

      const preview = mgr.previewBackup(created.id)
      expect(preview.includesSecrets).toBe(true)

      const loaded = mgr.verifyAndLoadBackup(created.id)
      const decrypted = decryptBackupSecrets(loaded.encryptedSecrets!, "strong-passphrase-99")
      expect(decrypted.OPENAI_API_KEY).toBe("sk-secret-123")

      expect(mgr.deleteBackup(created.id)).toBe(true)
      expect(mgr.listBackups().length).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("UpstreamManager manages channels and rejects rollback without prior commit", async () => {
    const mgr = new OpenClawUpstreamManager(resolveDefaultUpstreamRoot())
    expect(mgr.getChannel()).toBe("stable")
    expect(mgr.setChannel("preview")).toBe("preview")
    await expect(mgr.rollback()).rejects.toThrow(/No previous upstream commit/i)
  })
})
