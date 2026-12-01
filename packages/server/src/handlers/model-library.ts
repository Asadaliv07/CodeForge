import { modelLibraryService } from "@opencode/core/model-library"
import { ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api.js"

export const ModelLibraryHandler = HttpApiBuilder.group(Api, "server.modelLibrary", (handlers) =>
  handlers
    .handle("modelLibrary.search", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.search(ctx.payload),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.search",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.detail", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.getModelDetail(ctx.payload.source, ctx.payload.modelId),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.detail",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.compatibility", (ctx) =>
      Effect.sync(() =>
        modelLibraryService.evaluateCompatibility(
          ctx.payload.fileSizeBytes,
          ctx.payload.parameterCount,
          ctx.payload.contextLength,
        ),
      ),
    )
    .handle("modelLibrary.startDownload", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.startDownload(ctx.payload),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.startDownload",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.listDownloads", () => Effect.sync(() => modelLibraryService.listDownloads()))
    .handle("modelLibrary.pauseDownload", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.pauseDownload(ctx.params.id),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.pauseDownload",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.resumeDownload", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.resumeDownload(ctx.params.id),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.resumeDownload",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.cancelDownload", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.cancelDownload(ctx.params.id),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.cancelDownload",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.retryDownload", (ctx) =>
      Effect.tryPromise({
        try: () => modelLibraryService.retryDownload(ctx.params.id),
        catch: (err) =>
          new ServiceUnavailableError({
            service: "modelLibrary.retryDownload",
            message: err instanceof Error ? err.message : String(err),
          }),
      }),
    )
    .handle("modelLibrary.storage", () => Effect.sync(() => modelLibraryService.getStorageSettings()))
    .handle("modelLibrary.updateStorage", (ctx) =>
      Effect.sync(() => modelLibraryService.updateStorageDirectory(ctx.payload.path)),
    )
    .handle("modelLibrary.listDownloadedFiles", () =>
      Effect.sync(() =>
        modelLibraryService.listDownloadedFiles().map((f: any) => ({
          filename: f.filename,
          filePath: f.filePath,
          sizeBytes: f.sizeBytes,
          modifiedAt: f.modifiedAt,
          preview: f.preview,
        })),
      ),
    )
    .handle("modelLibrary.deleteFile", (ctx) =>
      Effect.sync(() => ({
        success: modelLibraryService.deleteModelFile(ctx.payload.filename),
      })),
    ),
)
