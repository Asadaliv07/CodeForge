import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { redactObjectSecrets, redactSecrets } from "../src/lifecycle/process-supervisor.js"
import {
  CodeForgeOpenClawBridge,
  OpenClawBackupManager,
  OpenClawRuntimeDetector,
  resolveDefaultUpstreamRoot,
} from "../src/index.js"

describe("Phase 11 Beta Stability Audit", () => {
  test("Section 2: redactSecrets & redactObjectSecrets cover all 12 secret formats, nested objects, arrays, multiline, and large logs", async () => {
    const multiline = [
      "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def",
      "sk-proj-1234567890abcdefghij",
      "AIzaSyFakeGoogleGeminiKey1234567890",
      "sk-ant-api03-1234567890abcdefghij",
      "Authorization: Basic dXNlcjpwYXNzd29yZA==",
      "Cookie: sid=cookie-secret-val; theme=dark",
      "Set-Cookie: sid=set-cookie-secret; HttpOnly",
      "123456789:ABCdefGHIjklMNOpqrsTUVwxyz1234567890",
      "OPENCLAW_GATEWAY_TOKEN=gw-tok-secret-999",
      "password=my-db-pass secret=top-secret-val",
      "https://api.example.com/cb?token=url-tok-123&api_key=url-key-456&ok=true",
      '{"apiKey":"json-key-789","access_token":"json-acc-000","port":18789}',
      "non-sensitive: nodeVersion=v26.13.1 port=18789 state=running hostRssMb=21.5",
    ].join("\n")

    const redacted = redactSecrets(multiline)
    for (const secret of [
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      "sk-proj-1234567890abcdefghij",
      "AIzaSyFakeGoogleGeminiKey1234567890",
      "sk-ant-api03-1234567890abcdefghij",
      "dXNlcjpwYXNzd29yZA==",
      "cookie-secret-val",
      "set-cookie-secret",
      "ABCdefGHIjklMNOpqrsTUVwxyz1234567890",
      "gw-tok-secret-999",
      "my-db-pass",
      "top-secret-val",
      "url-tok-123",
      "url-key-456",
      "json-key-789",
      "json-acc-000",
    ]) {
      expect(redacted).not.toContain(secret)
    }

    // Non-sensitive diagnostics preserved
    expect(redacted).toContain("nodeVersion=v26.13.1")
    expect(redacted).toContain("port=18789")
    expect(redacted).toContain("state=running")
    expect(redacted).toContain("hostRssMb=21.5")

    // Nested objects & arrays
    const nested = redactObjectSecrets({
      provider: { apiKey: "raw-nested-key", endpoint: "https://api.openai.com/v1" },
      headers: ["Authorization: Bearer abc.def.ghi", { cookie: "raw-cookie" }],
      port: 18789,
    })
    expect(nested.provider.apiKey).toBe("[REDACTED]")
    expect(nested.provider.endpoint).toBe("https://api.openai.com/v1")
    expect(nested.headers[0]).toBe("Authorization: [REDACTED]")
    expect((nested.headers[1] as { cookie: string }).cookie).toBe("[REDACTED]")
    expect(nested.port).toBe(18789)

    // Large log input (500 lines) capped at 100 in buildDiagnostics & no private session content
    const largeLogs = Array.from({ length: 500 }, (_, i) => ({
      stream: "stdout",
      message: `line=${i} OPENCLAW_GATEWAY_TOKEN=gw-line-${i}`,
    }))
    const detector = new OpenClawRuntimeDetector(resolveDefaultUpstreamRoot(), 18789)
    const diag = await detector.buildDiagnostics(
      {
        state: "running",
        pid: 1234,
        port: 18789,
        wsUrl: "ws://127.0.0.1:18789",
        startedAt: Date.now(),
        uptimeMs: 1000,
        restartCount: 0,
        lastError: null,
        rpcConnected: true,
        authTokenPresent: true,
      },
      largeLogs,
    )
    expect(diag.recentLogs.length).toBe(100)
    expect(diag.recentLogs.join("\n")).not.toContain("gw-line-")
    expect((diag as unknown as Record<string, unknown>).sessions).toBeUndefined()
    expect((diag as unknown as Record<string, unknown>).prompts).toBeUndefined()
  })

  test("Section 3: Permission enforcement E2E (deny, ask/approve, once, session isolation, expiry, revoke, restart, concurrency, audit)", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p11-perm-"))
    try {
      const bridge = new CodeForgeOpenClawBridge({
        upstreamRoot: resolveDefaultUpstreamRoot(),
        stateDir: tempDir,
        port: 18991,
      })

      let execCount = 0
      bridge.unified.registerCodingExecutor(async (input) => {
        execCount += 1
        return { sessionId: input.sessionId ?? `ses-${execCount}`, summary: `ok-${execCount}` }
      })

      // 1. Protected execution is blocked without approval under strict policy
      bridge.permissions.setPolicy({ profile: "strict", defaultAction: "ask" })
      const req1 = await bridge.unified.delegateCodingTask({
        requestId: "p11-del-1",
        openclawSessionKey: "oc-ses-A",
        openclawAgentId: "agent-alpha",
        workspaceDir: tempDir,
        prompt: "Task 1",
      })
      expect(req1.status).toBe("denied")
      expect(bridge.permissions.listAudit(10).some((a) => a.decision === "ask")).toBe(true)
      expect(execCount).toBe(0)

      // 2. Denied request cannot execute
      bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "agent-alpha",
        action: "codeforge:delegate_coding",
        decision: "deny",
        scope: "permanent",
      })
      const denied = await bridge.unified.delegateCodingTask({
        requestId: "p11-del-denied",
        openclawSessionKey: "oc-ses-A",
        openclawAgentId: "agent-alpha",
        workspaceDir: tempDir,
        prompt: "Denied task",
      })
      expect(denied.status).toBe("denied")
      expect(execCount).toBe(0)

      // 3. One-time ("once") approval cannot be reused
      const onceGrant = bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "agent-once",
        action: "codeforge:delegate_coding",
        decision: "allow",
        scope: "once",
      })
      const once1 = await bridge.unified.delegateCodingTask({
        requestId: "p11-once-1",
        openclawSessionKey: "oc-ses-once",
        openclawAgentId: "agent-once",
        workspaceDir: tempDir,
        prompt: "Once 1",
      })
      expect(once1.status).toBe("completed")
      expect(execCount).toBe(1)

      const once2 = await bridge.unified.delegateCodingTask({
        requestId: "p11-once-2",
        openclawSessionKey: "oc-ses-once",
        openclawAgentId: "agent-once",
        workspaceDir: tempDir,
        prompt: "Once 2",
      })
      expect(once2.status).toBe("denied")
      expect(execCount).toBe(1)
      expect(onceGrant.scope).toBe("once")

      // 4. Session grants cannot cross session boundaries
      bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "agent-ses",
        action: "codeforge:delegate_coding",
        decision: "allow",
        scope: "session",
        sessionId: "oc-ses-A",
      })
      const sesA = await bridge.unified.delegateCodingTask({
        requestId: "p11-ses-a",
        openclawSessionKey: "oc-ses-A",
        openclawAgentId: "agent-ses",
        workspaceDir: tempDir,
        prompt: "Session A",
      })
      expect(sesA.status).toBe("completed")
      const sesB = await bridge.unified.delegateCodingTask({
        requestId: "p11-ses-b",
        openclawSessionKey: "oc-ses-B",
        openclawAgentId: "agent-ses",
        workspaceDir: tempDir,
        prompt: "Session B",
      })
      expect(sesB.status).toBe("denied")

      // 5. Temporary grants expire
      const tempGrant = bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "agent-temp",
        action: "codeforge:delegate_coding",
        decision: "allow",
        scope: "temporary",
        expiresAt: Date.now() - 1000,
      })
      const tempEval = bridge.permissions.evaluate({
        sourceEngine: "openclaw",
        targetEngine: "codeforge",
        subjectType: "agent",
        subjectId: "agent-temp",
        action: "codeforge:delegate_coding",
      })
      expect(tempEval.allowed).toBe(false)

      // 6. Revocation is effective immediately
      const permGrant = bridge.permissions.setGrant({
        subjectType: "agent",
        subjectId: "agent-rev",
        action: "codeforge:delegate_coding",
        decision: "allow",
        scope: "permanent",
      })
      expect(bridge.permissions.revokeGrant(permGrant.id)).toBe(true)
      const afterRevoke = await bridge.unified.delegateCodingTask({
        requestId: "p11-rev",
        openclawSessionKey: "oc-ses-rev",
        openclawAgentId: "agent-rev",
        workspaceDir: tempDir,
        prompt: "After revoke",
      })
      expect(afterRevoke.status).toBe("denied")

      // 7. Restart hydration does not restore expired or once grants
      const restarted = new CodeForgeOpenClawBridge({
        upstreamRoot: resolveDefaultUpstreamRoot(),
        stateDir: tempDir,
        port: 18992,
      })
      restarted.permissions.setPolicy({ profile: "strict", defaultAction: "ask" })
      restarted.permissions.hydrate([onceGrant, tempGrant], [])
      expect(
        restarted.permissions.evaluate({
          sourceEngine: "openclaw",
          targetEngine: "codeforge",
          subjectType: "agent",
          subjectId: "agent-once",
          action: "codeforge:delegate_coding",
        }).allowed,
      ).toBe(false)
      expect(
        restarted.permissions.evaluate({
          sourceEngine: "openclaw",
          targetEngine: "codeforge",
          subjectType: "agent",
          subjectId: "agent-temp",
          action: "codeforge:delegate_coding",
        }).allowed,
      ).toBe(false)

      // 8. Concurrent requests cannot bypass approval
      const [c1, c2] = await Promise.all([
        bridge.unified.delegateCodingTask({
          requestId: "p11-conc-1",
          openclawSessionKey: "oc-ses-conc",
          openclawAgentId: "agent-conc",
          workspaceDir: tempDir,
          prompt: "Concurrent 1",
        }),
        bridge.unified.delegateCodingTask({
          requestId: "p11-conc-2",
          openclawSessionKey: "oc-ses-conc",
          openclawAgentId: "agent-conc",
          workspaceDir: tempDir,
          prompt: "Concurrent 2",
        }),
      ])
      expect(c1.status).toBe("denied")
      expect(c2.status).toBe("denied")

      // 9. Audit log records outcomes
      const audit = bridge.permissions.listAudit(50)
      expect(audit.some((a) => a.decision === "deny")).toBe(true)
      expect(audit.some((a) => a.decision === "allow")).toBe(true)
      expect(audit.some((a) => a.decision === "ask")).toBe(true)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test("Section 4: Backup creation, integrity, preview, corruption detection, path traversal guard, and unrelated file preservation", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p11-backup-"))
    try {
      const unrelatedPath = join(tempDir, "user-notes.txt")
      writeFileSync(unrelatedPath, "keep-me-intact", "utf8")

      const mgr = new OpenClawBackupManager(tempDir)
      const created = mgr.createBackup({
        policy: { profile: "strict", defaultAction: "ask", syncToOpenClaw: true, updatedAt: Date.now() },
        grants: [
          {
            id: "g-1",
            subjectType: "agent",
            subjectId: "main",
            action: "codeforge:file.read",
            decision: "allow",
            scope: "permanent",
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        sessionLinks: [],
      })

      expect(created.valid).toBe(true)
      expect(created.sha256.length).toBe(64)

      const preview = mgr.previewBackup(created.id)
      expect(preview.activeGrantCount).toBe(1)
      expect(preview.policy.profile).toBe("strict")

      // Path traversal rejected
      expect(() => mgr.previewBackup("../../etc/passwd")).toThrow()
      expect(() => mgr.deleteBackup("../escape")).toThrow()

      // Corrupted backup rejected via SHA-256 mismatch
      const backupFile = join(tempDir, `${created.id}.json`)
      const raw = JSON.parse(readFileSync(backupFile, "utf8")) as { sha256: string; payload: Record<string, unknown> }
      raw.payload.schemaVersion = 999
      writeFileSync(backupFile, JSON.stringify(raw), "utf8")
      expect(() => mgr.previewBackup(created.id)).toThrow()

      // Unrelated user file untouched
      expect(readFileSync(unrelatedPath, "utf8")).toBe("keep-me-intact")
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
