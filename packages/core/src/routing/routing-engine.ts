export * as RoutingEngine from "./routing-engine.js"

import type { Model } from "@opencode/schema/model"
import { classifyTask } from "./task-classifier.js"
import { scoreModel } from "./model-scorer.js"
import { evaluatePolicy } from "./routing-policy.js"
import { selectFallbackModel, type FallbackSelectionResult } from "./fallback.js"
import {
  DEFAULT_ROUTING_CONFIG,
  type ModelScoreBreakdown,
  type RoutingConfig,
  type RoutingCriteria,
  type RoutingDecision,
  type TaskClassification,
} from "./types.js"

export class ModelRoutingEngine {
  private config: RoutingConfig

  constructor(initialConfig?: Partial<RoutingConfig>) {
    this.config = {
      ...DEFAULT_ROUTING_CONFIG,
      ...initialConfig,
      fallback: {
        ...DEFAULT_ROUTING_CONFIG.fallback,
        ...initialConfig?.fallback,
      },
      preferences: {
        ...DEFAULT_ROUTING_CONFIG.preferences,
        ...initialConfig?.preferences,
      },
    }
  }

  public getConfig(): RoutingConfig {
    return this.config
  }

  public updateConfig(update: Partial<RoutingConfig>): void {
    this.config = {
      ...this.config,
      ...update,
      fallback: {
        ...this.config.fallback,
        ...update.fallback,
      },
      preferences: {
        ...this.config.preferences,
        ...update.preferences,
      },
    }
  }

  /**
   * Classifies an incoming task into one of 12 categories using zero-LLM heuristics.
   */
  public classify(criteria: RoutingCriteria): TaskClassification {
    return classifyTask(criteria)
  }

  /**
   * Scores a collection of available models for a given task and criteria.
   */
  public score(
    models: readonly Model.Info[],
    criteria: RoutingCriteria,
    configOverride?: Partial<RoutingConfig>,
  ): {
    readonly classification: TaskClassification
    readonly scores: readonly ModelScoreBreakdown[]
  } {
    const activeConfig: RoutingConfig = configOverride
      ? {
          ...this.config,
          ...configOverride,
          fallback: { ...this.config.fallback, ...configOverride.fallback },
          preferences: { ...this.config.preferences, ...configOverride.preferences },
        }
      : this.config

    const classification = this.classify(criteria)
    const scores = models.map((m) => scoreModel(m, classification, criteria, activeConfig))

    return { classification, scores }
  }

  /**
   * Routes an incoming task to the optimal model based on active mode and criteria.
   */
  public route(
    models: readonly Model.Info[],
    criteria: RoutingCriteria,
    configOverride?: Partial<RoutingConfig>,
  ): RoutingDecision {
    const activeConfig: RoutingConfig = configOverride
      ? {
          ...this.config,
          ...configOverride,
          fallback: { ...this.config.fallback, ...configOverride.fallback },
          preferences: { ...this.config.preferences, ...configOverride.preferences },
        }
      : this.config

    const { classification, scores } = this.score(models, criteria, activeConfig)
    return evaluatePolicy(scores, classification, criteria, activeConfig)
  }

  /**
   * Selects an eligible fallback model when the current model encounters a failure.
   */
  public fallback(options: {
    readonly currentModel: Model.Ref
    readonly decision: RoutingDecision
    readonly availableModels: readonly Model.Info[]
    readonly criteria: RoutingCriteria
    readonly attemptedModels: ReadonlySet<string>
    readonly error: unknown
    readonly configOverride?: Partial<RoutingConfig>
  }): FallbackSelectionResult {
    const activeConfig: RoutingConfig = options.configOverride
      ? {
          ...this.config,
          ...options.configOverride,
          fallback: { ...this.config.fallback, ...options.configOverride.fallback },
          preferences: { ...this.config.preferences, ...options.configOverride.preferences },
        }
      : this.config

    const classification = this.classify(options.criteria)

    return selectFallbackModel({
      currentModel: options.currentModel,
      decision: options.decision,
      availableModels: options.availableModels,
      classification,
      criteria: options.criteria,
      config: activeConfig,
      attemptedModels: options.attemptedModels,
      error: options.error,
    })
  }
}
