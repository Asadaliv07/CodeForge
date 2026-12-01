import { describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { hardenCredentialStoragePermissions } from "../src/lifecycle/process-supervisor.js"
import { CodeForgeOpenClawBridge, OpenClawBackupManager, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 13.1 Provider Credential Storage Security Hardening", () => {
  test("hardenCredentialStoragePermissions restricts stateDir to 0700 and auth-profiles.json/openclaw.json to 0600", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p131-perms-"))
    try {
      const agentDir = join(tempDir, "agents", "main", "agent")
      mkdirSync(agentDir, { recursive: true, mode: 0o755 })
      const authFile = join(agentDir, "auth-profiles.json")
      const cfgFile = join(tempDir, "openclaw.json")
      writeFileSync(authFile, JSON.stringify({ profiles: {} }), { mode: 0o644 })
      writeFileSync(cfgFile, JSON.stringify({}), { mode: 0o644 })
      chmodSync(tempDir, 0o755)
      chmodSync(authFile, 0o644)
      chmodSync(cfgFile, 0o644)

      const res = hardenCredentialStoragePermissions(tempDir)
      expect(res.errors).toEqual([])
      expect(res.hardenedPaths).toBeGreaterThanOrEqual(3)

      if (process.platform !== "win32") {
        expect(statSync(tempDir).mode & 0o777).toBe(0o700)
        expect(statSync(authFile).mode & 0o777).toBe(0o600)
        expect(statSync(cfgFile).mode & 0o777).toBe(0o600)
      }

      // Missing directory handled safely without throwing
      const missingRes = hardenCredentialStoragePermissions(join(tempDir, "does-not-exist"))
      expect(missingRes.hardenedPaths).toBe(0)
      expect(missingRes.errors).toEqual([])
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test("BackupManager writes owner-only 0600 backups atomically without leaving .tmp files or exposing auth-profiles", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p131-bk-"))
    const backupDir = join(tempDir, "backups")
    try {
      const mgr = new OpenClawBackupManager(backupDir)
      const bk = mgr.createBackup({
        policy: { profile: "strict", defaultAction: "ask", syncToOpenClaw: true, updatedAt: Date.now() },
        grants: [],
        sessionLinks: [],
      })
      expect(bk.valid).toBe(true)
      expect(bk.includesSecrets).toBe(false)
      if (process.platform !== "win32") {
        expect(statSync(backupDir).mode & 0o777).toBe(0o700)
        expect(statSync(bk.filePath).mode & 0o777).toBe(0o600)
      }
      const files = readdirSync(backupDir)
      expect(files.some((f) => f.endsWith(".tmp"))).toBe(false)
      const content = readFileSync(bk.filePath, "utf8")
      expect(content).not.toContain("auth-profiles")
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test("Live Gateway credential lifecycle: save, update, multi-provider isolation, restart persistence, diagnostics redaction, and logout", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p131-live-"))
    const syntheticAnthropic1 = "sk-ant-api03-synthetic0000000000000001"
    const syntheticAnthropic2 = "sk-ant-api03-synthetic0000000000000002"
    const syntheticGemini = "AIzaSySyntheticTestKey0000000000000003"

    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 18997,
    })

    try {
      const st1 = await bridge.gateway.start()
      expect(st1.state).toBe("running")
      expect(st1.connected).toBe(true)

      // 1. Save two separate providers
      const savedAnt1 = await bridge.providers.setApiKey({ provider: "anthropic", apiKey: syntheticAnthropic1 })
      expect(savedAnt1.provider).toBe("anthropic")
      const savedGem = await bridge.providers.setApiKey({ provider: "gemini", apiKey: syntheticGemini })
      expect(savedGem.provider).toBe("gemini")

      // 2. Update Anthropic without overwriting Gemini
      const savedAnt2 = await bridge.providers.setApiKey({ provider: "anthropic", apiKey: syntheticAnthropic2 })
      expect(savedAnt2.provider).toBe("anthropic")

      // 3. Harden file permissions on stateDir & verify auth-profiles.json mode 0600
      const hardened = hardenCredentialStoragePermissions(tempDir)
      expect(hardened.errors).toEqual([])
      const authProfilePath = join(tempDir, "agents", "main", "agent", "auth-profiles.json")
      if (existsSync(authProfilePath) && process.platform !== "win32") {
        expect(statSync(authProfilePath).mode & 0o777).toBe(0o600)
      }

      // 4. Restart Gateway and verify persistence + zero secret leakage
      await bridge.gateway.stop()
      const st2 = await bridge.gateway.start()
      expect(st2.state).toBe("running")
      expect(st2.connected).toBe(true)

      const authStatus = await bridge.providers.getAuthStatus({ refresh: true })
      const authJson = JSON.stringify(authStatus)
      expect(authJson).not.toContain(syntheticAnthropic1)
      expect(authJson).not.toContain(syntheticAnthropic2)
      expect(authJson).not.toContain(syntheticGemini)

      const antProvider = authStatus.providers.find((p) => p.provider === "anthropic")
      const gemProvider = authStatus.providers.find((p) => p.provider === "gemini")
      expect(antProvider?.hasApiKey).toBe(true)
      expect(gemProvider?.hasApiKey).toBe(true)

      // 5. Diagnostics export & logs never contain synthetic keys
      const diag = await bridge.runtime.buildDiagnostics(bridge.gateway.getStatus(), bridge.gateway.getLogs(100))
      const diagJson = JSON.stringify(diag)
      expect(diagJson).not.toContain(syntheticAnthropic1)
      expect(diagJson).not.toContain(syntheticAnthropic2)
      expect(diagJson).not.toContain(syntheticGemini)

      // 6. Logout Anthropic and confirm Gemini remains configured
      const logoutRes = await bridge.providers.logoutProvider({ provider: "anthropic" })
      expect(logoutRes.removedProfiles).toBeGreaterThanOrEqual(1)
      const afterLogout = await bridge.providers.getAuthStatus({ refresh: true })
      expect(afterLogout.providers.find((p) => p.provider === "anthropic")?.hasApiKey).toBeFalsy()
      expect(afterLogout.providers.find((p) => p.provider === "gemini")?.hasApiKey).toBe(true)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})

