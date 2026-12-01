export * as ModelScorer from "./model-scorer.js"

import type { Model } from "@opencode/schema/model"
import { normalizeModelCapabilities } from "./model-capabilities.js"
import { validateAgentCompatibility } from "./agent-requirements.js"
import type {
  ModelScoreBreakdown,
  NormalizedModelCapabilities,
  RoutingConfig,
  RoutingCriteria,
  RoutingMode,
  TaskClassification,
} from "./types.js"

interface ScoringWeights {
  readonly capability: number
  readonly context: number
  readonly cost: number
  readonly performance: number
  readonly preference: number
}

function getWeightsForMode(mode: RoutingMode, config: RoutingConfig): ScoringWeights {
  switch (mode) {
    case "cost":
      return {
        capability: 0.25,
        context: 0.15,
        cost: 0.5, // Heavily favors free and low-cost models
        performance: 0.05,
        preference: 0.05,
      }
    case "performance":
      return {
        capability: 0.35,
        context: 0.2,
        cost: 0.05,
        performance: 0.35, // Heavily favors reasoning, high limits, and advanced families
        preference: 0.05,
      }
    case "smart":
    case "manual":
    default: {
      const isFrugal = config.preferences.costSensitivity === "frugal"
      const isUnconstrained = config.preferences.costSensitivity === "unconstrained"
      return {
        capability: 0.35,
        context: 0.2,
        cost: isFrugal ? 0.3 : isUnconstrained ? 0.05 : 0.15,
        performance: isUnconstrained ? 0.3 : 0.2,
        preference: 0.1,
      }
    }
  }
}

/**
 * Scores a single model against a classified task and routing configuration.
 */
