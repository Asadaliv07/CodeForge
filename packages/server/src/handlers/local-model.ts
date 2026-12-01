import { Gguf, LocalModelRegistry, Runtime } from "@opencode/core/local-models"
import { ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api.js"

export const LocalModelHandler = HttpApiBuilder.group(Api, "server.localModel", (handlers) =>
  handlers
    .handle("localModel.preview", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const models = yield* registry.list()
        const existingModelChecker = (canonicalPath: string) => {
          const match = models.find((m) => m.filePath === canonicalPath)
          return {
            isDuplicate: !!match,
            existingModelId: match?.id,
          }
        }
        return yield* Effect.try({
          try: () => Gguf.createImportPreview(ctx.payload.filePath, { existingModelChecker }),
          catch: (err) =>
            new ServiceUnavailableError({
              service: "local-model-preview",
              message: err instanceof Error ? err.message : String(err),
            }),
        })
      }),
    )
    .handle("localModel.register", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        return yield* registry.register(ctx.payload).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-register",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.list", () =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        return yield* registry.list()
      }),
    )
    .handle("localModel.remove", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        yield* registry.remove(ctx.params.id).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-remove",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.update", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        return yield* registry.update(ctx.params.id, ctx.payload).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-update",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.checkAvailability", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        return yield* registry.checkFileAvailability(ctx.params.id).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-check-availability",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.relink", (ctx) =>
      Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        return yield* registry.relinkPath(ctx.params.id, ctx.payload.newFilePath).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-relink",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.runtimeStatus", () =>
      Effect.gen(function* () {
        const supervisor = yield* Runtime.LocalInferenceSupervisor
        return yield* supervisor.getStatusReport()
      }),
    )
    .handle("localModel.load", (ctx) =>
      Effect.gen(function* () {
        const supervisor = yield* Runtime.LocalInferenceSupervisor
        return yield* supervisor.loadModel(ctx.payload.id).pipe(
          Effect.catch((err) =>
            Effect.fail(
              new ServiceUnavailableError({
                service: "local-model-runtime-load",
                message: err instanceof Error ? err.message : String(err),
              }),
            ),
          ),
        )
      }),
    )
    .handle("localModel.unload", () =>
      Effect.gen(function* () {
        const supervisor = yield* Runtime.LocalInferenceSupervisor
        yield* supervisor.unloadModel()
      }),
    )
    .handle("localModel.infer", (ctx) =>
      Effect.gen(function* () {
        const supervisor = yield* Runtime.LocalInferenceSupervisor
        return yield* supervisor
          .generate({
            prompt: ctx.payload.prompt,
            system: ctx.payload.system,
            temperature: ctx.payload.temperature,
            topP: ctx.payload.topP,
            topK: ctx.payload.topK,
            maxTokens: ctx.payload.maxTokens,
            stopSequences: ctx.payload.stopSequences,
          })
          .pipe(
            Effect.catch((err) =>
              Effect.fail(
                new ServiceUnavailableError({
                  service: "local-model-runtime-infer",
                  message: err instanceof Error ? err.message : String(err),
                }),
              ),
            ),
          )
      }),
    ),
)
