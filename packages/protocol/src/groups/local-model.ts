import { LocalModel } from "@opencode/schema/local-model"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"

export const LocalModelGroup = HttpApiGroup.make("server.localModel")
  .add(
    HttpApiEndpoint.post("localModel.preview", "/api/local-model/preview", {
      payload: Schema.Struct({ filePath: Schema.String }),
      success: LocalModel.ImportPreviewSchema,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.preview",
        summary: "Preview GGUF Model",
        description: "Inspect a local GGUF model binary header and return normalized metadata and recommendations.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localModel.register", "/api/local-model/register", {
      payload: LocalModel.RegisterInput,
      success: LocalModel.Record,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.register",
        summary: "Register Local Model",
        description: "Register a validated local GGUF model into the local model registry.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("localModel.list", "/api/local-model", {
      success: Schema.Array(LocalModel.Record),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.list",
        summary: "List Local Models",
        description: "Retrieve all registered local models.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.delete("localModel.remove", "/api/local-model/:id", {
      params: { id: LocalModel.ID },
      success: HttpApiSchema.NoContent,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.remove",
        summary: "Remove Local Model",
        description: "Remove a local model from the registry without deleting its physical file on disk.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.patch("localModel.update", "/api/local-model/:id", {
      params: { id: LocalModel.ID },
      payload: LocalModel.UpdateInput,
      success: LocalModel.Record,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.update",
        summary: "Update Local Model",
        description: "Update settings and capabilities of a registered local model.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("localModel.checkAvailability", "/api/local-model/:id/availability", {
      params: { id: LocalModel.ID },
      success: LocalModel.Status,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.checkAvailability",
        summary: "Check Local Model Availability",
        description: "Check if the underlying model file is still present on disk.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localModel.relink", "/api/local-model/:id/relink", {
      params: { id: LocalModel.ID },
      payload: Schema.Struct({ newFilePath: Schema.String }),
      success: LocalModel.Record,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.relink",
        summary: "Relink Local Model Path",
        description: "Relink a registered local model to a new valid file path on disk.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("localModel.runtimeStatus", "/api/local-model/runtime/status", {
      success: LocalModel.RuntimeStatusReport,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.runtimeStatus",
        summary: "Get Local Runtime Status",
        description: "Retrieve status of the supervised local inference engine, hardware, and active model.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localModel.load", "/api/local-model/runtime/load", {
      payload: Schema.Struct({ id: LocalModel.ID }),
      success: LocalModel.RuntimeStatusReport,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.load",
        summary: "Load Local Model into Runtime",
        description: "Spawn supervised inference engine and load specified registered GGUF model.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localModel.unload", "/api/local-model/runtime/unload", {
      success: HttpApiSchema.NoContent,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.unload",
        summary: "Unload Local Model",
        description: "Gracefully unload active model and shut down supervised inference subprocess.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("localModel.infer", "/api/local-model/runtime/infer", {
      payload: LocalModel.InferenceRequestInput,
      success: LocalModel.InferenceResponseOutput,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "localModel.infer",
        summary: "Run Local Inference",
        description: "Execute text generation against the loaded local model.",
      }),
    ),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "local-model",
      description: "Local model management routes for OpenForge Local LLM subsystem.",
    }),
  )
