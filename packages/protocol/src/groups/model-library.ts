import { ModelLibrary } from "@opencode/schema/model-library"
import { LocalModel } from "@opencode/schema/local-model"
import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"

export const ModelLibraryGroup = HttpApiGroup.make("server.modelLibrary")
  .add(
    HttpApiEndpoint.post("modelLibrary.search", "/api/model-library/search", {
      payload: ModelLibrary.DiscoverySearchQuery,
      success: ModelLibrary.DiscoverySearchResult,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.search",
        summary: "Search Discovered Models",
        description: "Search and filter models across supported model registries (Hugging Face, Ollama Library).",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.detail", "/api/model-library/detail", {
      payload: Schema.Struct({
        source: ModelLibrary.ModelSource,
        modelId: Schema.String,
      }),
      success: Schema.NullOr(ModelLibrary.DiscoveredModelDetail),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.detail",
        summary: "Get Discovered Model Detail",
        description: "Retrieve comprehensive specifications, variants, files, and licensing for a discovered model.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.compatibility", "/api/model-library/compatibility", {
      payload: Schema.Struct({
        fileSizeBytes: Schema.Finite,
        parameterCount: Schema.String.pipe(Schema.optional),
        contextLength: Schema.Finite.pipe(Schema.optional),
      }),
      success: ModelLibrary.HardwareCompatibilityReport,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.compatibility",
        summary: "Evaluate Hardware Compatibility",
        description: "Estimate memory requirements and determine system compatibility for a model configuration.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.startDownload", "/api/model-library/downloads", {
      payload: ModelLibrary.StartDownloadInput,
      success: ModelLibrary.DownloadJobRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.startDownload",
        summary: "Start Model Download",
        description: "Initiate streaming background download for a model file with resume and integrity checks.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("modelLibrary.listDownloads", "/api/model-library/downloads", {
      success: Schema.Array(ModelLibrary.DownloadJobRecord),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.listDownloads",
        summary: "List Model Downloads",
        description: "Retrieve all active, completed, and paused model download tasks.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.pauseDownload", "/api/model-library/downloads/:id/pause", {
      params: { id: Schema.String },
      success: ModelLibrary.DownloadJobRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.pauseDownload",
        summary: "Pause Download",
        description: "Pause an active model download, preserving partial file bytes on disk.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.resumeDownload", "/api/model-library/downloads/:id/resume", {
      params: { id: Schema.String },
      success: ModelLibrary.DownloadJobRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.resumeDownload",
        summary: "Resume Download",
        description: "Resume a paused or interrupted model download via HTTP Range headers.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.cancelDownload", "/api/model-library/downloads/:id/cancel", {
      params: { id: Schema.String },
      success: HttpApiSchema.NoContent,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.cancelDownload",
        summary: "Cancel Download",
        description: "Cancel a model download and safely delete incomplete temporary files.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.retryDownload", "/api/model-library/downloads/:id/retry", {
      params: { id: Schema.String },
      success: ModelLibrary.DownloadJobRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.retryDownload",
        summary: "Retry Download",
        description: "Retry a failed model download.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("modelLibrary.storage", "/api/model-library/storage", {
      success: ModelLibrary.StorageSettingsRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.storage",
        summary: "Get Storage Settings & Metrics",
        description: "Retrieve configured model storage directory, total disk capacity, free space, and used space.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.updateStorage", "/api/model-library/storage", {
      payload: Schema.Struct({ path: Schema.String }),
      success: ModelLibrary.StorageSettingsRecord,
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.updateStorage",
        summary: "Update Storage Directory",
        description: "Update the storage directory where downloaded models are stored.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.get("modelLibrary.listDownloadedFiles", "/api/model-library/downloaded-files", {
      success: Schema.Array(
        Schema.Struct({
          filename: Schema.String,
          filePath: Schema.String,
          sizeBytes: Schema.Finite,
          modifiedAt: Schema.Finite,
          preview: LocalModel.ImportPreviewSchema.pipe(Schema.optional),
        }),
      ),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.listDownloadedFiles",
        summary: "List Downloaded Model Files",
        description: "List all GGUF model files present in the download storage directory.",
      }),
    ),
  )
  .add(
    HttpApiEndpoint.post("modelLibrary.deleteFile", "/api/model-library/delete-file", {
      payload: Schema.Struct({ filename: Schema.String }),
      success: Schema.Struct({ success: Schema.Boolean }),
      error: ServiceUnavailableError,
    }).annotateMerge(
      OpenApi.annotations({
        identifier: "modelLibrary.deleteFile",
        summary: "Delete Model File",
        description: "Explicitly delete a physical model file from the storage directory.",
      }),
    ),
  )
