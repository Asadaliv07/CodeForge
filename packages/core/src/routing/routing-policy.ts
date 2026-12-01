export * as RoutingPolicy from "./routing-policy.js"

import type { Provider } from "@opencode/schema/provider"
import type { Model } from "@opencode/schema/model"
import type {
  ModelScoreBreakdown,
  RoutingConfig,
  RoutingCriteria,
  RoutingDecision,
  TaskClassification,
} from "./types.js"

/**
 * Evaluates scored models under the requested routing mode and policy rules,
 * generating a transparent, explainable decision.
 */
export function evaluatePolicy(
  scores: readonly ModelScoreBreakdown[],
  classification: TaskClassification,
  criteria: RoutingCriteria,
  config: RoutingConfig,
): RoutingDecision {
  const timestamp = Date.now()
  const mode = config.mode

  // 1. EXPLICIT SELECTION OR MANUAL MODE EVALUATION
  // Explicit manual selections (UI model picker or CLI --model) are strictly honored in all modes
  if (criteria.forcedModel) {
    const forced = criteria.forcedModel
    const found = scores.find(
      (s) => s.capabilities.providerID === forced.providerID && s.capabilities.modelID === forced.id,
    )

    if (found) {
      const reason =
        mode === "manual"
          ? `Explicitly selected by user in manual mode (${forced.providerID}/${forced.id})`
          : `Explicitly selected by user (${forced.providerID}/${forced.id})`
      const explanation = formatExplanation({
        task: classification.category,
        modelName: `${forced.providerID}/${forced.id}`,
        mode: mode === "manual" ? "manual" : mode,
        reasons: [reason, ...found.matches],
        limitations: found.limitations,
        alternatives: [],
        fallback: false,
      })

      return {
        selectedProvider: forced.providerID,
        selectedModel: forced.id,
        selectedVariant: forced.variant,
        taskCategory: classification.category,
        mode: mode === "manual" ? "manual" : mode,
        reason,
        reasons: [reason],
        capabilityMatches: found.matches,
        capabilityLimitations: found.limitations,
        alternativeModels: [],
        fallbackEligible: false, // Explicit selection never silently falls back
        explanation,
        decisionTimestamp: timestamp,
      }
    }
  }

  // 2. AUTOMATIC ROUTING (Smart, Cost-Conscious, Performance, or Manual with no forced selection)
  // Filter only eligible models
  const eligible = scores.filter((s) => s.eligible)

  if (eligible.length === 0) {
    // If no models are strictly eligible, fall back to first available or best-effort
    const firstAvailable = scores.find((s) => s.capabilities.isAvailable) ?? scores[0]
    const fallbackProvider = firstAvailable ? firstAvailable.capabilities.providerID : ("custom" as Provider.ID)
    const fallbackModel = firstAvailable ? firstAvailable.capabilities.modelID : ("default" as Model.ID)

    const reason = `No models satisfied all hard requirements for ${classification.category}; falling back to default available model`
    const explanation = formatExplanation({
      task: classification.category,
      modelName: `${fallbackProvider}/${fallbackModel}`,
      mode,
      reasons: [reason],
      limitations: ["No models strictly met all task and agent constraints"],
      alternatives: [],
      fallback: false,
    })

    return {
      selectedProvider: fallbackProvider,
      selectedModel: fallbackModel,
      taskCategory: classification.category,
      mode,
      reason,
      reasons: [reason],
      capabilityMatches: [],
      capabilityLimitations: ["No strictly compatible models available"],
      alternativeModels: [],
      fallbackEligible: false,
      explanation,
      decisionTimestamp: timestamp,
    }
  }

  // Sort descending by total score
  const sorted = [...eligible].sort((a, b) => b.totalScore - a.totalScore)
  const best = sorted[0]!

  const alternatives = sorted.slice(1, 4).map((alt) => ({
    providerID: alt.capabilities.providerID,
    modelID: alt.capabilities.modelID,
    score: alt.totalScore,
    isPaid: alt.capabilities.isPaid,
  }))

  const reasons: string[] = [`Ranked #1 with score ${best.totalScore}/100 in ${mode} mode`, ...best.matches]

  const explanation = formatExplanation({
    task: classification.category,
    modelName: `${best.capabilities.providerID}/${best.capabilities.modelID}`,
    mode,
    reasons,
    limitations: best.limitations,
    alternatives: alternatives.map((a) => `${a.providerID}/${a.modelID} (score: ${a.score})`),
    fallback: config.fallback.enabled && alternatives.length > 0,
  })

  return {
    selectedProvider: best.capabilities.providerID,
    selectedModel: best.capabilities.modelID,
    selectedVariant: undefined,
    taskCategory: classification.category,
    mode,
    reason: reasons[0]!,
    reasons,
    capabilityMatches: best.matches,
    capabilityLimitations: best.limitations,
    alternativeModels: alternatives,
    fallbackEligible: config.fallback.enabled && alternatives.length > 0,
    explanation,
    decisionTimestamp: timestamp,
  }
}

function formatExplanation(options: {
  readonly task: string
  readonly modelName: string
  readonly mode: string
  readonly reasons: readonly string[]
  readonly limitations: readonly string[]
  readonly alternatives: readonly string[]
  readonly fallback: boolean
}): string {
  const lines: string[] = [
    `Routing Decision (${options.mode.toUpperCase()} mode)`,
    `Task Category: ${options.task}`,
    `Selected Model: ${options.modelName}`,
    "",
    "Reasons:",
    ...options.reasons.map((r) => `  - ${r}`),
  ]

  if (options.limitations.length > 0) {
    lines.push("", "Limitations:")
    lines.push(...options.limitations.map((l) => `  - ${l}`))
  }

  if (options.alternatives.length > 0) {
    lines.push("", "Eligible Alternatives:")
    lines.push(...options.alternatives.map((a) => `  - ${a}`))
  }

  lines.push("", `Fallback: ${options.fallback ? "Enabled" : "Disabled"}`)

  return lines.join("\n")
}
