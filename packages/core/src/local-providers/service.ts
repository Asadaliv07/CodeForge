import { Context, Effect, Layer, Option, Scope } from "effect"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import { Provider } from "../provider.js"
import { Model } from "../model.js"
import { KV } from "../kv.js"
import { OllamaAdapter } from "./adapters/ollama.js"
import { LMStudioAdapter } from "./adapters/lmstudio.js"
import { GenericOpenAIAdapter } from "./adapters/generic.js"
import type {
  ExternalProviderAdapter,
  ProviderRecord,
  ExternalModel,
  ConfigureInput,
  TestConnectionInput,
  TestConnectionResult,
} from "./types.js"
import { validateEndpoint, isLoopbackHost } from "./security.js"

export interface Interface {
  readonly list: () => Effect.Effect<readonly ProviderRecord[]>
  readonly get: (id: string) => Effect.Effect<ProviderRecord | undefined>
  readonly configure: (input: ConfigureInput) => Effect.Effect<ProviderRecord>
  readonly testConnection: (input: TestConnectionInput) => Effect.Effect<TestConnectionResult>
  readonly refresh: (id?: string) => Effect.Effect<readonly ProviderRecord[]>
  readonly getApiKey: (providerId: string) => Effect.Effect<string | undefined>
  readonly getEffectiveBaseURL: (providerId: string) => Effect.Effect<string | undefined>
  readonly subscribe: (listener: () => void) => () => void
  readonly isCustomized: (id: string) => boolean
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ExternalLocalProvider") {}

export function projectExternalModelToModelInfo(item: ExternalModel, providerId: Provider.ID): Model.Info {
  const model = Model.Info.default(providerId, Model.ID.make(item.id))
  // Strict capability policy: only enable tools if evidence is confirmed, reported, or inferred (never when unknown or false)
  const supportsTools = item.capabilities.tools === true && item.capabilities.toolCallingLevel !== "unknown"
  const context = item.contextLength ?? 8192
  const output = Math.min(4096, Math.max(1024, Math.floor(context / 2)))
  return {
    ...model,
    name: item.name || item.id,
    family: item.family ? Model.Family.make(item.family) : undefined,
    package: "@opencode/ai/providers/openai-compatible",
    capabilities: {
      tools: supportsTools,
      input: item.capabilities.vision ? ["text", "image"] : ["text"],
      output: ["text"],
      temperature: true,
    },
    cost: [], // 100% free / local inference
    status: "active" as const,
    enabled: true,
    limit: {
      context,
      output,
    },
  } satisfies Model.Info
}

export const layer: Layer.Layer<Service> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const serviceScope = yield* Scope.make()
    const providerServiceOption = yield* Effect.serviceOption(Provider.Service)
    const kvOption = yield* Effect.serviceOption(KV.Service)
    const STORAGE_KEY = "openforge.externalLocalProviders.v1"

    const adapters: Record<string, ExternalProviderAdapter> = {
      ollama: new OllamaAdapter(),
      lmstudio: new LMStudioAdapter(),
      "generic-local": new GenericOpenAIAdapter(),
    }

    const initialRecords = new Map<string, ProviderRecord>([
      [
        "ollama",
        {
          id: ExternalLocalProvider.ID.make("ollama"),
          type: "ollama",
          name: "Ollama",
          endpoint: "http://127.0.0.1:11434",
          defaultEndpoint: "http://127.0.0.1:11434",
          enabled: true,
          hasApiKey: false,
          health: "disconnected",
          models: [],
        },
      ],
      [
        "lmstudio",
        {
          id: ExternalLocalProvider.ID.make("lmstudio"),
          type: "lmstudio",
          name: "LM Studio",
          endpoint: "http://127.0.0.1:1234",
          defaultEndpoint: "http://127.0.0.1:1234",
          enabled: true,
          hasApiKey: false,
          health: "disconnected",
          models: [],
        },
      ],
      [
        "generic-local",
        {
          id: ExternalLocalProvider.ID.make("generic-local"),
          type: "generic",
          name: "Local OpenAI Server",
          endpoint: "http://127.0.0.1:8000/v1",
          defaultEndpoint: "http://127.0.0.1:8000/v1",
          enabled: false,
          hasApiKey: false,
          health: "disconnected",
          models: [],
          customModelIds: [],
        },
      ],
    ])

    const apiKeys = new Map<string, string>()
    const customizedIds = new Set<string>()
    const listeners = new Set<() => void>()

    const subscribe = (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }

    const notifyListeners = () => {
      for (const listener of listeners) {
        try {
          listener()
        } catch {
          // Ignore listener errors
        }
      }
    }

