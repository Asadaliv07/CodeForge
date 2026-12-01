export * as LLMGateway from "./gateway.js"

import { Context, Effect, Layer, Scope } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Provider } from "@opencode/schema/provider"
import { Model } from "@opencode/schema/model"
import { Integration } from "@opencode/schema/integration"
import { Provider as CoreProvider } from "../provider.js"
import { Model as CoreModel } from "../model.js"
import { Credential as CoreCredential } from "../credential.js"
import { Integration as CoreIntegration } from "../integration.js"
import { Bus } from "../bus.js"
import { Location } from "../location.js"
import type {
  ConnectionTestResult,
  CustomModelConfig,
  CustomProviderConfig,
  DiscoveredModel,
  GatewayProviderStatus,
  GatewaySanitizedError,
} from "./types.js"
import { sanitizeGatewayError, validateEndpointURL } from "./security.js"
import { discoverEndpointModels, inferCapabilities } from "./discovery.js"
import { testConnection } from "./validator.js"
import { buildModelInfo, buildProviderInfo } from "./custom-provider.js"
import {
  ModelRoutingEngine,
  type ModelScoreBreakdown,
  type RoutingConfig,
  type RoutingCriteria,
  type RoutingDecision,
  type TaskClassification,
} from "../routing/index.js"

export interface Interface {
  /**
   * Returns all available providers (both built-in and custom) with status, availability, and model summary.
   */
  readonly listProviders: () => Effect.Effect<readonly GatewayProviderStatus[]>

  /**
   * Returns details for a single provider.
   */
  readonly getProvider: (id: string) => Effect.Effect<GatewayProviderStatus | undefined>

  /**
   * Tests connection and connectivity to an OpenAI-compatible endpoint.
   */
  readonly testConnection: (config: CustomProviderConfig) => Effect.Effect<ConnectionTestResult>

  /**
   * Discovers models exposed by an OpenAI-compatible endpoint.
   */
  readonly discoverModels: (
    config: CustomProviderConfig,
  ) => Effect.Effect<readonly DiscoveredModel[], GatewaySanitizedError>

  /**
   * Registers a custom OpenAI-compatible provider with secure credentials into OpenForge.
   */
  readonly registerCustomProvider: (
    config: CustomProviderConfig,
    models?: readonly (CustomModelConfig | DiscoveredModel)[],
  ) => Effect.Effect<
    {
      readonly provider: Provider.Info
      readonly models: readonly Model.Info[]
      readonly connection?: ConnectionTestResult
    },
    Error
  >

  /**
   * Unregisters a custom provider.
   */
  readonly unregisterCustomProvider: (id: string) => Effect.Effect<boolean>

  /**
   * Returns detailed capabilities for a specific model.
   */
  readonly getModelCapabilities: (providerID: string, modelID: string) => Effect.Effect<Model.Capabilities | undefined>

  /**
   * Validates if a model satisfies an OpenForge agent's operational requirements.
   * E.g. Developer & Debugger agents require tool calling; Architect & Reviewer require text output.
   */
  readonly validateAgentCompatibility: (
    agentRole: "architect" | "developer" | "debugger" | "reviewer" | "tester",
    providerID: string,
    modelID: string,
  ) => Effect.Effect<{
    readonly compatible: boolean
    readonly missingCapabilities: readonly string[]
    readonly warnings: readonly string[]
  }>

  /**
   * Sanitizes an arbitrary error to strip secrets, keys, or internal network details.
   */
  readonly sanitizeError: (cause: unknown) => GatewaySanitizedError

  /**
   * Intelligently routes a task to the optimal model based on task requirements,
   * model capabilities, agent requirements, and routing policy.
   */
  readonly routeModel: (
    criteria: RoutingCriteria,
    configOverride?: Partial<RoutingConfig>,
  ) => Effect.Effect<RoutingDecision>

  /**
   * Classifies an incoming task into one of 12 standard categories using fast zero-LLM heuristics.
   */
  readonly classifyTask: (criteria: RoutingCriteria) => Effect.Effect<TaskClassification>

  /**
   * Evaluates and scores all available models against the given task criteria.
   */
  readonly scoreModels: (
    criteria: RoutingCriteria,
    configOverride?: Partial<RoutingConfig>,
  ) => Effect.Effect<readonly ModelScoreBreakdown[]>
}

