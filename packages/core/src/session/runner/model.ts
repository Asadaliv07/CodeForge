export * as SessionRunnerModel from "./model.js"

import { makeLocationNode } from "@opencode/util/effect/app-node"
import { LanguageModel } from "@opencode/ai/effect"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Context, Effect, Layer, Schema } from "effect"
import { and, desc, eq } from "drizzle-orm"
import type { SessionRequestKind } from "@opencode/plugin/effect/session"
import { Agent } from "../../agent.js"
import { ModelResolver } from "../../model-resolver.js"
import { PluginHooks } from "../../plugin/hooks.js"
import { Config } from "../../config.js"
import { Database } from "../../database/database.js"
import { SessionMessageTable } from "../sql.js"
import { DEFAULT_ROUTING_CONFIG, ModelRoutingEngine, RoutingConfigService } from "../../routing/index.js"
import { SessionSchema } from "../schema.js"

export class ModelNotSelectedError extends Schema.TaggedError<ModelNotSelectedError>()(
  "SessionRunnerModel.ModelNotSelectedError",
  { sessionID: SessionSchema.ID },
) {
  override get message() {
    return `No model is available for session ${this.sessionID}`
  }
}

export class ModelUnavailableError extends Schema.TaggedError<ModelUnavailableError>()(
  "SessionRunnerModel.ModelUnavailableError",
  { providerID: Provider.ID, modelID: Model.ID },
) {
  override get message() {
    if (this.providerID === "azure-cognitive-services")
      return `Model unavailable: ${this.providerID}/${this.modelID}. This provider has been deprecated; use azure/${this.modelID} instead.`
    if (this.providerID === "google-vertex-anthropic")
      return `Model unavailable: ${this.providerID}/${this.modelID}. This provider has been deprecated; use google-vertex/${this.modelID} instead.`
    return `Model unavailable: ${this.providerID}/${this.modelID}`
  }
}
export type Error = ModelNotSelectedError | ModelUnavailableError | ModelResolver.Error
export type Resolved = ModelResolver.Resolved

export interface Interface {
  /** Availability is sampled lazily for each explicitly selected model resolution. */
  readonly resolve: (
    session: SessionSchema.Info,
    available: () => Effect.Effect<ReadonlyArray<Model.Info>>,
    request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
  ) => Effect.Effect<Resolved, Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionRunnerModel") {}

/** Builds a Resolved whose catalog identity mirrors the route model. Test or embedding seam. */
export const resolved = (
  model: LanguageModel,
  options: {
    readonly capabilities: Model.Capabilities
    readonly variant?: Model.VariantID
    readonly cost: Model.Info["cost"]
    readonly limit: Model.Info["limit"]
    readonly compaction?: Provider.Compaction
    readonly transport?: Provider.Transport
  },
): Resolved => ({
  model,
  ref: Model.Ref.make({
    id: Model.ID.make(model.id),
    providerID: Provider.ID.make(model.provider),
    ...(options.variant === undefined ? {} : { variant: options.variant }),
  }),
  capabilities: options.capabilities,
  cost: options.cost,
  limit: options.limit,
  compaction: options.compaction,
  transport: options.transport,
})

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const resolver = yield* ModelResolver.Service
    const agents = yield* Agent.Service
    const hooks = yield* PluginHooks.Service
    const configOption = yield* Effect.serviceOption(Config.Service)

    const getRoutingConfig = Effect.gen(function* () {
      if (configOption._tag === "None") return DEFAULT_ROUTING_CONFIG
      const entries = yield* configOption.value.entries().pipe(Effect.orElseSucceed(() => []))
      const routingRaw = Config.latest(entries, "routing")
      return RoutingConfigService.resolveRoutingConfig(routingRaw ? ({ routing: routingRaw } as any) : undefined)
    })