    const savePersisted = () =>
      Effect.gen(function* () {
        if (Option.isNone(kvOption)) return
        const payload: Record<string, unknown> = {}
        for (const [id, rec] of initialRecords.entries()) {
          payload[id] = {
            endpoint: rec.endpoint,
            enabled: rec.enabled,
            customModelIds: rec.customModelIds ?? [],
            modelOverrides: rec.modelOverrides ?? [],
            apiKey: apiKeys.get(id),
            customized: customizedIds.has(id),
          }
        }
        yield* kvOption.value.set(STORAGE_KEY, payload as any).pipe(Effect.orElseSucceed(() => undefined))
      })

    if (Option.isSome(kvOption)) {
      const saved = yield* kvOption.value.get(STORAGE_KEY).pipe(Effect.orElseSucceed(() => undefined))
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        for (const [id, entry] of Object.entries(saved as Record<string, any>)) {
          const existing = initialRecords.get(id)
          if (!existing || !entry || typeof entry !== "object") continue
          if (typeof entry.apiKey === "string" && entry.apiKey.trim().length > 0) {
            apiKeys.set(id, entry.apiKey.trim())
          }
          if (entry.customized === true) {
            customizedIds.add(id)
          }
          initialRecords.set(id, {
            ...existing,
            endpoint: typeof entry.endpoint === "string" && entry.endpoint.trim() ? entry.endpoint.trim() : existing.endpoint,
            enabled: typeof entry.enabled === "boolean" ? entry.enabled : existing.enabled,
            hasApiKey: apiKeys.has(id),
            customModelIds: Array.isArray(entry.customModelIds) ? entry.customModelIds : existing.customModelIds,
            modelOverrides: Array.isArray(entry.modelOverrides) ? entry.modelOverrides : existing.modelOverrides,
          })
        }
      }
    }

    function getBaseURL(record: ProviderRecord): string {
      const endpoint = record.endpoint.replace(/\/+$/, "")
      return endpoint.endsWith("/v1") ? endpoint : `${endpoint}/v1`
    }

    const signatureOf = (rec: ProviderRecord | undefined) =>
      rec
        ? `${rec.enabled}:${rec.endpoint}:${rec.health}:${rec.hasApiKey}:${rec.models.map((m) => `${m.id}|${m.capabilities.tools}|${m.capabilities.vision}|${m.contextLength}`).join(",")}`
        : ""

    const syncProvider = (id: string) =>
      Effect.gen(function* () {
        const record = initialRecords.get(id)
        if (!record || !record.enabled) return
        const previousSig = signatureOf(record)

        const adapter = adapters[id]
        if (!adapter) return

        const validation = validateEndpoint(record.endpoint, { allowNonLoopback: true })
        if (!validation.isValid) {
          const next = {
            ...record,
            health: "error" as const,
            errorMessage: validation.error,
          }
          initialRecords.set(id, next)
          if (signatureOf(next) !== previousSig) notifyListeners()
          return
        }

        const apiKey = apiKeys.get(id)
        const result = yield* Effect.promise(() =>
          adapter.probeAndDiscover(record.endpoint, apiKey, record.customModelIds),
        )

        let finalModels = result.models
        if (record.modelOverrides && record.modelOverrides.length > 0) {
          finalModels = finalModels.map((m) => {
            const override = record.modelOverrides?.find((o) => o.modelId === m.id)
            if (!override) return m
            return {
              ...m,
              capabilities: {
                ...m.capabilities,
                ...(override.tools !== undefined
                  ? { tools: override.tools, toolCallingLevel: override.tools ? "confirmed" : "unknown" }
                  : {}),
                ...(override.vision !== undefined
                  ? { vision: override.vision, visionLevel: override.vision ? "confirmed" : "unknown" }
                  : {}),
                ...(override.reasoning !== undefined
                  ? { reasoning: override.reasoning, reasoningLevel: override.reasoning ? "confirmed" : "unknown" }
                  : {}),
              },
            }
          })
        }

        if (result.error) {
          initialRecords.set(id, {
            ...record,
            health: "disconnected",
            errorMessage: result.error,
            models: [],
          })
        } else {
          initialRecords.set(id, {
            ...record,
            health: finalModels.length > 0 ? "connected" : "degraded",
            errorMessage: finalModels.length === 0 ? "Connected but no models found" : undefined,
            lastConnected: Date.now(),
            models: finalModels,
          })
        }

        const updated = initialRecords.get(id)!
        const changed = signatureOf(updated) !== previousSig || customizedIds.has(id)

        // Project into Provider.Service if available
        if (Option.isSome(providerServiceOption)) {
          const providerId = Provider.ID.make(id)
          const baseURL = getBaseURL(updated)
          const projected = updated.models.map((m) => projectExternalModelToModelInfo(m, providerId))

          yield* Effect.provideService(
            providerServiceOption.value.transform((editor) => {
              if (updated.enabled && updated.models.length > 0) {
                editor.update(providerId, (p) => {
                  p.name = updated.name
                  p.canonical = providerId
                  p.activation = "enabled"
                  p.package = "@opencode/ai/providers/openai-compatible"
                  p.settings = {
                    baseURL,
                    provider: id,
                    apiKey: apiKey ?? "",
                  }
                })
                editor.models.set(providerId, projected)
              } else {
                editor.models.set(providerId, [])
              }
            }),
            Scope.Scope,
            serviceScope,
          )
          yield* providerServiceOption.value.reload()
        }
        if (changed) notifyListeners()
      })

    const probeAll = Effect.gen(function* () {
      for (const [id, record] of initialRecords.entries()) {
        if (!record.enabled) continue
        // Automated background discovery strictly permits loopback endpoints
        try {
          const host = new URL(record.endpoint).hostname
          if (!isLoopbackHost(host)) continue
        } catch {
          continue
        }
        yield* syncProvider(id).pipe(Effect.orElseSucceed(() => undefined))
      }
    })

    // Run initial probe and wall-clock background discovery (every 30s) without coupling to Effect TestClock.
    if (process.env.NODE_ENV !== "test") {
      yield* probeAll.pipe(Effect.forkScoped)
      const timer = setInterval(() => {
        void Effect.runPromise(probeAll).catch(() => undefined)
      }, 30_000)
      timer.unref?.()
      yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(timer)))
    }

    return {
      list: () => Effect.sync(() => Array.from(initialRecords.values())),

      get: (id: string) => Effect.sync(() => initialRecords.get(id)),

      configure: (input: ConfigureInput) =>
        Effect.gen(function* () {
          const existing = initialRecords.get(input.id)
          if (!existing) {
            return yield* Effect.die(new Error(`Provider ${input.id} not found`))
          }

          if (input.apiKey !== undefined) {
            if (input.apiKey.trim().length > 0) {
              apiKeys.set(input.id, input.apiKey.trim())
            } else {
              apiKeys.delete(input.id)
            }
          }

          const updated: ProviderRecord = {
            ...existing,
            endpoint: input.endpoint ? input.endpoint.trim() : existing.endpoint,
            enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
            hasApiKey: apiKeys.has(input.id),
            customModelIds: input.customModelIds ? [...input.customModelIds] : existing.customModelIds,
            modelOverrides: input.modelOverrides ? [...input.modelOverrides] : existing.modelOverrides,
          }

          initialRecords.set(input.id, updated)
          customizedIds.add(input.id)
          yield* savePersisted()

          if (updated.enabled) {
            yield* syncProvider(input.id).pipe(Effect.orDie)
          } else {
            initialRecords.set(input.id, {
              ...updated,
              health: "disconnected",
              models: [],
            })
            if (Option.isSome(providerServiceOption)) {
              const providerId = Provider.ID.make(input.id)
              yield* Effect.provideService(
                providerServiceOption.value.transform((editor) => {
                  editor.models.set(providerId, [])
                }),
                Scope.Scope,
                serviceScope,
              )
              yield* providerServiceOption.value.reload()
            }
            notifyListeners()
          }

          return initialRecords.get(input.id)!
        }),

      testConnection: (input: TestConnectionInput) =>
        Effect.gen(function* () {
          const adapter =
            input.type === "ollama"
              ? adapters.ollama
              : input.type === "lmstudio"
                ? adapters.lmstudio
                : adapters["generic-local"]

          const result = yield* Effect.promise(() => adapter.testConnection(input.endpoint, input.apiKey))
          return result
        }),

      refresh: (id?: string) =>
        Effect.gen(function* () {
          if (id) {
            yield* syncProvider(id).pipe(Effect.orDie)
          } else {
            yield* probeAll.pipe(Effect.orDie)
          }
          return Array.from(initialRecords.values())
        }),

      getApiKey: (providerId: string) => Effect.sync(() => apiKeys.get(providerId)),

      getEffectiveBaseURL: (providerId: string) =>
        Effect.sync(() => {
          const rec = initialRecords.get(providerId)
          return rec ? getBaseURL(rec) : undefined
        }),

      subscribe,

      isCustomized: (id: string) => customizedIds.has(id),
    }
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [] })
