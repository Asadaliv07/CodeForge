import { ExternalLocalProviderService } from "@opencode/core/local-providers"
import { ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api.js"

export const ExternalLocalProviderHandler = HttpApiBuilder.group(Api, "server.externalLocalProvider", (handlers) =>
  handlers
    .handle("externalLocalProvider.list", () =>
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService
        return yield* service.list()
      }),
    )
    .handle("externalLocalProvider.get", (ctx) =>
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService
        const record = yield* service.get(ctx.params.id)
        if (!record) {
          return yield* Effect.fail(
            new ServiceUnavailableError({
              service: "external-local-provider.get",
              message: `External local provider ${ctx.params.id} not found`,
            }),
          )
        }
        return record
      }),
    )
    .handle("externalLocalProvider.configure", (ctx) =>
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService
        return yield* service.configure(ctx.payload)
      }),
    )
    .handle("externalLocalProvider.test", (ctx) =>
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService
        return yield* service.testConnection(ctx.payload)
      }),
    )
    .handle("externalLocalProvider.refresh", (ctx) =>
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService
        return yield* service.refresh(ctx.payload.id)
      }),
    ),
)
