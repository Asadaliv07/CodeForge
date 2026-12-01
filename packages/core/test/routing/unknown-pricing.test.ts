import { describe, expect, it } from "bun:test"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { normalizeModelCapabilities, scoreModel, selectFallbackModel } from "../../src/routing/index.js"
import type { RoutingConfig, TaskClassification } from "../../src/routing/types.js"

describe("OpenForge Intelligent Model Routing — Unknown Pricing Integrity (Task 3)", () => {
  const dummyClassification: TaskClassification = {
    category: "code_generation",
    confidence: 0.9,
    reasons: ["Standard code generation"],
    estimatedTokens: 1_500,
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    estimatedComplexity: "medium",
  }

  const baseConfig: RoutingConfig = {
    mode: "cost",
    fallback: {
      enabled: true,
      maxAttempts: 2,
      allowPaidFallback: false,
    },
    preferences: {
      costSensitivity: "frugal",
      reasoningPriority: "medium",
      preferredProviders: [],
      allowedPaidProviders: [],
    },
  }

  const makeTestModel = (opts: {
    readonly id: string
    readonly providerID: string
    readonly name: string
    readonly tools?: boolean
    readonly context?: number
    readonly cost?: Model.Info["cost"]
  }): Model.Info => ({
    id: Model.ID.make(opts.id),
    modelID: Model.ID.make(opts.id),
    providerID: Provider.ID.make(opts.providerID),
    name: opts.name,
    capabilities: {
      tools: opts.tools ?? true,
      input: ["text"],
      output: ["text"],
    },
    limit: {
      context: opts.context ?? 32_000,
      output: 4_096,
    },
    time: { released: 2025 },
    cost: opts.cost ?? [],
    status: "active",
    enabled: true,
    variants: [],
  })

  it("1. Normalization distinguishes explicitly free, explicitly paid, and unknown pricing", () => {
    // 1A. Remote provider with missing cost metadata
    const unknownRemote = makeTestModel({
      id: "cloud-model",
      providerID: "custom-remote-proxy",
      name: "Custom Cloud Model",
    })
    const unknownCaps = normalizeModelCapabilities(unknownRemote)
    expect(unknownCaps.hasExplicitPricing).toBe(false)
    // Financial safeguard: remote model with unknown cost must be treated as paid, never free
    expect(unknownCaps.isPaid).toBe(true)
    expect(unknownCaps.costPerMillionInputTokens).toBe(0)
    expect(unknownCaps.costPerMillionOutputTokens).toBe(0)

    // 1B. Recognized local provider with missing cost metadata
    const localModel = makeTestModel({
      id: "llama3",
      providerID: "ollama",
      name: "Ollama Llama 3",
    })
    const localCaps = normalizeModelCapabilities(localModel)
    expect(localCaps.hasExplicitPricing).toBe(true)
    expect(localCaps.isPaid).toBe(false)
    expect(localCaps.costPerMillionInputTokens).toBe(0)
    expect(localCaps.costPerMillionOutputTokens).toBe(0)

    // 1C. Remote provider with explicit free tier ($0)
    const freeTierRemote = makeTestModel({
      id: "free-tier-model",
      providerID: "openrouter",
      name: "Free Tier Model",
      cost: [{ input: 0 as any, output: 0 as any, cache: { read: 0 as any, write: 0 as any } }],
    })
    const freeTierCaps = normalizeModelCapabilities(freeTierRemote)
    expect(freeTierCaps.hasExplicitPricing).toBe(true)
    expect(freeTierCaps.isPaid).toBe(false)

    // 1D. Remote provider with explicit non-zero pricing
    const paidRemote = makeTestModel({
      id: "gpt-4o",
      providerID: "openai",
      name: "GPT-4o",
      context: 128_000,
      cost: [{ input: 2.5 as any, output: 10.0 as any, cache: { read: 1.25 as any, write: 5.0 as any } }],
    })
    const paidCaps = normalizeModelCapabilities(paidRemote)
    expect(paidCaps.hasExplicitPricing).toBe(true)
    expect(paidCaps.isPaid).toBe(true)
    expect(paidCaps.costPerMillionInputTokens).toBe(2.5)
    expect(paidCaps.costPerMillionOutputTokens).toBe(10.0)
  })

  it("2. Cost-conscious scoring never treats unknown pricing as free ($0)", () => {
    const localFreeModel = makeTestModel({
      id: "qwen-local",
      providerID: "ollama",
      name: "Qwen 2.5 7B Local",
    })

    const unknownRemoteModel = makeTestModel({
      id: "mysterious-llm",
      providerID: "remote-proxy",
      name: "Mysterious Remote LLM",
      // Cost intentionally omitted / unknown
    })

    const freeBreakdown = scoreModel(localFreeModel, dummyClassification, {}, baseConfig)
    const unknownBreakdown = scoreModel(unknownRemoteModel, dummyClassification, {}, baseConfig)

    // Verified free model gets 100.0 cost score
    expect(freeBreakdown.costScore).toBe(100.0)
    expect(freeBreakdown.matches).toContain("Local/free provider (zero token cost)")

    // Unknown model gets penalized/conservative 50.0 cost score, NOT 100.0 or 85.0
    expect(unknownBreakdown.costScore).toBe(50.0)
    expect(unknownBreakdown.limitations).toContain(
      "Pricing metadata is unverified/unknown; scored conservatively as potentially paid",
    )

    // In cost mode, the free model must decisively beat the unknown pricing model
    expect(freeBreakdown.totalScore).toBeGreaterThan(unknownBreakdown.totalScore)
  })

  it("3. Fallback prohibits silent switch from free model to unknown-pricing remote model", () => {
    const freeLocal = makeTestModel({
      id: "llama-local",
      providerID: "ollama",
      name: "Ollama Llama",
    })

    const unknownRemote = makeTestModel({
      id: "remote-candidate",
      providerID: "custom-cloud-proxy",
      name: "Custom Cloud Remote",
      // Cost omitted -> unknown pricing
    })

    const freeBackup = makeTestModel({
      id: "mistral-local",
      providerID: "ollama",
      name: "Ollama Mistral",
    })

    const available = [freeLocal, unknownRemote, freeBackup]

    const decision = {
      selectedProvider: Provider.ID.make("ollama"),
      selectedModel: Model.ID.make("llama-local"),
      taskCategory: "code_generation" as const,
      mode: "cost" as const,
      reason: "Initial selection",
      reasons: [],
      capabilityMatches: [],
      capabilityLimitations: [],
      alternativeModels: [
        {
          providerID: Provider.ID.make("custom-cloud-proxy"),
          modelID: Model.ID.make("remote-candidate"),
          score: 65,
          isPaid: true,
        },
        {
          providerID: Provider.ID.make("ollama"),
          modelID: Model.ID.make("mistral-local"),
          score: 60,
          isPaid: false,
        },
      ],
      fallbackEligible: true,
      explanation: "",
      decisionTimestamp: Date.now(),
    }

    // 3A. When allowPaidFallback is FALSE:
    // Fallback MUST NOT select the unknown pricing model, even if listed earlier in alternatives.
    // It must skip unknown pricing and select the verified free backup!
    const resultStrict = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("llama-local") },
      decision,
      availableModels: available,
      classification: dummyClassification,
      criteria: {},
      config: baseConfig, // allowPaidFallback: false
      attemptedModels: new Set(["ollama/llama-local"]),
      error: "HTTP 429: Too Many Requests",
    })

    expect(resultStrict.success).toBe(true)
    expect(resultStrict.fallbackModel?.providerID).toBe(Provider.ID.make("ollama"))
    expect(resultStrict.fallbackModel?.id).toBe(Model.ID.make("mistral-local"))
    // Proves unknownRemote was safely rejected
    expect(resultStrict.fallbackModel?.id).not.toBe(Model.ID.make("remote-candidate"))

    // 3B. When allowPaidFallback is TRUE:
    // The unknown pricing model can now be considered
    const resultPermissive = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("llama-local") },
      decision,
      availableModels: available,
      classification: dummyClassification,
      criteria: {},
      config: {
        ...baseConfig,
        fallback: { ...baseConfig.fallback, allowPaidFallback: true },
      },
      attemptedModels: new Set(["ollama/llama-local"]),
      error: "HTTP 429: Too Many Requests",
    })

    expect(resultPermissive.success).toBe(true)
    expect(resultPermissive.fallbackModel?.id).toBe(Model.ID.make("remote-candidate"))
  })
})
