import { describe, expect, test } from "bun:test"
import { selectFallbackModel, isRecoverableError } from "../../src/routing/fallback.js"
import { ModelRoutingEngine } from "../../src/routing/routing-engine.js"
import { DEFAULT_ROUTING_CONFIG } from "../../src/routing/types.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

const makeCatalog = (): Model.Info[] => [
  {
    id: Model.ID.make("primary-local"),
    modelID: Model.ID.make("primary-local"),
    providerID: Provider.ID.make("ollama"),
    name: "Primary Local Model",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 32_000, output: 4_096 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
  {
    id: Model.ID.make("secondary-local"),
    modelID: Model.ID.make("secondary-local"),
    providerID: Provider.ID.make("ollama"),
    name: "Secondary Local Model",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 32_000, output: 4_096 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
  {
    id: Model.ID.make("expensive-cloud"),
    modelID: Model.ID.make("expensive-cloud"),
    providerID: Provider.ID.make("openai"),
    name: "GPT-4o Cloud",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 128_000, output: 4_096 },
    time: { released: 2025 },
    cost: [{ input: 5.0 as any, output: 15.0 as any, cache: { read: 0 as any, write: 0 as any } }],
    status: "active",
    enabled: true,
    variants: [],
  },
]

describe("OpenForge Intelligent Model Routing — Fallback System", () => {
  const catalog = makeCatalog()
  const engine = new ModelRoutingEngine({
    mode: "smart",
    fallback: {
      enabled: true,
      maxAttempts: 2,
      allowPaidFallback: false,
    },
  })

  const classification = {
    category: "code_generation" as const,
    confidence: 0.9,
    reasons: ["Test"],
    estimatedTokens: 200,
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    estimatedComplexity: "medium" as const,
  }

  test("Identifies recoverable vs non-recoverable errors", () => {
    expect(isRecoverableError("HTTP 429 Too Many Requests: Rate limit exceeded")).toBe(true)
    expect(isRecoverableError("HTTP 503 Service Unavailable")).toBe(true)
    expect(isRecoverableError("Connection timeout after 30000ms")).toBe(true)
    expect(isRecoverableError("Model does not support tools")).toBe(true)

    // Non-recoverable authentication/permission failures
    expect(isRecoverableError("HTTP 401 Unauthorized: Invalid API key")).toBe(false)
    expect(isRecoverableError("HTTP 403 Forbidden: Insufficient permissions")).toBe(false)
  })

  test("Manual Mode NEVER silently falls back to a different model", () => {
    const manualConfig = {
      ...DEFAULT_ROUTING_CONFIG,
      mode: "manual" as const,
      fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: true },
    }
    const decision = engine.route(catalog, { promptText: "Test" }, manualConfig)

    const result = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("primary-local") },
      decision,
      availableModels: catalog,
      classification,
      criteria: {},
      config: manualConfig,
      attemptedModels: new Set(["ollama/primary-local"]),
      error: new Error("Endpoint connection failed (503)"),
    })

    expect(result.success).toBe(false)
    expect(result.reason).toContain("manual mode is active")
  })

  test("Successfully falls back to next eligible model on recoverable error", () => {
    const config = engine.getConfig()
    const decision = engine.route(catalog, { promptText: "Test code" })

    const result = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("primary-local") },
      decision,
      availableModels: catalog,
      classification,
      criteria: {},
      config,
      attemptedModels: new Set(["ollama/primary-local"]),
      error: new Error("503 Service Unavailable"),
    })

    expect(result.success).toBe(true)
    expect(result.fallbackModel?.id).toBe("secondary-local" as any)
    expect(result.attempt?.attemptNumber).toBe(2)
  })

  test("Prohibits silent switch to paid provider when allowPaidFallback is false", () => {
    // Only primary local and expensive cloud exist
    const catalogWithoutSecondary = catalog.filter((m) => m.id !== "secondary-local")
    const config = {
      ...engine.getConfig(),
      fallback: {
        enabled: true,
        maxAttempts: 2,
        allowPaidFallback: false, // Disallow switching to paid
      },
    }
    const decision = engine.route(catalogWithoutSecondary, { promptText: "Test code" })

    const result = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("primary-local") },
      decision,
      availableModels: catalogWithoutSecondary,
      classification,
      criteria: {},
      config,
      attemptedModels: new Set(["ollama/primary-local"]),
      error: new Error("Rate limit exceeded 429"),
    })

    // Paid model must not be selected silently
    expect(result.success).toBe(false)
    expect(result.reason).toContain("No remaining alternative models satisfy")
  })

  test("Allows fallback to paid provider ONLY when allowPaidFallback is explicitly true", () => {
    const catalogWithoutSecondary = catalog.filter((m) => m.id !== "secondary-local")
    const config = {
      ...engine.getConfig(),
      fallback: {
        enabled: true,
        maxAttempts: 2,
        allowPaidFallback: true, // Explicitly authorized by user
      },
    }
    const decision = engine.route(catalogWithoutSecondary, { promptText: "Test code" })

    const result = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("primary-local") },
      decision,
      availableModels: catalogWithoutSecondary,
      classification,
      criteria: {},
      config,
      attemptedModels: new Set(["ollama/primary-local"]),
      error: new Error("Rate limit exceeded 429"),
    })

    expect(result.success).toBe(true)
    expect(result.fallbackModel?.id).toBe("expensive-cloud" as any)
  })

  test("Halts fallback when maxAttempts is exceeded (circuit breaker)", () => {
    const config = {
      ...engine.getConfig(),
      fallback: { enabled: true, maxAttempts: 1, allowPaidFallback: true },
    }
    const decision = engine.route(catalog, { promptText: "Test code" })

    const result = selectFallbackModel({
      currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("primary-local") },
      decision,
      availableModels: catalog,
      classification,
      criteria: {},
      config,
      attemptedModels: new Set(["ollama/primary-local"]), // already at 1 attempt
      error: new Error("503 Service Unavailable"),
    })

    expect(result.success).toBe(false)
    expect(result.reason).toContain("Maximum fallback attempts reached")
  })
})
