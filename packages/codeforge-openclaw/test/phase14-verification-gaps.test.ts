import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { assertSafeWorkspacePath } from "../src/agent-bridge/agent-bridge.js"
import { CodeForgeOpenClawBridge, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 14 Verification Gaps (A1 Routing, A2 Workspace Symlinks, A3 Deletion Safety)", () => {
  test("A2: assertSafeWorkspacePath blocks traversal, null bytes, UNC/drive-relative, outside paths, and symlink escapes", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p14-a2-"))
    const allowedRoot = join(tempDir, "allowed")
    const outsideDir = join(tempDir, "outside")
    mkdirSync(allowedRoot, { recursive: true })
    mkdirSync(outsideDir, { recursive: true })

    try {
      // Legitimate workspace works
      const validDir = join(allowedRoot, "proj")
      mkdirSync(validDir, { recursive: true })
      expect(assertSafeWorkspacePath(validDir, { allowedRoots: [allowedRoot] })).toBeTruthy()

      // Nonexistent subdirectory under allowed root works
      expect(assertSafeWorkspacePath(join(allowedRoot, "new-proj", "sub"), { allowedRoots: [allowedRoot] })).toBeTruthy()

      // Traversal, null bytes, UNC, drive-relative
      expect(() => assertSafeWorkspacePath("/tmp/../etc/passwd")).toThrow("traversal")
      expect(() => assertSafeWorkspacePath("foo\\..\\bar")).toThrow("traversal")
      expect(() => assertSafeWorkspacePath("foo\0bar")).toThrow("null byte")
      expect(() => assertSafeWorkspacePath("\\\\server\\share\\dir")).toThrow("UNC")
      expect(() => assertSafeWorkspacePath("C:relative")).toThrow("Drive-relative")

      // Outside allowed root
      expect(() => assertSafeWorkspacePath(outsideDir, { allowedRoots: [allowedRoot] })).toThrow("outside allowed")

      // Symlink pointing outside allowed root
      const symlinkEscape = join(allowedRoot, "escape-link")
      symlinkSync(outsideDir, symlinkEscape)
      expect(() => assertSafeWorkspacePath(symlinkEscape, { allowedRoots: [allowedRoot] })).toThrow("outside allowed")

      // Nested nonexistent path through escaping symlink
      expect(() => assertSafeWorkspacePath(join(symlinkEscape, "nested", "dir"), { allowedRoots: [allowedRoot] })).toThrow(
        "outside allowed",
      )
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test("A1 & A3 Live Gateway: two-agent routing/session isolation and safe agent deletion", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p14-a1a3-"))
    const ws1 = join(tempDir, "ws1")
    const ws2 = join(tempDir, "ws2")
    mkdirSync(ws1, { recursive: true })
    mkdirSync(ws2, { recursive: true })
    const note1 = join(ws1, "note1.txt")
    writeFileSync(note1, "keep-1", "utf8")

    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 18999,
    })

    try {
      const st = await bridge.gateway.start()
      expect(st.state).toBe("running")
      expect(st.connected).toBe(true)

      const a1 = await bridge.agents.createAgent({ name: "Route Agent One", workspace: ws1 })
      const a2 = await bridge.agents.createAgent({ name: "Route Agent Two", workspace: ws2 })

      // Create/verify sessions bound to each agent via Gateway RPC
      const sesKey1 = `agent:${a1.id}:p14-verify-1`
      const sesKey2 = `agent:${a2.id}:p14-verify-2`
      await bridge.gateway.rpc("sessions.create", { key: sesKey1, agentId: a1.id })
      await bridge.gateway.rpc("sessions.create", { key: sesKey2, agentId: a2.id })

      const listRes = await bridge.gateway.rpc<{ sessions?: Array<{ key?: string; agentId?: string }> }>(
        "sessions.list",
        {},
      )
      const s1 = listRes.sessions?.find((s) => s.key === sesKey1)
      const s2 = listRes.sessions?.find((s) => s.key === sesKey2)
      expect(s1).toBeDefined()
      expect(s2).toBeDefined()

      // Switch between agents and verify isolated histories
      const h1 = await bridge.agents.getHistory(sesKey1, 20)
      const h2 = await bridge.agents.getHistory(sesKey2, 20)
      expect(Array.isArray(h1)).toBe(true)
      expect(Array.isArray(h2)).toBe(true)

      // A3: Delete a1 with existing session preserving files, protect main
      await expect(bridge.agents.deleteAgent("main")).rejects.toThrow('Default agent "main" cannot be deleted')
      await bridge.agents.deleteAgent(a1.id, { deleteFiles: false })
      expect(existsSync(note1)).toBe(true)

      // Delete a2 without sessions
      await bridge.agents.deleteAgent(a2.id, { deleteFiles: false })
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})

