export * as ModelCapabilities from "./model-capabilities.js"

import type { Model } from "@opencode/schema/model"
import type { NormalizedModelCapabilities } from "./types.js"

const LOCAL_PROVIDERS = new Set(["ollama", "vllm", "lmstudio", "local-ai", "llama-cpp", "text-generation-webui"])

/**
 * Normalizes rich `Model.Info` schema records into clean, standardized
 * capability structures for the scoring and routing engine.
 * Never invents capabilities when metadata is missing.
 */
export function normalizeModelCapabilities(model: Model.Info): NormalizedModelCapabilities {
  const providerID = model.providerID
  const modelID = model.id
  const name = model.name ?? model.id

  // 1. Context & Output Limits (conservative defaults when missing)
  const contextWindow = model.limit?.context ?? 8_192
  const maxOutputTokens = model.limit?.output ?? 4_096

  // 2. Tool & Vision Support
  const supportsTools = Boolean(model.capabilities?.tools)
  const supportsVision = Boolean(
    model.capabilities?.input?.includes("image") || model.capabilities?.input?.includes("vision"),
  )

  // 3. Reasoning Capability Detection
  // If explicitly specified in capabilities or compatibility, honor the reliable metadata first
  const explicitReasoning = (model.capabilities as any)?.reasoning?.supported
  let supportsReasoning = false
  if (typeof explicitReasoning === "boolean") {
    supportsReasoning = explicitReasoning
  } else {
    // Check explicit compatibility flags or variants
    const hasReasoningCompatibility = Boolean(
      model.compatibility?.reasoningField ||
        model.compatibility?.supportsThinkingBlockBinding ||
        model.compatibility?.supportsEffortUpdates ||
        model.compatibility?.requireReasoning,
    )
    const hasReasoningVariant = Boolean(
      model.variants?.some((v) =>
        ["high", "medium", "low", "think", "thinking", "reasoning"].includes(String(v.id).toLowerCase()),
      ),
    )
    const hasReasoningName = /(?:-r1\b|o1\b|o3\b|thinking\b|reasoning\b|deepseek-r1)/i.test(
      `${model.family ?? ""} ${model.id} ${model.name ?? ""}`,
    )
    supportsReasoning = hasReasoningCompatibility || hasReasoningVariant || hasReasoningName
  }

  // 4. Streaming Support (standard across OpenForge chat models)
  const supportsStreaming = true

  // 5. Cost & Paid Status
  let inputCost = 0
  let outputCost = 0
  let hasExplicitCost = false

  if (model.cost && model.cost.length > 0) {
    const primaryCost = model.cost[0]
    if (primaryCost !== undefined && primaryCost !== null) {
      const parsedInput = typeof primaryCost.input === "number" ? primaryCost.input : Number(primaryCost.input)
      const parsedOutput = typeof primaryCost.output === "number" ? primaryCost.output : Number(primaryCost.output)
      if (!isNaN(parsedInput) && !isNaN(parsedOutput)) {
        inputCost = parsedInput
        outputCost = parsedOutput
        hasExplicitCost = true
      }
    }
  }

  const isLocal =
    LOCAL_PROVIDERS.has(String(providerID).toLowerCase()) || String(providerID).toLowerCase().includes("local")

  // Explicit pricing exists if cost was explicitly declared, or if the model runs on a recognized local provider ($0 cost)
  const hasExplicitPricing = hasExplicitCost || isLocal

  // A model is paid if:
  // 1) It has explicit non-zero cost (inputCost > 0 or outputCost > 0)
  // 2) OR it is a non-local remote provider whose pricing is unknown (conservative financial guardrail: unknown remote is treated as paid)
  // Only explicitly declared 0-cost or verified local providers are treated as non-paid (free).
  const isPaid = inputCost > 0 || outputCost > 0 || (!isLocal && !hasExplicitCost)

  // 6. Availability & Status
  const isAvailable = model.enabled !== false && model.status !== "deprecated"

  return {
    providerID,
    modelID,
    name,
    contextWindow,
    maxOutputTokens,
    supportsTools,
    supportsVision,
    supportsReasoning,
    supportsStreaming,
    isPaid,
    hasExplicitPricing,
    costPerMillionInputTokens: inputCost,
    costPerMillionOutputTokens: outputCost,
    isAvailable,
    family: model.family ? String(model.family) : undefined,
    status: model.status ?? "active",
  }
}
