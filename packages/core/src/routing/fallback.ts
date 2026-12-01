export * as FallbackSystem from "./fallback.js"

import type { Model } from "@opencode/schema/model"
import { normalizeModelCapabilities } from "./model-capabilities.js"
import { validateAgentCompatibility } from "./agent-requirements.js"
import type { FallbackAttempt, RoutingConfig, RoutingCriteria, RoutingDecision, TaskClassification } from "./types.js"

export interface FallbackSelectionResult {
  readonly success: boolean
  readonly fallbackModel?: Model.Ref
  readonly attempt?: FallbackAttempt
  readonly reason: string
}

/**
 * Evaluates whether an error condition is recoverable via model fallback.
 */
export function isRecoverableError(error: unknown): boolean {
  if (!error) return false
  const errStr = String(error).toLowerCase()

  // Authentication or forbidden errors are non-recoverable via model switching
  if (
    errStr.includes("401") ||
    errStr.includes("unauthorized") ||
    errStr.includes("forbidden") ||
    errStr.includes("403")
  ) {
    return false
  }

  // Recoverable errors
  if (
    errStr.includes("429") ||
    errStr.includes("rate limit") ||
    errStr.includes("quota") ||
    errStr.includes("unavailable") ||
    errStr.includes("503") ||
    errStr.includes("504") ||
    errStr.includes("timeout") ||
    errStr.includes("context length") ||
    errStr.includes("maximum context") ||
    errStr.includes("does not support tools") ||
    errStr.includes("model not found") ||
    errStr.includes("404")
  ) {
    return true
  }

  return true // default to attempting fallback for unspecified network/provider faults
}

/**
 * Selects the next eligible fallback model from available models, revalidating
 * all capabilities and strictly enforcing paid-switching and loop boundaries.
 */
export function selectFallbackModel(options: {
  readonly currentModel: Model.Ref
  readonly decision: RoutingDecision
  readonly availableModels: readonly Model.Info[]
  readonly classification: TaskClassification
  readonly criteria: RoutingCriteria
  readonly config: RoutingConfig
  readonly attemptedModels: ReadonlySet<string>
  readonly error: unknown
}): FallbackSelectionResult {
  const { currentModel, decision, availableModels, classification, criteria, config, attemptedModels, error } = options

  // 1. Manual mode NEVER silently switches models
  if (decision.mode === "manual" || !config.fallback.enabled) {
    return {
      success: false,
      reason: "Fallback is disabled or manual mode is active; automatic model switching is prohibited",
    }
  }

  // 2. Max attempts check
  const currentAttempts = attemptedModels.size
  if (currentAttempts >= config.fallback.maxAttempts) {
    return {
      success: false,
      reason: `Maximum fallback attempts reached (${config.fallback.maxAttempts})`,
    }
  }

  // 3. Error recoverability check
  if (!isRecoverableError(error)) {
    return {
      success: false,
      reason: "Error is non-recoverable (authentication or permission denial)",
    }
  }

  // 4. Find current model's paid status
  const currentInfo = availableModels.find((m) => m.providerID === currentModel.providerID && m.id === currentModel.id)
  const currentCaps = currentInfo ? normalizeModelCapabilities(currentInfo) : undefined
  const currentIsPaid = currentCaps?.isPaid ?? false

  // 5. Candidate selection from alternative models or remaining available models
  const candidateRefs = [
    ...decision.alternativeModels.map((alt) => ({
      providerID: alt.providerID,
      id: alt.modelID,
      variant: undefined,
    })),
    ...availableModels.map((m) => ({
      providerID: m.providerID,
      id: m.id,
      variant: undefined,
    })),
  ]

  for (const candidate of candidateRefs) {
    const candidateKey = `${candidate.providerID}/${candidate.id}`
    if (attemptedModels.has(candidateKey)) continue
    if (candidate.providerID === currentModel.providerID && candidate.id === currentModel.id) continue

    const candidateInfo = availableModels.find((m) => m.providerID === candidate.providerID && m.id === candidate.id)
    if (!candidateInfo) continue

    const candidateCaps = normalizeModelCapabilities(candidateInfo)
    if (!candidateCaps.isAvailable) continue

    // Revalidate tools
    if (classification.requiresTools && !candidateCaps.supportsTools) continue

    // Revalidate vision
    if (classification.requiresVision && !candidateCaps.supportsVision) continue

    // Revalidate context length
    if (candidateCaps.contextWindow < classification.estimatedTokens + 1_024) continue

    // Revalidate agent requirements
    const agentValidation = validateAgentCompatibility(candidateCaps, criteria.agentId)
    if (!agentValidation.valid) continue

    // STRICT FINANCIAL GUARDRAIL: Never silently switch from free/local to paid or unknown-pricing provider without explicit permission
    if (
      !currentIsPaid &&
      (candidateCaps.isPaid || !candidateCaps.hasExplicitPricing) &&
      !config.fallback.allowPaidFallback
    ) {
      continue // Skip paid or unknown-pricing candidate when allowPaidFallback is false
    }

    // Found valid fallback model!
    const targetRef = {
      providerID: candidateCaps.providerID,
      id: candidateCaps.modelID,
      variant: undefined,
    }

    const attempt: FallbackAttempt = {
      originalModel: currentModel,
      fallbackModel: targetRef,
      triggerReason: "provider_error",
      attemptNumber: currentAttempts + 1,
      errorDiagnostics: String(error),
      timestamp: Date.now(),
    }

    return {
      success: true,
      fallbackModel: targetRef,
      attempt,
      reason: `Fell back to ${candidateCaps.providerID}/${candidateCaps.modelID} after failure on ${currentModel.providerID}/${currentModel.id}`,
    }
  }

  return {
    success: false,
    reason: "No remaining alternative models satisfy the required capabilities and policy restrictions",
  }
}
