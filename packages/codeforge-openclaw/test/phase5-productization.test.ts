import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CodeForgeOpenClawBridge, OpenClawBackupManager, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 5 Productization Services", () => {
  test("RuntimeDetector detects upstream OpenClaw, Node.js compatibility, and builds redacted diagnostics", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19660,
      autoRestart: false,
    })

    const report = await bridge.runtime.detect()
    expect(report.upstreamPresent).toBe(true)
    expect(report.upstreamBuilt).toBe(true)
    expect(report.nodeCompatible).toBe(true)
    expect(report.upstreamVersion).toBe("2026.11.10")
    expect(report.upstreamCommit).toBe("4259c738dd7588f9c868dc58179fe1c76135af51")

    const diag = await bridge.runtime.buildDiagnostics(bridge.gateway.getStatus(), [
      { stream: "supervisor", message: "Bearer secret_tok_12345" },
    ])
    expect(diag.schemaVersion).toBe(1)
    expect(diag.recentLogs[0]).toContain("[REDACTED]")
    expect(diag.recentLogs[0]).not.toContain("secret_tok_12345")
  })

  test("BackupManager creates, verifies, restores, and detects tampered backups", () => {
    const dir = mkdtempSync(join(tmpdir(), "openclaw-backup-test-"))
    try {
      const mgr = new OpenClawBackupManager(dir)
      const created = mgr.createBackup({
        policy: { profile: "balanced", paused: false, lockdown: false },
        grants: [],
        sessionLinks: [],
      })
      expect(created.valid).toBe(true)

      const list = mgr.listBackups()
      expect(list.length).toBe(1)
      expect(list[0]?.id).toBe(created.id)

      const loaded = mgr.verifyAndLoadBackup(created.id)
      expect(loaded.policy.profile).toBe("balanced")

      // Tamper with backup file and verify sha256 rejection
      writeFileSync(created.filePath, JSON.stringify({ sha256: "badhash", payload: loaded }), "utf8")
      expect(() => mgr.verifyAndLoadBackup(created.id)).toThrow(/integrity check failed/i)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("UpstreamUpdateManager verifies clean upstream working tree", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19661,
      autoRestart: false,
    })
    const up = await bridge.upstream.checkStatus(false)
    expect(up.version).toBe("2026.11.10")
    expect(up.workingTreeClean).toBe(true)
  })
})

