import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Queue } from "effect"
import { Provider } from "../../provider.js"
import { LocalModelRegistry, LocalInferenceSupervisor } from "../../local-models/index.js"
import { projectToModelInfo, PROVIDER_ID } from "../../local-models/registry.js"
import { RUNTIME_CONFIG } from "../../local-models/runtime/config.js"

export const OpenForgeLocalPlugin = define({
  id: "openforge.provider.local",
  effect: Effect.fn(function* (ctx) {
    const registryOption = yield* Effect.serviceOption(LocalModelRegistry.Service)
    if (Option.isNone(registryOption)) return
    const registry = registryOption.value
    const supervisorOption = yield* Effect.serviceOption(LocalInferenceSupervisor)

    let lastHash = ""

    const sync = (reload: boolean) =>
      Effect.gen(function* () {
        const records = yield* registry.list().pipe(Effect.orElseSucceed(() => []))
        const ready = records.filter((r) => r.status === "ready")
        const projected = ready.map(projectToModelInfo)

        let baseURL = ""
        let apiKey = ""

        if (Option.isSome(supervisorOption)) {
          const endpoint = yield* supervisorOption.value.getActiveEndpoint()
          if (endpoint) {
            baseURL = `http://${RUNTIME_CONFIG.LOOPBACK_HOST}:${endpoint.port}/v1`
            apiKey = endpoint.apiKey
          }
        }

        const signature = projected
          .map(
            (m) =>
              `${m.id}|${m.name}|${m.limit.context}|${m.limit.output}|${m.capabilities.tools}|${m.capabilities.input.join(",")}`,
          )
          .join(";")
        const hash = `${records.length}:${ready.length}:${baseURL}:${apiKey}:${signature}`
        if (hash === lastHash) return
        lastHash = hash

        yield* ctx.provider.transform((editor) => {
          if (projected.length > 0) {
            editor.update(PROVIDER_ID, (p) => {
              p.name = "Local Models (GGUF)"
              p.canonical = Provider.ID.make("llama")
              p.activation = "enabled"
              p.package = "@opencode/ai/providers/openai-compatible"
              p.settings = {
                baseURL,
                provider: "openforge-local",
                apiKey,
              }
            })
            editor.models.set(PROVIDER_ID, projected)
          } else {
            editor.models.set(PROVIDER_ID, [])
          }
        })
        if (reload) {
          yield* ctx.provider.reload()
        }
      })

    yield* sync(false)
    const changes = yield* Queue.unbounded<void>()
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const unsubRegistry = registry.subscribe(() => {
          Queue.offerUnsafe(changes, undefined)
        })
        const unsubSupervisor =
          Option.isSome(supervisorOption) && supervisorOption.value.subscribe
            ? supervisorOption.value.subscribe(() => {
                Queue.offerUnsafe(changes, undefined)
              })
            : undefined
        return () => {
          unsubRegistry()
          unsubSupervisor?.()
        }
      }),
      (cleanup) => Effect.sync(cleanup),
    )
    yield* Queue.take(changes).pipe(Effect.andThen(sync(true)), Effect.forever, Effect.forkScoped)
  }),
})
