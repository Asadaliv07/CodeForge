import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CodeForgeOpenClawBridge,
  CrossEnginePermissionBroker,
  OpenClawAgentBridge,
  OpenClawProviderBridge,
  resolveDefaultUpstreamRoot,
  type OpenClawGatewayManager,
} from "../src/index.js"

function createMockGateway(rpcImpl: (method: string, params: Record<string, unknown>) => Promise<unknown>): OpenClawGatewayManager {
  return {
    rpc: rpcImpl,
  } as unknown as OpenClawGatewayManager
}

describe("Phase 13 Provider Auth, Discovery & Inference", () => {
  test("getAuthStatus strips raw apiKey from upstream response and projects safe metadata", async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = []
    const gw = createMockGateway(async (method, params) => {
      calls.push({ method, params })
      return {
        ts: 123456,
        providers: [
          {
            provider: "openai",
            displayName: "OpenAI",
            status: "ok",
            apiKey: "sk-proj-MUST_NEVER_LEAK_TO_RENDERER",
            profiles: [{ profileId: "openai:default", type: "api_key", source: "saved", logoutSupported: true }],
          },
        ],
      }
    })
    const bridge = new OpenClawProviderBridge(gw)
    const status = await bridge.getAuthStatus({ refresh: true })

    expect(calls[0]?.method).toBe("models.authStatus")
    expect(calls[0]?.params.refresh).toBe(true)
    expect(status.providers[0]?.hasApiKey).toBe(true)
    expect(JSON.stringify(status)).not.toContain("MUST_NEVER_LEAK_TO_RENDERER")
  })

  test("setApiKey validates inputs, calls models.authSetApiKey, and redacts secrets on error", async () => {
    const gwOk = createMockGateway(async (method, params) => {
      expect(method).toBe("models.authSetApiKey")
      expect(params.provider).toBe("anthropic")
      return { provider: "anthropic", profileId: "anthropic:default", warning: "key sk-ant-api03-1234567890abcdef note" }
    })
    const okBridge = new OpenClawProviderBridge(gwOk)
    await expect(okBridge.setApiKey({ provider: "", apiKey: "sk-1234567890" })).rejects.toThrow("Provider ID is required")
    await expect(okBridge.setApiKey({ provider: "openai", apiKey: "  " })).rejects.toThrow("API key is required")

    const saved = await okBridge.setApiKey({ provider: "anthropic", apiKey: "sk-ant-api03-1234567890abcdef" })
    expect(saved.profileId).toBe("anthropic:default")
    expect(saved.warning).not.toContain("sk-ant-api03-1234567890abcdef")
    expect(saved.warning).toContain("[REDACTED]")

    const gwFail = createMockGateway(async () => {
      throw new Error("Auth failed for Bearer secret_token_12345")
    })
    const failBridge = new OpenClawProviderBridge(gwFail)
    await expect(failBridge.setApiKey({ provider: "openai", apiKey: "sk-test-1234567890ab" })).rejects.toThrow(
      "Auth failed for Bearer [REDACTED]",
    )
  })

  test("logoutProvider calls models.authLogout with api_key credentialType", async () => {
    const gw = createMockGateway(async (method, params) => {
      expect(method).toBe("models.authLogout")
      expect(params).toEqual({ provider: "openai", credentialType: "api_key" })
      return { provider: "openai", removedProfiles: ["openai:default"], abortedRunIds: ["run-1"] }
    })
    const bridge = new OpenClawProviderBridge(gw)
    const out = await bridge.logoutProvider({ provider: "openai" })
    expect(out.removedProfiles).toBe(1)
    expect(out.abortedRunIds).toEqual(["run-1"])
  })

  test("listModels tags gateway models with source='gateway'", async () => {
    const gw = createMockGateway(async () => ({
      models: [{ id: "gpt-4o", provider: "openai", name: "GPT-4o", contextWindow: 128000 }],
    }))
    const bridge = new OpenClawProviderBridge(gw)
    const models = await bridge.listModels()
    expect(models[0]?.source).toBe("gateway")
    expect(models[0]?.id).toBe("gpt-4o")
  })

  test("AgentBridge sendChat enforces permissions, assigns idempotencyKey, supports abort/history, and redacts errors", async () => {
    const sent: Array<Record<string, unknown>> = []
    const gw = createMockGateway(async (method, params) => {
      sent.push({ method, ...params })
      if (method === "chat.send" && params.message === "leak") {
        throw new Error("Upstream error x-api-key: sk-live-secret-999999999")
      }
      if (method === "chat.history") return { messages: [{ role: "user", content: "hi" }] }
      return { runId: "run-42", status: "started" }
    })
    const broker = new CrossEnginePermissionBroker()
    const agentBridge = new OpenClawAgentBridge(gw, broker)

    const res = await agentBridge.sendChat({ sessionKey: "ses-1", message: "hello", model: "openai/gpt-4o" })
    expect((res as { runId: string }).runId).toBe("run-42")
    expect(typeof sent[0]?.idempotencyKey).toBe("string")
    expect(sent[0]?.model).toBe("openai/gpt-4o")

    await agentBridge.abortChat("ses-1", "run-42")
    expect(sent[1]?.method).toBe("chat.abort")

    const hist = await agentBridge.getHistory("ses-1", 10)
    expect(hist.length).toBe(1)

    await expect(agentBridge.sendChat({ sessionKey: "ses-1", message: "leak" })).rejects.toThrow(
      "Upstream error x-api-key: [REDACTED]",
    )
  })

  test("Live Gateway integration: models.authStatus and models.list succeed over real WS v4 RPC", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "oc-p13-live-"))
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      stateDir: tempDir,
      port: 18995,
    })
    try {
      const st = await bridge.gateway.start()
      expect(st.state).toBe("running")
      expect(st.connected).toBe(true)

      const authStatus = await bridge.providers.getAuthStatus({ refresh: true })
      expect(Array.isArray(authStatus.providers)).toBe(true)
      expect(JSON.stringify(authStatus)).not.toContain("sk-")

      const models = await bridge.providers.listModels()
      expect(Array.isArray(models)).toBe(true)
    } finally {
      await bridge.gateway.stop()
      rmSync(tempDir, { recursive: true, force: true })
    }
  }, 30000)
})