export function scoreModel(
  model: Model.Info,
  classification: TaskClassification,
  criteria: RoutingCriteria,
  config: RoutingConfig,
): ModelScoreBreakdown {
  const caps = normalizeModelCapabilities(model)
  const matches: string[] = []
  const limitations: string[] = []

  // 1. HARD CONSTRAINTS (Disqualification checks)
  if (!caps.isAvailable) {
    return createDisqualifiedBreakdown(model, caps, "Model is disabled or deprecated", matches, limitations)
  }

  // Tool requirement check
  if (classification.requiresTools && !caps.supportsTools) {
    limitations.push("Does not support function/tool calling")
    return createDisqualifiedBreakdown(
      model,
      caps,
      "Task requires tool execution, but model lacks tool calling support",
      matches,
      limitations,
    )
  }
  if (caps.supportsTools) {
    matches.push("Supports tool calling")
  }

  // Vision requirement check
  if (classification.requiresVision && !caps.supportsVision) {
    limitations.push("Does not support image/vision input")
    return createDisqualifiedBreakdown(
      model,
      caps,
      "Task requires visual inspection, but model does not support image input",
      matches,
      limitations,
    )
  }
  if (caps.supportsVision) {
    matches.push("Supports vision input")
  }

  // Context length check: prompt must fit inside model context window with headroom
  const requiredTokensWithHeadroom = classification.estimatedTokens + 1_024
  if (caps.contextWindow < requiredTokensWithHeadroom) {
    limitations.push(
      `Context window (${caps.contextWindow}) is smaller than required token budget (${requiredTokensWithHeadroom})`,
    )
    return createDisqualifiedBreakdown(
      model,
      caps,
      `Context window (${caps.contextWindow.toLocaleString()}) cannot accommodate estimated prompt size (${requiredTokensWithHeadroom.toLocaleString()})`,
      matches,
      limitations,
    )
  }

  // Agent-specific mandatory requirements check
  const agentValidation = validateAgentCompatibility(caps, criteria.agentId)
  if (!agentValidation.valid) {
    limitations.push(agentValidation.reason ?? "Agent compatibility requirements violated")
    return createDisqualifiedBreakdown(
      model,
      caps,
      agentValidation.reason ?? "Violates agent requirements",
      matches,
      limitations,
    )
  }

  // Paid provider restrictions check
  if (caps.isPaid) {
    const allowedPaid = config.preferences.allowedPaidProviders
    if (allowedPaid.length > 0 && !allowedPaid.includes(caps.providerID)) {
      limitations.push(`Provider '${caps.providerID}' is not in allowedPaidProviders list`)
      return createDisqualifiedBreakdown(
        model,
        caps,
        `Provider '${caps.providerID}' is a paid provider not listed in allowedPaidProviders`,
        matches,
        limitations,
      )
    }
    if (
      config.preferences.maxCostPerMillionTokens &&
      caps.costPerMillionInputTokens > config.preferences.maxCostPerMillionTokens
    ) {
      limitations.push(
        `Input cost (\$${caps.costPerMillionInputTokens}/M) exceeds maxCostPerMillionTokens threshold (\$${config.preferences.maxCostPerMillionTokens}/M)`,
      )
      return createDisqualifiedBreakdown(
        model,
        caps,
        `Token cost exceeds configured cost threshold`,
        matches,
        limitations,
      )
    }
  } else {
    matches.push("Local/free provider (zero token cost)")
  }

  // Reasoning requirement check
  if (classification.requiresReasoning) {
    if (caps.supportsReasoning) {
      matches.push("Supports deep reasoning capabilities required for task")
    } else {
      limitations.push("Lacks reasoning/thinking capabilities for complex task")
    }
  }

  // 2. SOFT COMPONENT SCORES (0.0 to 100.0)

  // A. Capability Score (0-100)
  let capabilityScore = 70.0
  if (classification.requiresTools && caps.supportsTools) capabilityScore += 15.0
  if (classification.requiresVision && caps.supportsVision) capabilityScore += 15.0
  if (classification.requiresReasoning && caps.supportsReasoning) capabilityScore += 20.0
  if (classification.requiresReasoning && !caps.supportsReasoning) capabilityScore -= 30.0

  // For low-complexity tasks, favor lightweight/lean models to reduce latency and conserve resources
  if (classification.estimatedComplexity === "low") {
    if (!caps.supportsReasoning) {
      capabilityScore += 20.0
      matches.push("Lightweight model well-suited for low-complexity task")
    } else {
      capabilityScore -= 15.0
      limitations.push("Heavy reasoning model is over-provisioned for low-complexity task")
    }
  }
  capabilityScore = Math.min(100.0, Math.max(10.0, capabilityScore))

  // B. Context Score (0-100)
  // Higher context provides more buffer for extended reasoning and history
  let contextScore = 50.0
  if (classification.estimatedComplexity === "low") {
    // Any model with sufficient headroom satisfies context needs for simple tasks
    contextScore = 80.0
  } else {
    if (caps.contextWindow >= 1_000_000) contextScore = 100.0
    else if (caps.contextWindow >= 200_000) contextScore = 90.0
    else if (caps.contextWindow >= 128_000) contextScore = 80.0
    else if (caps.contextWindow >= 64_000) contextScore = 70.0
    else if (caps.contextWindow >= 32_000) contextScore = 60.0
    else contextScore = 40.0
  }

  // C. Cost Score (0-100)
  // Free / local models get 100. Very expensive models get lower scores unless unconstrained.
  // CRITICAL: Unknown pricing is NEVER treated as free ($0) and receives a conservative score (50.0).
  let costScore = 100.0
  if (caps.isPaid) {
    if (!caps.hasExplicitPricing) {
      // Conservative handling for unknown pricing:
      // Unknown models must NEVER be treated as free ($0) and must never outrank verified free/cheap models.
      costScore = 50.0
      limitations.push("Pricing metadata is unverified/unknown; scored conservatively as potentially paid")
    } else {
      const totalCost = caps.costPerMillionInputTokens + caps.costPerMillionOutputTokens
      if (totalCost === 0) costScore = 100.0
      else if (totalCost <= 1.0) costScore = 85.0
      else if (totalCost <= 5.0) costScore = 70.0
      else if (totalCost <= 15.0) costScore = 55.0
      else if (totalCost <= 30.0) costScore = 40.0
      else costScore = 25.0
    }
  } else {
    matches.push("Local/free provider (zero token cost)")
  }

  // D. Performance Score (0-100)
  let performanceScore = 60.0
  if (classification.estimatedComplexity !== "low") {
    if (caps.supportsReasoning) performanceScore += 20.0
    if (caps.maxOutputTokens >= 8_192) performanceScore += 10.0
    if (
      caps.family &&
      ["claude", "gpt-4", "o1", "o3", "gemini-2", "qwen-max"].some((f) => caps.family?.toLowerCase().includes(f))
    ) {
      performanceScore += 10.0
    }
  } else {
    // For low complexity tasks, lean/lightweight models offer optimal latency
    if (!caps.supportsReasoning && caps.contextWindow <= 32_000) {
      performanceScore += 15.0
    }
  }
  performanceScore = Math.min(100.0, Math.max(20.0, performanceScore))

  // E. Preference Score (0-100)
  let preferenceScore = 50.0
  if (config.preferences.preferredProviders.includes(caps.providerID)) {
    preferenceScore = 100.0
    matches.push(`Provider '${caps.providerID}' is explicitly in user preferredProviders`)
  }

  // 3. WEIGHTED FINAL SCORE
  const weights = getWeightsForMode(config.mode, config)
  const totalScore =
    weights.capability * capabilityScore +
    weights.context * contextScore +
    weights.cost * costScore +
    weights.performance * performanceScore +
    weights.preference * preferenceScore

  return {
    model,
    capabilities: caps,
    totalScore: Math.round(totalScore * 10) / 10,
    capabilityScore,
    contextScore,
    costScore,
    performanceScore,
    preferenceScore,
    eligible: true,
    matches,
    limitations,
  }
}

function createDisqualifiedBreakdown(
  model: Model.Info,
  capabilities: NormalizedModelCapabilities,
  rejectionReason: string,
  matches: readonly string[],
  limitations: readonly string[],
): ModelScoreBreakdown {
  return {
    model,
    capabilities,
    totalScore: 0.0,
    capabilityScore: 0.0,
    contextScore: 0.0,
    costScore: 0.0,
    performanceScore: 0.0,
    preferenceScore: 0.0,
    eligible: false,
    rejectionReason,
    matches,
    limitations,
  }
}
