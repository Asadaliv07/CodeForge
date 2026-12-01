import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { LLMGateway } from "../../src/gateway/index.js"
import { testEffect } from "../lib/effect.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import type { CustomProviderConfig } from "../../src/gateway/types.js"
import { ModelRoutingEngine } from "../../src/routing/routing-engine.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

const it = testEffect(LLMGateway.layer.pipe(Layer.provideMerge(PluginTestLayer)))

describe("OpenForge Intelligent Model Routing — Gateway & Session Resolution Integration", () => {
  it.effect("LLMGateway exposes classifyTask, scoreModels, and routeModel over live models", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service

      // 1. Register a test provider with known capabilities
      const config: CustomProviderConfig = {
        id: "test-routing-provider",
        name: "Test Routing Provider",
        baseURL: "http://localhost:8000/v1",
        apiKey: "sk-routing-test-key-12345678",
        models: [
          {
            id: "fast-coder-7b",
            name: "Fast Coder 7B",
            contextLength: 32_000,
            capabilities: { tools: true, vision: false },
          },
          {
            id: "deep-reasoner-32b",
            name: "Deep Reasoner 32B",
            contextLength: 64_000,
            capabilities: {
              tools: true,
              vision: true,
              reasoning: { supported: true },
            },
          },
        ],
      }
      yield* gateway.registerCustomProvider(config)

      // 2. Classify task via Gateway
      const classification = yield* gateway.classifyTask({
        promptText: "Investigate fatal error: deadlock detected in database connection pool",
      })
      expect(classification.category).toBe("complex_debugging")
      expect(classification.requiresReasoning).toBe(true)

      // 3. Score models via Gateway
      const scores = yield* gateway.scoreModels(
        {
          agentId: "debugger" as any,
          promptText: "Investigate fatal error: deadlock detected in database connection pool",
        },
        { mode: "smart" },
      )
      expect(scores.length).toBeGreaterThanOrEqual(2)

      const reasonerScore = scores.find((s) => s.capabilities.modelID === "deep-reasoner-32b")
      expect(reasonerScore).toBeDefined()
      expect(reasonerScore?.eligible).toBe(true)
      expect(reasonerScore?.matches).toContain("Supports tool calling")

      // 4. Route model via Gateway in Smart Mode
      const decision = yield* gateway.routeModel(
        {
          agentId: "debugger" as any,
          promptText: "Investigate fatal error: deadlock detected in database connection pool",
        },
        { mode: "smart" },
      )

      expect(decision.mode).toBe("smart")
      expect(decision.taskCategory).toBe("complex_debugging")
      expect(decision.explanation).toContain("Routing Decision")
    }),
  )

  test("Manual selection is strictly preserved in routing engine", () => {
    const engine = new ModelRoutingEngine({ mode: "manual" })
    const catalog: Model.Info[] = [
      {
        id: Model.ID.make("model-a"),
        modelID: Model.ID.make("model-a"),
        providerID: Provider.ID.make("provider-a"),
        name: "Model A",
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 32_000, output: 4_096 },
        time: { released: 2025 },
        cost: [],
        status: "active",
        enabled: true,
        variants: [],
      },
      {
        id: Model.ID.make("model-b"),
        modelID: Model.ID.make("model-b"),
        providerID: Provider.ID.make("provider-b"),
        name: "Model B",
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 128_000, output: 4_096 },
        time: { released: 2025 },
        cost: [],
        status: "active",
        enabled: true,
        variants: [],
      },
    ]

    const decision = engine.route(catalog, {
      promptText: "Heavy architecture planning",
      forcedModel: { providerID: Provider.ID.make("provider-a"), id: Model.ID.make("model-a") },
    })

    expect(decision.mode).toBe("manual")
    expect(decision.selectedProvider).toBe("provider-a" as any)
    expect(decision.selectedModel).toBe("model-a" as any)
    expect(decision.fallbackEligible).toBe(false)
  })

  test("Routing decisions strictly redact credentials and secrets", () => {
    const engine = new ModelRoutingEngine({ mode: "smart" })
    const catalog: Model.Info[] = [
      {
        id: Model.ID.make("model-a"),
        modelID: Model.ID.make("model-a"),
        providerID: Provider.ID.make("provider-a"),
        name: "Model A",
        capabilities: { tools: true, input: ["text"], output: ["text"] },
        limit: { context: 32_000, output: 4_096 },
        time: { released: 2025 },
        cost: [],
        status: "active",
        enabled: true,
        variants: [],
      },
    ]

    const secretPrompt = "Use Authorization: Bearer sk-ant-api03-live-secret-token-9999 to connect"
    const decision = engine.route(catalog, {
      promptText: secretPrompt,
    })

    expect(decision.explanation).not.toContain("sk-ant-api03-live-secret-token-9999")
    for (const r of decision.reasons) {
      expect(r).not.toContain("sk-ant-api03-live-secret-token-9999")
    }
  })
})
