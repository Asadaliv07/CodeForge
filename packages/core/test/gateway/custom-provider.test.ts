import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { buildModelInfo, buildProviderInfo, LLMGateway } from "../../src/gateway/index.js"
import { Provider } from "../../src/provider.js"
import { Credential } from "../../src/credential.js"
import { testEffect } from "../lib/effect.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import type { CustomProviderConfig } from "../../src/gateway/types.js"

const it = testEffect(LLMGateway.layer.pipe(Layer.provideMerge(PluginTestLayer)))

describe("OpenForge LLM Gateway - Custom Provider Management & Credentials", () => {
  test("builds valid Provider.Info and Model.Info structures", () => {
    const config: CustomProviderConfig = {
      id: "my-gateway",
      name: "Corporate LLM Gateway",
      baseURL: "https://llm.corp.internal/v1",
      headers: {
        "X-Corporate-ID": "team-42",
      },
      models: [
        {
          id: "corp-coder-32b",
          name: "Corporate Coder 32B",
          contextLength: 65536,
          capabilities: { tools: true, vision: false },
          cost: { input: 1.5, output: 4.5 },
        },
      ],
    }

    const providerInfo = buildProviderInfo(config)
    expect(providerInfo.id).toBe("my-gateway" as any)
    expect(providerInfo.name).toBe("Corporate LLM Gateway")
    expect(providerInfo.activation).toBe("enabled")
    expect(providerInfo.package).toBe("@opencode/ai/providers/openai-compatible")
    expect(providerInfo.settings?.baseURL).toBe("https://llm.corp.internal/v1")
    expect(providerInfo.headers?.["X-Corporate-ID"]).toBe("team-42")

    const modelInfo = buildModelInfo(providerInfo.id, config.models![0]!)
    expect(modelInfo.id).toBe("corp-coder-32b" as any)
    expect(modelInfo.providerID).toBe("my-gateway" as any)
    expect(modelInfo.limit.context).toBe(65536)
    expect(modelInfo.capabilities.tools).toBe(true)
    expect(modelInfo.capabilities.input).toEqual(["text"])
    expect(modelInfo.cost.length).toBe(1)
  })

  it.effect("registers, lists, queries capabilities, and unregisters a custom provider in live services", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service
      const providers = yield* Provider.Service
      const credentials = yield* Credential.Service

      // 1. Initial list of providers should include built-ins
      const initialList = yield* gateway.listProviders()
      expect(Array.isArray(initialList)).toBe(true)

      // 2. Register custom provider
      const config: CustomProviderConfig = {
        id: "enterprise-ai",
        name: "Enterprise Internal AI",
        baseURL: "http://127.0.0.1:8080/v1",
        apiKey: "sk-enterprise-token-9876543210123456",
        models: [
          {
            id: "enterprise-fast",
            name: "Enterprise Fast",
            capabilities: { tools: true, vision: true },
            contextLength: 32000,
          },
          {
            id: "enterprise-reasoning",
            name: "Enterprise Reasoning",
            capabilities: {
              tools: true,
              reasoning: { supported: true, effort: ["low", "high"] },
            },
            contextLength: 64000,
          },
        ],
      }

      const registered = yield* gateway.registerCustomProvider(config)
      expect(registered.provider.id).toBe("enterprise-ai" as any)
      expect(registered.models.length).toBe(2)

      // 3. Verify provider appears in Gateway list & Provider.Service
      const updatedList = yield* gateway.listProviders()
      const customEntry = updatedList.find((p) => p.id === "enterprise-ai")
      expect(customEntry).toBeDefined()
      expect(customEntry?.name).toBe("Enterprise Internal AI")
      expect(customEntry?.type).toBe("custom")
      expect(customEntry?.isAvailable).toBe(true)
      expect(customEntry?.modelCount).toBe(2)

      const providerInfo = yield* providers.get("enterprise-ai" as any)
      expect(providerInfo).toBeDefined()
      expect(providerInfo?.name).toBe("Enterprise Internal AI")

      // 4. Verify secure credential persistence
      const allCreds = yield* credentials.all()
      const providerCred = allCreds.find((c) => c.integrationID === "enterprise-ai")
      expect(providerCred).toBeDefined()
      expect(providerCred?.label).toContain("Enterprise Internal AI")
      if (providerCred?.value.type === "key") {
        expect(providerCred.value.key).toBe("sk-enterprise-token-9876543210123456")
      }

      // 5. Query model capabilities via Gateway
      const fastCaps = yield* gateway.getModelCapabilities("enterprise-ai", "enterprise-fast")
      expect(fastCaps).toBeDefined()
      expect(fastCaps?.tools).toBe(true)
      expect(fastCaps?.input).toContain("image")

      const reasoningCaps = yield* gateway.getModelCapabilities("enterprise-ai", "enterprise-reasoning")
      expect(reasoningCaps).toBeDefined()
      expect(reasoningCaps?.tools).toBe(true)
      expect(reasoningCaps?.input).toContain("text")

      // 6. Unregister custom provider
      const unregisterResult = yield* gateway.unregisterCustomProvider("enterprise-ai")
      expect(unregisterResult).toBe(true)

      // 7. Verify provider is removed from available providers
      const finalList = yield* gateway.listProviders()
      expect(finalList.find((p) => p.id === "enterprise-ai")).toBeUndefined()

      const finalProvider = yield* providers.get("enterprise-ai" as any)
      expect(finalProvider).toBeUndefined()
    }),
  )
})
