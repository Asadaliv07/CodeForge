export * as RoutingTypes from "./types.js"

import type { Model } from "@opencode/schema/model"
import type { Provider } from "@opencode/schema/provider"
import type { Agent } from "@opencode/schema/agent"
import type { ConfigRouting } from "@opencode/schema/config/routing"

export type RoutingMode = ConfigRouting.RoutingMode
export type CostSensitivity = ConfigRouting.CostSensitivity
export type ReasoningPriority = ConfigRouting.ReasoningPriority

/**
 * The 12 standard task categories defined in Phase 6.
 */
export type TaskCategory =
  | "simple_question"
  | "code_explanation"
  | "code_generation"
  | "bug_fixing"
  | "complex_debugging"
  | "code_review"
  | "architecture_planning"
  | "large_scale_refactoring"
  | "testing"
  | "documentation"
  | "tool_intensive"
  | "multimodal_vision"

export type ComplexityLevel = "low" | "medium" | "high" | "extreme"

export interface TaskClassification {
  readonly category: TaskCategory
  readonly confidence: number // 0.0 - 1.0
  readonly reasons: readonly string[]
  readonly estimatedTokens: number
  readonly requiresTools: boolean
  readonly requiresVision: boolean
  readonly requiresReasoning: boolean
  readonly estimatedComplexity: ComplexityLevel
}

export interface NormalizedModelCapabilities {
  readonly providerID: Provider.ID
  readonly modelID: Model.ID
  readonly name: string
  readonly contextWindow: number
  readonly maxOutputTokens: number
  readonly supportsTools: boolean
  readonly supportsVision: boolean
  readonly supportsReasoning: boolean
  readonly supportsStreaming: boolean
  readonly isPaid: boolean
  readonly hasExplicitPricing: boolean
  readonly costPerMillionInputTokens: number
  readonly costPerMillionOutputTokens: number
  readonly isAvailable: boolean
  readonly family?: string
  readonly status: "alpha" | "beta" | "deprecated" | "active"
}

export interface ModelScoreBreakdown {
  readonly model: Model.Info
  readonly capabilities: NormalizedModelCapabilities
  readonly totalScore: number // 0.0 - 100.0
  readonly capabilityScore: number
  readonly contextScore: number
  readonly costScore: number
  readonly performanceScore: number
  readonly preferenceScore: number
  readonly eligible: boolean
  readonly rejectionReason?: string
  readonly matches: readonly string[]
  readonly limitations: readonly string[]
}

export interface RoutingDecision {
  readonly selectedProvider: Provider.ID
  readonly selectedModel: Model.ID
  readonly selectedVariant?: Model.VariantID
  readonly taskCategory: TaskCategory
  readonly mode: RoutingMode
  readonly reason: string
  readonly reasons: readonly string[]
  readonly capabilityMatches: readonly string[]
  readonly capabilityLimitations: readonly string[]
  readonly alternativeModels: readonly {
    readonly providerID: Provider.ID
    readonly modelID: Model.ID
    readonly score: number
    readonly isPaid: boolean
  }[]
  readonly fallbackEligible: boolean
  readonly explanation: string
  readonly decisionTimestamp: number
}

export interface RoutingCriteria {
  readonly promptText?: string
  readonly systemInstructions?: string
  readonly historyMessageCount?: number
  readonly agentId?: Agent.ID
  readonly forcedModel?: Model.Ref
  readonly attachedImages?: readonly string[]
  readonly requiredCapabilities?: {
    readonly tools?: boolean
    readonly vision?: boolean
    readonly reasoning?: boolean
  }
}

export interface FallbackAttempt {
  readonly originalModel: Model.Ref
  readonly fallbackModel: Model.Ref
  readonly triggerReason:
    | "model_unavailable"
    | "rate_limited"
    | "context_overflow"
    | "missing_tool_support"
    | "provider_error"
  readonly attemptNumber: number
  readonly errorDiagnostics: string
  readonly timestamp: number
}

export interface RoutingConfig {
  readonly mode: RoutingMode
  readonly fallback: {
    readonly enabled: boolean
    readonly maxAttempts: number
    readonly allowPaidFallback: boolean
  }
  readonly preferences: {
    readonly costSensitivity: CostSensitivity
    readonly reasoningPriority: ReasoningPriority
    readonly preferredProviders: readonly string[]
    readonly allowedPaidProviders: readonly string[]
    readonly maxCostPerMillionTokens?: number
  }
}

export const DEFAULT_ROUTING_CONFIG: RoutingConfig = {
  mode: "manual",
  fallback: {
    enabled: false,
    maxAttempts: 2,
    allowPaidFallback: false,
  },
  preferences: {
    costSensitivity: "balanced",
    reasoningPriority: "high",
    preferredProviders: [],
    allowedPaidProviders: [],
  },
}
