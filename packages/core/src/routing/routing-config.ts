export * as RoutingConfigService from "./routing-config.js"

import type { Config } from "@opencode/schema/config"
import type { ConfigRouting } from "@opencode/schema/config/routing"
import { DEFAULT_ROUTING_CONFIG, type RoutingConfig } from "./types.js"

/**
 * Resolves a normalized RoutingConfig from OpenForge's global configuration.
 */
export function resolveRoutingConfig(config?: Config.Info): RoutingConfig {
  const routing = (config as any)?.routing as ConfigRouting.Info | undefined

  if (!routing) {
    return DEFAULT_ROUTING_CONFIG
  }

  return {
    mode: routing.mode ?? DEFAULT_ROUTING_CONFIG.mode,
    fallback: {
      enabled: routing.fallback?.enabled ?? DEFAULT_ROUTING_CONFIG.fallback.enabled,
      maxAttempts: routing.fallback?.maxAttempts ?? DEFAULT_ROUTING_CONFIG.fallback.maxAttempts,
      allowPaidFallback: routing.fallback?.allowPaidFallback ?? DEFAULT_ROUTING_CONFIG.fallback.allowPaidFallback,
    },
    preferences: {
      costSensitivity: routing.preferences?.costSensitivity ?? DEFAULT_ROUTING_CONFIG.preferences.costSensitivity,
      reasoningPriority: routing.preferences?.reasoningPriority ?? DEFAULT_ROUTING_CONFIG.preferences.reasoningPriority,
      preferredProviders:
        routing.preferences?.preferredProviders ?? DEFAULT_ROUTING_CONFIG.preferences.preferredProviders,
      allowedPaidProviders:
        routing.preferences?.allowedPaidProviders ?? DEFAULT_ROUTING_CONFIG.preferences.allowedPaidProviders,
      maxCostPerMillionTokens: routing.preferences?.maxCostPerMillionTokens,
    },
  }
}
