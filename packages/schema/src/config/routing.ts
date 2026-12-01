export * as ConfigRouting from "./routing.js"

import { Schema } from "effect"
import { NonNegativeInt, optional } from "../schema.js"

export const RoutingMode = Schema.Literals(["manual", "smart", "cost", "performance"]).annotate({
  identifier: "Config.Routing.Mode",
  description:
    "Routing mode: 'manual' (default, strictly user-selected), 'smart' (automated multi-factor), 'cost' (prefer frugal/free), 'performance' (prefer highest capability)",
})
export type RoutingMode = typeof RoutingMode.Type

export const CostSensitivity = Schema.Literals(["frugal", "balanced", "unconstrained"]).annotate({
  identifier: "Config.Routing.CostSensitivity",
  description:
    "Cost sensitivity tier: 'frugal' (penalize paid models strongly), 'balanced' (standard trade-off), 'unconstrained' (ignore cost)",
})
export type CostSensitivity = typeof CostSensitivity.Type

export const ReasoningPriority = Schema.Literals(["low", "medium", "high"]).annotate({
  identifier: "Config.Routing.ReasoningPriority",
  description: "Priority weight given to reasoning capabilities when selecting models",
})
export type ReasoningPriority = typeof ReasoningPriority.Type

export class FallbackConfig extends Schema.Class<FallbackConfig>("Config.Routing.Fallback")({
  enabled: Schema.Boolean.pipe(optional).annotate({
    description: "Whether automatic fallback is enabled when a selected model fails (default: false)",
  }),
  maxAttempts: NonNegativeInt.pipe(optional).annotate({
    description: "Maximum fallback attempts before halting execution (default: 2)",
  }),
  allowPaidFallback: Schema.Boolean.pipe(optional).annotate({
    description:
      "Whether fallback is permitted to switch from a free/local provider to a paid provider (default: false)",
  }),
}) {}

export class PreferencesConfig extends Schema.Class<PreferencesConfig>("Config.Routing.Preferences")({
  costSensitivity: CostSensitivity.pipe(optional).annotate({
    description: "Sensitivity to token pricing in scoring calculations (default: 'balanced')",
  }),
  reasoningPriority: ReasoningPriority.pipe(optional).annotate({
    description: "Weight given to model reasoning depth (default: 'high')",
  }),
  preferredProviders: Schema.Array(Schema.String).pipe(optional).annotate({
    description: "List of provider IDs to receive preference bonuses in scoring",
  }),
  allowedPaidProviders: Schema.Array(Schema.String).pipe(optional).annotate({
    description: "Explicitly allowed paid provider IDs for smart and fallback routing",
  }),
  maxCostPerMillionTokens: Schema.Number.pipe(optional).annotate({
    description: "Maximum input token cost threshold in USD per million tokens",
  }),
}) {}

export class Info extends Schema.Class<Info>("Config.Routing")({
  mode: RoutingMode.pipe(optional).annotate({
    description: "CodeForge model routing mode (default: 'manual')",
  }),
  fallback: FallbackConfig.pipe(optional).annotate({
    description: "Fallback configuration",
  }),
  preferences: PreferencesConfig.pipe(optional).annotate({
    description: "Routing preferences and prioritization criteria",
  }),
}) {}
