import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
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

describe("Phase 15.1 Independent Session Lifecycle Acceptance & Security Audit", () => {
  test("Concurrent createGatewaySession deduplicates in-flight RPCs, preserves existing links, and never fabricates links on timeout", async () => {
    let createCalls = 0
    let failNext = false
    const gw = createMockGateway(async (method, params) => {
      if (method === "sessions.create") {
        createCalls += 1
        if (failNext) throw new Error("Gateway RPC timeout")
        await new Promise((r) => setTimeout(r, 20))
        return { key: params.key ?? "agent:main:dedup" }
      }
      return {}
    })
    const sb = new OpenClawSessionBridge(gw, new CrossEnginePermissionBroker())

    // Concurrent calls with same key -> only 1 RPC
    const [r1, r2] = await Promise.all([
      sb.createGatewaySession({ key: "agent:main:concurrent-1", agentId: "main" }),
      sb.createGatewaySession({ key: "agent:main:concurrent-1", agentId: "main" }),
    ])
    expect(createCalls).toBe(1)
    expect(r1.link.id).toBe(r2.link.id)

    // Gateway timeout does NOT create a broken local link
    failNext = true
    await expect(sb.createGatewaySession({ key: "agent:main:timeout-1", idempotencyKey: "idem-t1" })).rejects.toThrow(
      "Gateway RPC timeout",
    )
    expect(sb.getByOpenClawKey("agent:main:timeout-1")).toBeUndefined()

    // Retry with same idempotencyKey succeeds and preserves existing codeforgeSessionId on re-adoption
    failNext = false
    const recovered = await sb.createGatewaySession({
      key: "agent:main:timeout-1",
      idempotencyKey: "idem-t1",
      codeforgeSessionId: "cf-original",
    })
    expect(recovered.link.codeforgeSessionId).toBe("cf-original")

    const readopt = await sb.createGatewaySession({
      key: "agent:main:timeout-1",
      codeforgeSessionId: "cf-should-not-overwrite",
    })
    expect(readopt.link.codeforgeSessionId).toBe("cf-original")
  })

  test("reconcile detects agentMismatches non-destructively and deleteGatewaySession reports alreadyMissing", async () => {
    const gw = createMockGateway(async (method) => {
      if (method === "sessions.list") {
        return { sessions: [{ key: "agent:main:mismatch", agentId: "agent-upstream" }] }
      }
      if (method === "sessions.delete") {
        return { ok: true, deleted: false }
      }
      return {}
    })
    const sb = new OpenClawSessionBridge(gw, new CrossEnginePermissionBroker())
    sb.linkSession({ openclawSessionKey: "agent:main:mismatch", codeforgeSessionId: "cf-m", agentId: "agent-local" })

    const rec = await sb.reconcile({ adoptUpstream: false })
    expect(rec.agentMismatches).toEqual([
      { key: "agent:main:mismatch", localAgentId: "agent-local", upstreamAgentId: "agent-upstream" },
    ])
    expect(sb.getByOpenClawKey("agent:main:mismatch")?.agentId).toBe("agent-local")

    const del = await sb.deleteGatewaySession({ key: "agent:main:mismatch" })
    expect(del.alreadyMissing).toBe(true)
    expect(del.deletedUpstream).toBe(false)
    expect(del.deletedLocal).toBe(true)
  })

  test("Live Gateway: sessions.reset, sessions.delete (deleteTranscript: false), and idempotent double-delete", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p151-live-"))
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 19002,
    })

    try {
      const st = await bridge.gateway.start()
      expect(st.connected).toBe(true)

      const key = "agent:main:p151-audit"
      await bridge.sessions.createGatewaySession({ key, agentId: "main", idempotencyKey: "p151-idem-1" })
      // Duplicate idempotent create returns cleanly without error
      await bridge.sessions.createGatewaySession({ key, agentId: "main", idempotencyKey: "p151-idem-1" })

      await bridge.sessions.resetGatewaySession({ key, reason: "reset" })
      const hist = await bridge.agents.getHistory(key, 20)
      expect(Array.isArray(hist)).toBe(true)

      const del1 = await bridge.sessions.deleteGatewaySession({ key, deleteTranscript: false })
      expect(del1.deletedUpstream).toBe(true)
      expect(del1.alreadyMissing).toBe(false)

      const del2 = await bridge.sessions.deleteGatewaySession({ key, deleteTranscript: false })
      expect(del2.alreadyMissing).toBe(true)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})