export class Service extends Context.Service<Service, Interface>()("@openforge/LLMGateway") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const providers = yield* CoreProvider.Service
    const models = yield* CoreModel.Service
    const credentials = yield* Effect.serviceOption(CoreCredential.Service)
    const integrations = yield* Effect.serviceOption(CoreIntegration.Service)
    const scope = yield* Scope.Scope

    // Dynamic registry for registered custom providers and models
    const customRegistry = new Map<
      string,
      {
        config: CustomProviderConfig
        providerInfo: Provider.Info
        modelInfos: Model.Info[]
      }
    >()

    // Register transform hooks into Provider.Service and Model.Service
    yield* providers.transform((editor) => {
      for (const [, entry] of customRegistry) {
        editor.add({
          info: entry.providerInfo,
          models: entry.modelInfos,
        })
      }
    })

    yield* models.transform((editor) => {
      for (const [id, entry] of customRegistry) {
        const providerID = Provider.ID.make(id)
        for (const m of entry.modelInfos) {
          editor.update(providerID, m.id, (target) => {
            Object.assign(target, m)
          })
        }
        if (entry.config.defaultModelId) {
          editor.default.set(providerID, Model.ID.make(entry.config.defaultModelId))
        }
      }
    })

    const listProviders = Effect.fn("LLMGateway.listProviders")(function* () {
      const snapshot = yield* providers.snapshot()
      const allModels = yield* models.all()
      const credList = credentials._tag === "Some" ? yield* credentials.value.all() : []
      const credMap = new Set(credList.map((c) => c.integrationID))

      const results: GatewayProviderStatus[] = []

      for (const [id, def] of snapshot.records) {
        const isBuiltin =
          def.provider.package.startsWith("@opencode/ai/providers/") &&
          def.provider.package !== "@opencode/ai/providers/openai-compatible"

        const providerModels = allModels.filter((m) => m.providerID === id)
        const hasCreds = def.provider.integrationID ? credMap.has(def.provider.integrationID) : false
        const baseURL = typeof def.provider.settings?.baseURL === "string" ? def.provider.settings.baseURL : undefined
        const isAvailable = snapshot.available.some((a) => a.provider.id === id)

        results.push({
          id,
          name: def.provider.name,
          type: isBuiltin ? "builtin" : "custom",
          isAvailable,
          baseURL,
          modelCount: providerModels.length,
          hasCredentials: hasCreds || def.provider.settings?.apiKey !== undefined,
          models: providerModels.map((m) => ({
            id: m.id,
            name: m.name,
            tools: m.capabilities.tools,
            vision: m.capabilities.input.includes("image"),
          })),
        })
      }

      return results
    })

    const getProvider = Effect.fn("LLMGateway.getProvider")(function* (id: string) {
      const all = yield* listProviders()
      return all.find((p) => p.id === id)
    })

    const testConnectionEffect = Effect.fn("LLMGateway.testConnection")((config: CustomProviderConfig) =>
      Effect.promise(() => testConnection(config)),
    )

    const discoverModelsEffect = Effect.fn("LLMGateway.discoverModels")(function* (config: CustomProviderConfig) {
      const result = yield* Effect.promise(() => discoverEndpointModels(config))
      if (result.ok) {
        return result.models
      }
      return yield* Effect.fail(sanitizeGatewayError(result.error, "Model discovery failed"))
    })

    const registerProviderEffect = Effect.fn("LLMGateway.registerCustomProvider")(function* (
      config: CustomProviderConfig,
      modelsToRegister?: readonly (CustomModelConfig | DiscoveredModel)[],
    ) {
      const urlCheck = validateEndpointURL(config.baseURL)
      if (!urlCheck.ok) {
        return yield* Effect.fail(new Error(urlCheck.error))
      }

      const normalizedConfig: CustomProviderConfig = {
        ...config,
        baseURL: urlCheck.url,
      }

      let effectiveModels = modelsToRegister ?? normalizedConfig.models
      let connectionRes: ConnectionTestResult | undefined

      if (!effectiveModels || effectiveModels.length === 0) {
        connectionRes = yield* testConnectionEffect(normalizedConfig)
        if (connectionRes.ok && connectionRes.discoveredModels.length > 0) {
          effectiveModels = connectionRes.discoveredModels
        } else {
          effectiveModels = [
            {
              id: "default",
              name: `${normalizedConfig.name} (Default)`,
              capabilities: inferCapabilities("default"),
            },
          ]
        }
      }

      const providerID = Provider.ID.make(normalizedConfig.id)
      const integrationID = Integration.ID.make(normalizedConfig.id)
      const providerInfo = buildProviderInfo(normalizedConfig)
      const modelInfos = effectiveModels.map((m) => buildModelInfo(providerID, m))

      // Secure Credential Persistence
      if (integrations._tag === "Some") {
        yield* integrations.value
          .transform((editor) => {
            editor.method.update({
              integrationID,
              method: { type: "key", label: `API Key for ${normalizedConfig.name}` },
            })
            if (normalizedConfig.envKey) {
              editor.method.update({
                integrationID,
                method: { type: "env", names: [normalizedConfig.envKey] },
              })
            }
            editor.update(integrationID, (item) => {
              item.name = normalizedConfig.name
            })
          })
          .pipe(Effect.provideService(Scope.Scope, scope))
      }

      if (credentials._tag === "Some" && normalizedConfig.apiKey && normalizedConfig.apiKey.trim()) {
        yield* credentials.value.create({
          integrationID,
          label: `${normalizedConfig.name} API Key`,
          value: { type: "key", key: normalizedConfig.apiKey.trim() },
          activate: true,
        })
      }

      // Add to dynamic registry
      customRegistry.set(normalizedConfig.id, {
        config: normalizedConfig,
        providerInfo,
        modelInfos,
      })

      // Reload services to trigger registered transforms
      yield* providers.reload()
      yield* models.reload()

      return {
        provider: providerInfo,
        models: modelInfos,
        connection: connectionRes,
      }
    })

    const unregisterProviderEffect = Effect.fn("LLMGateway.unregisterCustomProvider")(function* (id: string) {
      if (!customRegistry.has(id)) return false
      customRegistry.delete(id)

      if (integrations._tag === "Some") {
        const integrationID = Integration.ID.make(id)
        yield* integrations.value
          .transform((editor) => {
            editor.remove(integrationID)
          })
          .pipe(Effect.provideService(Scope.Scope, scope))
      }

      yield* providers.reload()
      yield* models.reload()
      return true
    })

    const getModelCapabilities = Effect.fn("LLMGateway.getModelCapabilities")(function* (
      providerID: string,
      modelID: string,
    ) {
      const model = yield* models.get(Provider.ID.make(providerID), Model.ID.make(modelID))
      return model?.capabilities
    })

    const validateAgentCompatibility = Effect.fn("LLMGateway.validateAgentCompatibility")(function* (
      agentRole: "architect" | "developer" | "debugger" | "reviewer" | "tester",
      providerID: string,
      modelID: string,
    ) {
      const model = yield* models.get(Provider.ID.make(providerID), Model.ID.make(modelID))
      const missing: string[] = []
      const warnings: string[] = []

      if (!model) {
        return {
          compatible: false,
          missingCapabilities: ["model_not_found"],
          warnings: [`Model ${providerID}/${modelID} is not registered or not enabled.`],
        }
      }

      const caps = model.capabilities

      // Tool calling requirements for execution agents
      if (["developer", "debugger", "tester"].includes(agentRole)) {
        if (!caps.tools) {
          missing.push("tools")
          warnings.push(
            `Agent '${agentRole}' requires function/tool calling, but model '${modelID}' does not declare tool support.`,
          )
        }
      }

      // Context window warnings
      if (model.limit.context && model.limit.context < 8_192) {
        warnings.push(
          `Model context limit is small (${model.limit.context} tokens); long multi-file sessions may require compaction.`,
        )
      }

      return {
        compatible: missing.length === 0,
        missingCapabilities: missing,
        warnings,
      }
    })

    return Service.of({
      listProviders,
      getProvider,
      testConnection: testConnectionEffect,
      discoverModels: discoverModelsEffect,
      registerCustomProvider: registerProviderEffect,
      unregisterCustomProvider: unregisterProviderEffect,
      getModelCapabilities,
      validateAgentCompatibility,
      sanitizeError: sanitizeGatewayError,
      routeModel: Effect.fn("LLMGateway.routeModel")(function* (criteria, configOverride) {
        const available = yield* models.available()
        const engine = new ModelRoutingEngine()
        return engine.route(available, criteria, configOverride)
      }),
      classifyTask: Effect.fn("LLMGateway.classifyTask")(function* (criteria) {
        const engine = new ModelRoutingEngine()
        return engine.classify(criteria)
      }),
      scoreModels: Effect.fn("LLMGateway.scoreModels")(function* (criteria, configOverride) {
        const available = yield* models.available()
        const engine = new ModelRoutingEngine()
        return engine.score(available, criteria, configOverride).scores
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [CoreProvider.node, CoreModel.node, Bus.node, Location.node, CoreIntegration.node],
})
