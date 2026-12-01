import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"

export const ExternalLocalProviderGroup = HttpApiGroup.make("server.externalLocalProvider")
  .add(
    HttpApiEndpoint.get("externalLocalProvider.list", "/api/external-local-provider", {
      success: Schema.Array(ExternalLocalProvider.ProviderRecord),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "externalLocalProvider.list",
        summary: "List External Local Providers",
        description:
          "Retrieve all managed external local AI inference providers (Ollama, LM Studio, Generic) and their discovered models.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("externalLocalProvider.get", "/api/external-local-provider/:id", {
      params: { id: ExternalLocalProvider.ID },
      success: ExternalLocalProvider.ProviderRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "externalLocalProvider.get",
        summary: "Get External Local Provider",
        description: "Retrieve details and models for a specific external local inference provider.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("externalLocalProvider.configure", "/api/external-local-provider/configure", {
      payload: ExternalLocalProvider.ConfigureInput,
      success: ExternalLocalProvider.ProviderRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "externalLocalProvider.configure",
        summary: "Configure External Local Provider",
        description: "Configure endpoint, API key, enabled state, or custom models for an external provider.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("externalLocalProvider.test", "/api/external-local-provider/test", {
      payload: ExternalLocalProvider.TestConnectionInput,
      success: ExternalLocalProvider.TestConnectionResult,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "externalLocalProvider.test",
        summary: "Test Connection to External Local Provider",
        description:
          "Perform non-destructive endpoint validation and connectivity test for a local or remote inference service.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("externalLocalProvider.refresh", "/api/external-local-provider/refresh", {
      payload: Schema.Struct({ id: Schema.String.pipe(Schema.optional) }),
      success: Schema.Array(ExternalLocalProvider.ProviderRecord),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "externalLocalProvider.refresh",
        summary: "Refresh External Local Provider Catalogs",
        description:
          "Trigger an immediate re-discovery of models across one or all enabled external local inference providers.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "external-local-provider",
      description:
        "External local provider management routes for Ollama, LM Studio, and generic OpenAI-compatible local servers.",
    }),
  )
