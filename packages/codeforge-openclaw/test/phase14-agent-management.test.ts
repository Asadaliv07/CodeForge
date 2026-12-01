import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  OpenClawAgentBridge,
  resolveDefaultUpstreamRoot,
  type OpenClawGatewayManager,
} from "../src/index.js"

function createMockGateway(rpcImpl: (method: string, params: Record<string, unknown>) => Promise<unknown>): OpenClawGatewayManager {
  return { rpc: rpcImpl } as unknown as OpenClawGatewayManager
}

describe("Phase 14 OpenClaw Agent Management", () => {
  test("listAgents maps defaultId, identity, workspace, and getAgent resolves or throws", async () => {
    const gw = createMockGateway(async (method) => {
      expect(method).toBe("agents.list")
      return {
        defaultId: "main",
        agents: [
          { id: "main", name: "Main Agent", model: "openai/gpt-4o", identity: { emoji: "🦀" } },
          { id: "researcher", name: "Researcher", workspace: "/tmp/ws-res" },
        ],
      }
    })
    const bridge = new OpenClawAgentBridge(gw, new CrossEnginePermissionBroker())
    const list = await bridge.listAgents()
    expect(list.length).toBe(2)
    expect(list[0]?.isDefault).toBe(true)
    expect(list[0]?.emoji).toBe("🦀")
    expect(list[1]?.isDefault).toBe(false)
    expect((await bridge.getAgent("researcher")).workspace).toBe("/tmp/ws-res")
    await expect(bridge.getAgent("missing-id")).rejects.toThrow('Agent "missing-id" not found')
  })

  test("createAgent, updateAgent, and deleteAgent validate inputs, block path traversal & default deletion, and enforce permissions", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = []
    const gw = createMockGateway(async (method, params) => {
      calls.push({ method, params })
      if (method === "agents.create") return { agentId: "helper-1", name: params.name, workspace: params.workspace }
      return { ok: true }
    })
    const broker = new CrossEnginePermissionBroker()
    const bridge = new OpenClawAgentBridge(gw, broker)

    await expect(bridge.createAgent({ name: "  " })).rejects.toThrow("Agent name must be 1–120 characters")
    await expect(bridge.createAgent({ name: "bad", workspace: "/tmp/../etc/passwd" })).rejects.toThrow(
      "Workspace path traversal",
    )
    await expect(bridge.updateAgent("helper-1", { workspace: "foo\0bar" })).rejects.toThrow("null byte")
    await expect(bridge.deleteAgent("main")).rejects.toThrow('Default agent "main" cannot be deleted')

    // Permission enforcement
    broker.setPolicy({ profile: "strict", defaultAction: "deny" })
    await expect(bridge.createAgent({ name: "blocked" })).rejects.toThrow("Permission ")

    broker.setPolicy({ profile: "autonomous", defaultAction: "allow" })
    const created = await bridge.createAgent({ name: "Helper 1", model: "openai/gpt-4o", workspace: "/tmp/ws-h1" })
    expect(created.id).toBe("helper-1")
    expect(calls[0]?.method).toBe("agents.create")
    expect((calls[0]?.params as Record<string, unknown>).instructions).toBeUndefined()

    await bridge.updateAgent("helper-1", { name: "Helper Updated", model: null })
    expect(calls[1]?.method).toBe("agents.update")
    expect(calls[1]?.params.model).toBeNull()

    await bridge.deleteAgent("helper-1")
    expect(calls[2]?.method).toBe("agents.delete")
    expect(calls[2]?.params.deleteFiles).toBe(false)
  })

  test("Live Gateway E2E: agents.list, agents.create, agents.update, chat.history, chat.abort, and safe agents.delete", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p14-live-"))
    const agentWs = join(tempDir, "qa-workspace")
    mkdirSync(agentWs, { recursive: true })
    const keepFile = join(agentWs, "user-session-note.txt")
    writeFileSync(keepFile, "preserve-me", "utf8")

    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 18998,
    })

    try {
      const st = await bridge.gateway.start()
      expect(st.state).toBe("running")
      expect(st.connected).toBe(true)

      const initial = await bridge.agents.listAgents()
      expect(initial.some((a) => a.id === "main" && a.isDefault)).toBe(true)

      const created = await bridge.agents.createAgent({
        name: "Phase14 QA Agent",
        workspace: agentWs,
      })
      expect(created.id.length).toBeGreaterThan(0)

      const fetched = await bridge.agents.getAgent(created.id)
      expect(fetched.name).toBe("Phase14 QA Agent")

      await bridge.agents.updateAgent(created.id, { name: "Phase14 QA Renamed" })
      const updated = await bridge.agents.getAgent(created.id)
      expect(updated.name).toBe("Phase14 QA Renamed")

      const hist = await bridge.agents.getHistory(`codeforge:assistant:${created.id}`, 20)
      expect(Array.isArray(hist)).toBe(true)

      await bridge.agents.abortChat(`codeforge:assistant:${created.id}`)

      // Delete preserving files
      await bridge.agents.deleteAgent(created.id, { deleteFiles: false })
      const afterDelete = await bridge.agents.listAgents()
      expect(afterDelete.some((a) => a.id === created.id)).toBe(false)
      expect(existsSync(keepFile)).toBe(true)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 45000)
})