    // Location plugins populate and filter the catalog asynchronously during layer startup.
    const select = Effect.fn("SessionRunnerModel.select")(function* (
      session: SessionSchema.Info,
      available: () => Effect.Effect<ReadonlyArray<Model.Info>>,
      request: { readonly kind: SessionRequestKind; readonly agent: Agent.ID },
    ) {
      const routingConfig = yield* getRoutingConfig
      const find = (ref: Model.Ref) =>
        available().pipe(
          Effect.map((models) => models.find((model) => model.providerID === ref.providerID && model.id === ref.id)),
        )

      // 1. Explicit Session Model Override (UI picker or CLI --model)
      // Strictly respected in ALL modes — smart routing NEVER silently overrides manual selections
      if (session.model) {
        const info = yield* find(session.model)
        if (info) return { info, variant: session.model.variant }
        return yield* new ModelUnavailableError({ providerID: session.model.providerID, modelID: session.model.id })
      }

      // 2. Agent-specific explicit model override (according to existing precedence)
      const agentInfo = (yield* agents.select(session.agent)).info
      const agentModel = agentInfo?.model
      if (agentModel) {
        const preferred = yield* find(agentModel)
        if (preferred) return { info: preferred, variant: agentModel.variant }
      }

      // 3. MANUAL MODE (Default: strictly preserves legacy fallback behavior)
      if (routingConfig.mode === "manual") {
        const info = yield* resolver.fallback()
        if (info) return { info, variant: undefined }
        return yield* new ModelNotSelectedError({ sessionID: session.id })
      }

      // 4. SMART / COST / PERFORMANCE MODES
      const allAvailable = yield* available()
      const engine = new ModelRoutingEngine(routingConfig)

      // Extract promptText from recent user message if available, else session.title
      let promptText = session.title ?? ""
      const dbOption = yield* Effect.serviceOption(Database.Service)
      if (dbOption._tag === "Some") {
        const rows = yield* dbOption.value.db
          .select({ data: SessionMessageTable.data })
          .from(SessionMessageTable)
          .where(and(eq(SessionMessageTable.session_id, session.id), eq(SessionMessageTable.type, "user")))
          .orderBy(desc(SessionMessageTable.time_created))
          .limit(1)
          .pipe(Effect.orElseSucceed(() => []))
        if (rows.length > 0 && rows[0].data) {
          const d = rows[0].data as any
          if (typeof d.text === "string" && d.text.trim()) {
            promptText = d.text
          } else if (Array.isArray(d.parts)) {
            const textPart = d.parts.find((p: any) => p.type === "text")
            if (textPart?.text) promptText = textPart.text
          }
        }
      }

      const decision = engine.route(allAvailable, {
        agentId: request.agent,
        promptText,
        forcedModel: undefined,
      })

      const routedInfo = allAvailable.find(
        (m) => m.providerID === decision.selectedProvider && m.id === decision.selectedModel,
      )
      if (routedInfo) {
        return { info: routedInfo, variant: decision.selectedVariant }
      }

      const info = yield* resolver.fallback()
      if (info) return { info, variant: undefined }
      return yield* new ModelNotSelectedError({ sessionID: session.id })
    })

    return Service.of({
      resolve: Effect.fn("SessionRunnerModel.resolve")(function* (session, available, request) {
        const selected = yield* select(session, available, request)
        const ref = Model.Ref.make({
          providerID: selected.info.providerID,
          id: selected.info.id,
          ...(selected.variant === undefined ? {} : { variant: selected.variant }),
        })
        const model = (yield* hooks.trigger("session", "experimental.model.resolve", {
          sessionID: session.id,
          agent: request.agent,
          kind: request.kind,
          model: ref,
        })).model
        if (model.providerID === ref.providerID && model.id === ref.id && model.variant === ref.variant)
          return yield* resolver.resolveModel(selected.info, selected.variant)
        // Same provider only: the model may be hidden from the picker, and its credentials and hooks stay the selection's.
        const resolved = model.providerID === ref.providerID ? yield* resolver.resolve(model) : undefined
        if (resolved) return resolved
        return yield* new ModelUnavailableError({ providerID: model.providerID, modelID: model.id })
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [ModelResolver.node, Agent.node, PluginHooks.node, Database.node],
})
