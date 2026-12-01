import { describe, expect, test } from "bun:test"
import { ModelRoutingEngine } from "../../src/routing/routing-engine.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

const makeCatalog = (): Model.Info[] => [
  {
    id: Model.ID.make("qwen-local"),
    modelID: Model.ID.make("qwen-local"),
    providerID: Provider.ID.make("ollama"),
    name: "Qwen 2.5 Coder 7B",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 32_000, output: 4_096 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
  {
    id: Model.ID.make("claude-sonnet"),
    modelID: Model.ID.make("claude-sonnet"),
    providerID: Provider.ID.make("anthropic"),
    name: "Claude 3.7 Sonnet",
    capabilities: { tools: true, input: ["text", "image"], output: ["text"] },
    limit: { context: 200_000, output: 8_192 },
    time: { released: 2025 },
    cost: [{ input: 3.0 as any, output: 15.0 as any, cache: { read: 0 as any, write: 0 as any } }],
    status: "active",
    enabled: true,
    variants: [{ id: Model.VariantID.make("high") }],
    compatibility: { supportsThinkingBlockBinding: true },
  },
  {
    id: Model.ID.make("llama-small"),
    modelID: Model.ID.make("llama-small"),
    providerID: Provider.ID.make("ollama"),
    name: "Llama 3.2 3B",
    capabilities: { tools: false, input: ["text"], output: ["text"] },
    limit: { context: 8_000, output: 2_048 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
]

describe("OpenForge Intelligent Model Routing — Policy & Modes", () => {
  const catalog = makeCatalog()

  test("Manual Mode: Strictly returns the forced/user-selected model without deviation", () => {
    const engine = new ModelRoutingEngine({ mode: "manual" })
    const decision = engine.route(catalog, {
      promptText: "Complex distributed systems architecture and system design",
      forcedModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("llama-small") },
    })

    expect(decision.mode).toBe("manual")
    expect(decision.selectedProvider).toBe("ollama" as any)
    expect(decision.selectedModel).toBe("llama-small" as any)
    expect(decision.fallbackEligible).toBe(false)
    expect(decision.reason).toContain("manual mode")
  })

  test("Smart Mode: Automatically routes vision task to Claude Sonnet (only model with vision)", () => {
    const engine = new ModelRoutingEngine({ mode: "smart" })
    const decision = engine.route(catalog, {
      promptText: "Inspect this UI screenshot and suggest fixes",
      attachedImages: ["data:image/png;base64,..."],
    })

    expect(decision.mode).toBe("smart")
    expect(decision.taskCategory).toBe("multimodal_vision")
    expect(decision.selectedProvider).toBe("anthropic" as any)
    expect(decision.selectedModel).toBe("claude-sonnet" as any)
    expect(decision.capabilityMatches).toContain("Supports vision input")
  })

  test("Cost Mode: Routes code generation to free/local Qwen over paid Sonnet", () => {
    const engine = new ModelRoutingEngine({ mode: "cost" })
    const decision = engine.route(catalog, {
      promptText: "Write a TypeScript helper to format currency amounts",
    })

    expect(decision.mode).toBe("cost")
    expect(decision.selectedProvider).toBe("ollama" as any)
    expect(decision.selectedModel).toBe("qwen-local" as any)
    expect(decision.capabilityMatches).toContain("Local/free provider (zero token cost)")
  })

  test("Performance Mode: Routes architecture planning to high-reasoning Claude Sonnet", () => {
    const engine = new ModelRoutingEngine({ mode: "performance" })
    const decision = engine.route(catalog, {
      agentId: "architect" as any,
      promptText: "Design the multi-region transaction pipeline and event mesh",
    })

    expect(decision.mode).toBe("performance")
    expect(decision.taskCategory).toBe("architecture_planning")
    expect(decision.selectedProvider).toBe("anthropic" as any)
    expect(decision.selectedModel).toBe("claude-sonnet" as any)
  })

  test("Explainability: Every routing decision produces structured text explanation", () => {
    const engine = new ModelRoutingEngine({ mode: "smart" })
    const decision = engine.route(catalog, {
      promptText: "Fix the race condition in the database connection pool",
    })

    expect(decision.explanation).toContain("Routing Decision")
    expect(decision.explanation).toContain("Task Category")
    expect(decision.explanation).toContain("Selected Model")
    expect(decision.explanation).toContain("Reasons:")
  })
})
