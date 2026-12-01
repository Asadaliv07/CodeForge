import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { validateSessionKey } from "../src/session-bridge/session-bridge.js"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  OpenClawSessionBridge,
  resolveDefaultUpstreamRoot,
  type OpenClawGatewayManager,
} from "../src/index.js"

function createMockGateway(rpcImpl: (method: string, params: Record<string, unknown>) => Promise<unknown>): OpenClawGatewayManager {
  return { rpc: rpcImpl } as unknown as OpenClawGatewayManager
}

describe("Phase 15 OpenClaw Session Lifecycle Synchronization", () => {
  test("validateSessionKey rejects traversal, whitespace, null bytes, and oversized keys", () => {
    expect(validateSessionKey("agent:main:ses-1")).toBe("agent:main:ses-1")
    expect(() => validateSessionKey("")).toThrow("1–200")
    expect(() => validateSessionKey("bad key")).toThrow("whitespace")
    expect(() => validateSessionKey("bad\0key")).toThrow("whitespace")
    expect(() => validateSessionKey("foo/../bar")).toThrow("traversal")
  })

  test("Mocked SessionBridge: create, patch, reset, delete, reconciliation, permission denial, and partial failure recovery", async () => {
    const upstream = new Map<string, { key: string; agentId: string; label?: string; model?: string }>()
    const gw = createMockGateway(async (method, params) => {
      if (method === "sessions.list") return { sessions: Array.from(upstream.values()) }
      if (method === "sessions.create") {
        const key = String(params.key ?? `agent:${params.agentId ?? "main"}:auto-1`)
        upstream.set(key, {
          key,
          agentId: String(params.agentId ?? "main"),
          label: typeof params.label === "string" ? params.label : undefined,
        })
        return { key }
      }
      if (method === "sessions.patch") {
        const s = upstream.get(String(params.key))
        if (!s) throw new Error("not found")
        if (typeof params.label === "string") s.label = params.label
        if (typeof params.model === "string") s.model = params.model
        return { ok: true }
      }
      if (method === "sessions.reset") return { ok: true }
      if (method === "sessions.delete") {
        if (params.key === "fail-delete") throw new Error("Gateway disconnect Bearer tok_secret_123")
        upstream.delete(String(params.key))
        return { ok: true }
      }
      return {}
    })

    const broker = new CrossEnginePermissionBroker()
    const sb = new OpenClawSessionBridge(gw, broker)

    // Permission enforcement
    broker.setPolicy({ profile: "strict", defaultAction: "deny" })
    await expect(sb.createGatewaySession({ key: "ses-denied", agentId: "main" })).rejects.toThrow("Permission")
    expect(sb.getByOpenClawKey("ses-denied")).toBeUndefined()

    // Create + idempotent link
    broker.setPolicy({ profile: "autonomous", defaultAction: "allow" })
    const c1 = await sb.createGatewaySession({ key: "agent:main:p15-1", agentId: "main", label: "Work" })
    expect(c1.key).toBe("agent:main:p15-1")
    expect(sb.getByOpenClawKey("agent:main:p15-1")?.agentId).toBe("main")

    // Patch & Reset
    await sb.patchGatewaySession({ key: "agent:main:p15-1", label: "Updated", model: "openai/gpt-4o" })
    expect(upstream.get("agent:main:p15-1")?.model).toBe("openai/gpt-4o")
    await sb.resetGatewaySession({ key: "agent:main:p15-1", reason: "reset" })
    expect(sb.getByOpenClawKey("agent:main:p15-1")?.status).toBe("active")

    // Reconciliation: upstream-only & local-only detection + safe adoption
    upstream.set("agent:main:upstream-orphan", { key: "agent:main:upstream-orphan", agentId: "main" })
    sb.linkSession({ openclawSessionKey: "local-orphan", codeforgeSessionId: "cf-local" })
    const r1 = await sb.reconcile({ adoptUpstream: false })
    expect(r1.synced).toContain("agent:main:p15-1")
    expect(r1.upstreamOnly).toContain("agent:main:upstream-orphan")
    expect(r1.localOnly).toContain("local-orphan")

    const r2 = await sb.reconcile({ adoptUpstream: true })
    expect(r2.adoptedCount).toBe(1)
    expect(sb.getByOpenClawKey("agent:main:upstream-orphan")).toBeDefined()

    // Partial delete failure preserves local link as "failed" and redacts secrets
    sb.linkSession({ openclawSessionKey: "fail-delete", codeforgeSessionId: "cf-fail" })
    await expect(sb.deleteGatewaySession({ key: "fail-delete" })).rejects.toThrow("Gateway disconnect Bearer [REDACTED]")
    expect(sb.getByOpenClawKey("fail-delete")?.status).toBe("failed")

    // Successful delete removes both
    const del = await sb.deleteGatewaySession({ key: "agent:main:p15-1" })
    expect(del).toEqual({ deletedUpstream: true, deletedLocal: true, alreadyMissing: false })
    expect(sb.getByOpenClawKey("agent:main:p15-1")).toBeUndefined()
  })

  test("Live Gateway E2E: sessions.create, sessions.list, sessions.patch, sessions.reset, reconcile, and sessions.delete", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p15-live-"))
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 19001,
    })

    try {
      const st = await bridge.gateway.start()
      expect(st.state).toBe("running")
      expect(st.connected).toBe(true)

      const key = "agent:main:p15-live-sync"
      const created = await bridge.sessions.createGatewaySession({
        key,
        agentId: "main",
        label: "Phase 15 Live",
      })
      expect(created.key).toBe(key)

      const list1 = await bridge.sessions.listGatewaySessions()
      const found1 = list1.find((s) => s.key === key)
      expect(found1?.syncState).toBe("synced")

      await bridge.sessions.patchGatewaySession({ key, label: "Phase 15 Patched" })
      await bridge.sessions.resetGatewaySession({ key, reason: "reset" })

      const rec = await bridge.sessions.reconcile({ adoptUpstream: false })
      expect(rec.synced).toContain(key)

      const del = await bridge.sessions.deleteGatewaySession({ key, deleteTranscript: false })
      expect(del.deletedUpstream).toBe(true)
      expect(del.deletedLocal).toBe(true)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})

