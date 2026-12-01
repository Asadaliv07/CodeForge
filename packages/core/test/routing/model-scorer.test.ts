import { describe, expect, test } from "bun:test"
import { scoreModel } from "../../src/routing/model-scorer.js"
import { DEFAULT_ROUTING_CONFIG } from "../../src/routing/types.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

const makeTestModel = (overrides: Partial<Model.Info>): Model.Info => ({
  id: Model.ID.make("test-model"),
  modelID: Model.ID.make("test-model"),
  providerID: Provider.ID.make("test-provider"),
  name: "Test Model",
  capabilities: {
    tools: true,
    input: ["text"],
    output: ["text"],
  },
  limit: {
    context: 128_000,
    output: 4_096,
  },
  time: { released: 2025 },
  cost: [],
  status: "active",
  enabled: true,
  variants: [],
  ...overrides,
})

describe("OpenForge Intelligent Model Routing — Model Scorer", () => {
  test("Disqualifies model if task requires tools but model lacks tool calling", () => {
    const model = makeTestModel({
      capabilities: { tools: false, input: ["text"], output: ["text"] },
    })

    const score = scoreModel(
      model,
      {
        category: "code_generation",
        confidence: 0.9,
        reasons: ["Test"],
        estimatedTokens: 100,
        requiresTools: true,
        requiresVision: false,
        requiresReasoning: false,
        estimatedComplexity: "medium",
      },
      {},
      DEFAULT_ROUTING_CONFIG,
    )

    expect(score.eligible).toBe(false)
    expect(score.totalScore).toBe(0)
    expect(score.rejectionReason).toContain("tool calling")
  })

  test("Disqualifies model if task requires vision but model lacks image input", () => {
    const model = makeTestModel({
      capabilities: { tools: true, input: ["text"], output: ["text"] },
    })

    const score = scoreModel(
      model,
      {
        category: "multimodal_vision",
        confidence: 0.95,
        reasons: ["Test image"],
        estimatedTokens: 100,
        requiresTools: false,
        requiresVision: true,
        requiresReasoning: false,
        estimatedComplexity: "medium",
      },
      {},
      DEFAULT_ROUTING_CONFIG,
    )

    expect(score.eligible).toBe(false)
    expect(score.rejectionReason).toContain("image input")
  })

  test("Disqualifies model if context window cannot accommodate estimated tokens", () => {
    const model = makeTestModel({
      limit: { context: 4_000, output: 1_000 },
    })

    const score = scoreModel(
      model,
      {
        category: "tool_intensive",
        confidence: 0.9,
        reasons: ["Large prompt"],
        estimatedTokens: 10_000, // 10k > 4k limit
        requiresTools: true,
        requiresVision: false,
        requiresReasoning: false,
        estimatedComplexity: "high",
      },
      {},
      DEFAULT_ROUTING_CONFIG,
    )

    expect(score.eligible).toBe(false)
    expect(score.rejectionReason).toContain("Context window")
  })

  test("Cost-conscious mode ranks free/local model significantly higher than paid model", () => {
    const localModel = makeTestModel({
      id: Model.ID.make("qwen-local"),
      providerID: Provider.ID.make("ollama"),
      cost: [],
    })
    const paidModel = makeTestModel({
      id: Model.ID.make("gpt-4o"),
      providerID: Provider.ID.make("openai"),
      cost: [{ input: 5.0 as any, output: 15.0 as any, cache: { read: 0 as any, write: 0 as any } }],
    })

    const classification = {
      category: "code_generation" as const,
      confidence: 0.9,
      reasons: ["Implementation"],
      estimatedTokens: 500,
      requiresTools: true,
      requiresVision: false,
      requiresReasoning: false,
      estimatedComplexity: "medium" as const,
    }

    const localScore = scoreModel(
      localModel,
      classification,
      {},
      {
        ...DEFAULT_ROUTING_CONFIG,
        mode: "cost",
      },
    )
    const paidScore = scoreModel(
      paidModel,
      classification,
      {},
      {
        ...DEFAULT_ROUTING_CONFIG,
        mode: "cost",
      },
    )

    expect(localScore.eligible).toBe(true)
    expect(paidScore.eligible).toBe(true)
    expect(localScore.totalScore).toBeGreaterThan(paidScore.totalScore)
  })

  test("Performance mode gives strong boost to reasoning-capable models", () => {
    const standardModel = makeTestModel({
      id: Model.ID.make("standard-model"),
      variants: [],
    })
    const reasoningModel = makeTestModel({
      id: Model.ID.make("o1-preview"),
      variants: [{ id: Model.VariantID.make("high") }],
      compatibility: { supportsThinkingBlockBinding: true },
    })

    const classification = {
      category: "architecture_planning" as const,
      confidence: 0.95,
      reasons: ["Architecture"],
      estimatedTokens: 500,
      requiresTools: false,
      requiresVision: false,
      requiresReasoning: true,
      estimatedComplexity: "extreme" as const,
    }

    const stdScore = scoreModel(
      standardModel,
      classification,
      {},
      {
        ...DEFAULT_ROUTING_CONFIG,
        mode: "performance",
      },
    )
    const rsnScore = scoreModel(
      reasoningModel,
      classification,
      {},
      {
        ...DEFAULT_ROUTING_CONFIG,
        mode: "performance",
      },
    )

    expect(rsnScore.totalScore).toBeGreaterThan(stdScore.totalScore)
  })

  test("Paid provider restrictions block unapproved paid providers", () => {
    const paidModel = makeTestModel({
      id: Model.ID.make("claude-3-5-sonnet"),
      providerID: Provider.ID.make("anthropic"),
      cost: [{ input: 3.0 as any, output: 15.0 as any, cache: { read: 0 as any, write: 0 as any } }],
    })

    const score = scoreModel(
      paidModel,
      {
        category: "simple_question",
        confidence: 0.8,
        reasons: ["Question"],
        estimatedTokens: 50,
        requiresTools: false,
        requiresVision: false,
        requiresReasoning: false,
        estimatedComplexity: "low",
      },
      {},
      {
        ...DEFAULT_ROUTING_CONFIG,
        preferences: {
          ...DEFAULT_ROUTING_CONFIG.preferences,
          allowedPaidProviders: ["openai"], // Only openai allowed, anthropic is blocked
        },
      },
    )

    expect(score.eligible).toBe(false)
    expect(score.rejectionReason).toContain("allowedPaidProviders")
  })
})
