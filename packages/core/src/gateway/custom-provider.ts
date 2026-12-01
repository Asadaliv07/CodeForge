export * as CustomProvider from "./custom-provider.js"

import { Provider } from "@opencode/schema/provider"
import { Model } from "@opencode/schema/model"
import { Integration } from "@opencode/schema/integration"
import { Money } from "@opencode/schema/money"
import type { CustomModelConfig, CustomProviderConfig, DiscoveredModel } from "./types.js"
import { sanitizeCustomHeaders } from "./security.js"
import { inferFamily } from "./discovery.js"

const DEFAULT_PACKAGE = "@opencode/ai/providers/openai-compatible"

/**
 * Builds a valid Provider.Info schema object from a CustomProviderConfig.
 */
export function buildProviderInfo(config: CustomProviderConfig): Provider.Info {
  const providerID = Provider.ID.make(config.id)
  const settings: Record<string, unknown> = {
    baseURL: config.baseURL,
  }

  if (config.apiKey && config.apiKey.trim()) {
    settings.apiKey = config.apiKey.trim()
  }
  if (config.timeout !== undefined) settings.timeout = config.timeout
  if (config.headerTimeout !== undefined) settings.headerTimeout = config.headerTimeout
  if (config.chunkTimeout !== undefined) settings.chunkTimeout = config.chunkTimeout

  return {
    id: providerID,
    name: config.name,
    activation: "enabled",
    package: config.package ?? DEFAULT_PACKAGE,
    integrationID: Integration.ID.make(config.id),
    settings,
    headers: sanitizeCustomHeaders(config.headers),
  }
}

/**
 * Builds a Model.Info object from custom model configuration or discovered model.
 */
export function buildModelInfo(providerID: Provider.ID, model: CustomModelConfig | DiscoveredModel): Model.Info {
  const modelID = Model.ID.make(model.id)
  const base = Model.Info.default(providerID, modelID)

  const capabilities =
    "capabilities" in model && model.capabilities
      ? {
          tools: model.capabilities.tools ?? true,
          input: ["text", ...(model.capabilities.vision ? (["image"] as const) : [])],
          output: ["text"] as const,
          temperature: true,
          reasoning:
            "reasoning" in model.capabilities && model.capabilities.reasoning
              ? typeof model.capabilities.reasoning === "boolean"
                ? model.capabilities.reasoning
                  ? { supported: true }
                  : { supported: false }
                : {
                    supported: model.capabilities.reasoning.supported,
                    effort: model.capabilities.reasoning.effort,
                  }
              : undefined,
        }
      : {
          tools: true,
          input: ["text"] as const,
          output: ["text"] as const,
          temperature: true,
        }

  const limit: Model.Info["limit"] = {
    context: ("contextLength" in model && model.contextLength) || base.limit.context || 128_000,
    output: ("maxOutputTokens" in model && model.maxOutputTokens) || base.limit.output || 16_384,
  }

  const cost: Model.Info["cost"] =
    "cost" in model && model.cost
      ? [
          {
            input: Money.USDPerMillionTokens.make(model.cost.input),
            output: Money.USDPerMillionTokens.make(model.cost.output),
            cache: {
              read: Money.USDPerMillionTokens.zero,
              write: Money.USDPerMillionTokens.zero,
            },
          },
        ]
      : []

  return {
    ...base,
    id: modelID,
    modelID,
    providerID,
    name: model.name || model.id,
    family: model.family ? Model.Family.make(model.family) : Model.Family.make(inferFamily(model.id) ?? "custom"),
    capabilities,
    limit,
    cost,
    status: "active",
    enabled: true,
  }
}
