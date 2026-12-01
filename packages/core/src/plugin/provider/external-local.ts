import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Queue } from "effect"
import { Provider } from "../../provider.js"
import {
  ExternalLocalProviderService,
  projectExternalModelToModelInfo,
} from "../../local-providers/index.js"

/**
 * Projects ExternalLocalProviderService state (Ollama, LM Studio, Generic OpenAI-compatible)
 * into each Location's Provider.Service and Model.Service whenever configured or discovered.
 */
export const ExternalLocalProvidersPlugin = define({
  id: "openforge.provider.external-local",
  effect: Effect.fn(function* (ctx) {
    const serviceOption = yield* Effect.serviceOption(ExternalLocalProviderService)
    if (Option.isNone(serviceOption)) return
    const service = serviceOption.value

    let lastHash = ""

    const sync = (reload: boolean) =>
      Effect.gen(function* () {
        const records = yield* service.list()
        const snapshots = yield* Effect.forEach(records, (record) =>
          Effect.gen(function* () {
            const apiKey = (yield* service.getApiKey(record.id)) ?? ""
            const baseURL = (yield* service.getEffectiveBaseURL(record.id)) ?? record.endpoint
            const customized = service.isCustomized(record.id)
            return { record, apiKey, baseURL, customized }
          }),
        )

        const hash = snapshots
          .map(({ record, apiKey, baseURL, customized }) => {
            const modelsSig = record.models
              .map((m) => `${m.id}|${m.name}|${m.contextLength ?? ""}|${m.capabilities.tools}|${m.capabilities.vision}`)
              .join(",")
            return `${record.id}:${record.enabled}:${customized}:${baseURL}:${apiKey}:${modelsSig}`
          })
          .join(";")

        if (hash === lastHash) return
        lastHash = hash

        let touched = false
        yield* ctx.provider.transform((editor) => {
          for (const { record, apiKey, baseURL, customized } of snapshots) {
            const providerId = Provider.ID.make(record.id)
            // Keep upstream OllamaPlugin / LMStudioPlugin behavior intact unless ExternalLocalProviderService
            // has been explicitly configured, disabled, or discovered live models (always project generic-local when active).
            const shouldProject =
              record.type === "generic"
                ? record.enabled && record.models.length > 0
                : customized || !record.enabled || record.models.length > 0
            if (!shouldProject) continue

            touched = true
            if (record.enabled && record.models.length > 0) {
              const projected = record.models.map((m) => projectExternalModelToModelInfo(m, providerId))
              editor.update(providerId, (p) => {
                p.name = record.name
                p.canonical = providerId
                p.activation = "enabled"
                p.package = "@opencode/ai/providers/openai-compatible"
                p.settings = {
                  baseURL,
                  provider: record.id,
                  apiKey,
                }
              })
              editor.models.set(providerId, projected)
            } else {
              editor.models.set(providerId, [])
            }
          }
        })

        if (reload && touched) {
          yield* ctx.provider.reload()
        }
      })

    yield* sync(false)
    const changes = yield* Queue.unbounded<void>()
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        service.subscribe(() => {
          Queue.offerUnsafe(changes, undefined)
        }),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    )
    yield* Queue.take(changes).pipe(Effect.andThen(sync(true)), Effect.forever, Effect.forkScoped)
  }),
})
