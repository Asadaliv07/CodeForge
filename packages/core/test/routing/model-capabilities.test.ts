import { describe, expect, test } from "bun:test"
import { normalizeModelCapabilities } from "../../src/routing/model-capabilities.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

describe("OpenForge Intelligent Model Routing — Model Capabilities Normalization", () => {
  test("Normalizes standard chat model with explicit metadata", () => {
    const model: Model.Info = {
      id: Model.ID.make("claude-3-7-sonnet"),
      modelID: Model.ID.make("claude-3-7-sonnet"),
      providerID: Provider.ID.make("anthropic"),
      name: "Claude 3.7 Sonnet",
      capabilities: {
        tools: true,
        input: ["text", "image"],
        output: ["text"],
      },
      limit: {
        context: 200_000,
        output: 8_192,
      },
      time: { released: 2025 },
      cost: [{ input: 3.0 as any, output: 15.0 as any, cache: { read: 0.3 as any, write: 3.75 as any } }],
      status: "active",
      enabled: true,
      variants: [{ id: Model.VariantID.make("high") }],
      compatibility: {
        supportsThinkingBlockBinding: true,
      },
    }

    const caps = normalizeModelCapabilities(model)
    expect(caps.providerID).toBe("anthropic" as any)
    expect(caps.modelID).toBe("claude-3-7-sonnet" as any)
    expect(caps.contextWindow).toBe(200_000)
    expect(caps.maxOutputTokens).toBe(8_192)
    expect(caps.supportsTools).toBe(true)
    expect(caps.supportsVision).toBe(true)
    expect(caps.supportsReasoning).toBe(true)
    expect(caps.isPaid).toBe(true)
    expect(caps.costPerMillionInputTokens).toBe(3.0)
    expect(caps.isAvailable).toBe(true)
  })

  test("Normalizes local Ollama model as free ($0) without inventing vision or reasoning", () => {
    const model: Model.Info = {
      id: Model.ID.make("qwen2.5-coder:7b"),
      modelID: Model.ID.make("qwen2.5-coder:7b"),
      providerID: Provider.ID.make("ollama"),
      name: "Qwen 2.5 Coder 7B",
      capabilities: {
        tools: true,
        input: ["text"],
        output: ["text"],
      },
      limit: {
        context: 32_768,
        output: 4_096,
      },
      time: { released: 2024 },
      cost: [],
      status: "active",
      enabled: true,
      variants: [],
    }

    const caps = normalizeModelCapabilities(model)
    expect(caps.providerID).toBe("ollama" as any)
    expect(caps.supportsTools).toBe(true)
    expect(caps.supportsVision).toBe(false)
    expect(caps.supportsReasoning).toBe(false)
    expect(caps.isPaid).toBe(false)
    expect(caps.costPerMillionInputTokens).toBe(0)
    expect(caps.isAvailable).toBe(true)
  })

  test("Conservative defaults when metadata is missing", () => {
    const minimal: Model.Info = {
      id: Model.ID.make("generic-endpoint"),
      modelID: Model.ID.make("generic-endpoint"),
      providerID: Provider.ID.make("custom"),
      name: "Generic Endpoint",
      capabilities: {
        tools: false,
        input: ["text"],
        output: ["text"],
      },
      limit: {
        context: 8_192,
        output: 2_048,
      },
      time: { released: 0 },
      cost: [],
      status: "active",
      enabled: true,
      variants: [],
    }

    const caps = normalizeModelCapabilities(minimal)
    expect(caps.supportsTools).toBe(false)
    expect(caps.supportsVision).toBe(false)
    expect(caps.supportsReasoning).toBe(false)
    expect(caps.contextWindow).toBe(8_192)
  })

  test("Detects DeepSeek-R1 reasoning capability via model identifier", () => {
    const model: Model.Info = {
      id: Model.ID.make("deepseek-r1:32b"),
      modelID: Model.ID.make("deepseek-r1:32b"),
      providerID: Provider.ID.make("ollama"),
      name: "DeepSeek R1 32B",
      family: Model.Family.make("deepseek-r1"),
      capabilities: {
        tools: true,
        input: ["text"],
        output: ["text"],
      },
      limit: {
        context: 64_000,
        output: 8_000,
      },
      time: { released: 2025 },
      cost: [],
      status: "active",
      enabled: true,
      variants: [],
    }

    const caps = normalizeModelCapabilities(model)
    expect(caps.supportsReasoning).toBe(true)
  })
})
