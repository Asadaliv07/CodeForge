import { Context, Effect, Layer, Option } from "effect"
import { eq, ne, and } from "drizzle-orm"
import { existsSync, statSync, realpathSync, openSync, readSync, closeSync } from "node:fs"
import { createHash } from "node:crypto"
import path from "node:path"
import { Database } from "../database/database.js"
import { Provider } from "../provider.js"
import { Model } from "@opencode/schema/model"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { RUNTIME_CONFIG } from "./runtime/config.js"
import { AbsolutePath } from "../schema.js"
import { LocalModelSchema } from "./schema.js"
import { LocalModelTable } from "./sql.js"

export const PROVIDER_ID = Provider.ID.make("openforge-local")

export function resolveEffectiveContextLength(
  record: Pick<LocalModelSchema.Record, "contextLength" | "runtimeSettings">,
): number {
  return (
    record.runtimeSettings.customContextLimit ??
    Math.min(record.contextLength || RUNTIME_CONFIG.DEFAULT_CONTEXT_LENGTH, 32768)
  )
}

export function projectToModelInfo(record: LocalModelSchema.Record): Model.Info {
  const model = Model.Info.default(PROVIDER_ID, Model.ID.make(record.id))
  const context = resolveEffectiveContextLength(record)
  return {
    ...model,
    name: `${record.name} (${record.quantization})`,
    family: Model.Family.make(record.architecture),
    package: "@opencode/ai/providers/openai-compatible",
    capabilities: {
      tools: record.capabilities.tools,
      input: record.capabilities.vision ? ["text", "image"] : ["text"],
      output: ["text"],
      temperature: true,
    },
    time: { released: record.timeCreated },
    cost: [], // 100% free / local inference
    status: "active" as const,
    enabled: true,
    limit: {
      context,
      output: 4096,
    },
  } satisfies Model.Info
}

function normalizeAndValidatePath(
  rawPath: string,
): Effect.Effect<{ canonicalPath: string; sizeBytes: number }, LocalModelSchema.InvalidPathError> {
  return Effect.gen(function* () {
    if (!rawPath || typeof rawPath !== "string" || rawPath.trim().length === 0) {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: rawPath,
          reason: "Model file path cannot be empty",
        }),
      )
    }

    const resolved = path.resolve(rawPath.trim())
    if (!existsSync(resolved)) {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: resolved,
          reason: `Model file does not exist on disk: ${resolved}`,
        }),
      )
    }

    let canonical: string
    try {
      canonical = realpathSync(resolved)
    } catch (e) {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: resolved,
          reason: `Failed to resolve canonical path: ${e instanceof Error ? e.message : String(e)}`,
        }),
      )
    }

    let stats
    try {
      stats = statSync(canonical)
    } catch (e) {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: canonical,
          reason: `Failed to inspect file stats: ${e instanceof Error ? e.message : String(e)}`,
        }),
      )
    }

    if (!stats.isFile()) {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: canonical,
          reason: `Path is a directory, not a regular file: ${canonical}`,
        }),
      )
    }

    if (path.extname(canonical).toLowerCase() !== ".gguf") {
      return yield* Effect.fail(
        new LocalModelSchema.InvalidPathError({
          filePath: canonical,
          reason: `Invalid file extension. Expected .gguf, received: ${path.extname(canonical)}`,
        }),
      )
    }

    return { canonicalPath: canonical, sizeBytes: stats.size }
  })
}

function generateModelId(canonicalPath: string): LocalModelSchema.ID {
  const hash = createHash("sha256").update(canonicalPath).digest("hex").slice(0, 8)
  return LocalModelSchema.ID.make(`openforge-local/m-${hash}`)
}

function rowToRecord(row: typeof LocalModelTable.$inferSelect): LocalModelSchema.Record {
  return {
    id: row.id,
    name: row.name,
    filePath: row.file_path,
    fileSizeBytes: row.file_size_bytes,
    fileHash: row.file_hash ?? undefined,
    format: row.format,
    architecture: row.architecture,
    parameterCount: row.parameter_count,
    quantization: row.quantization,
    contextLength: row.context_length,
    capabilities: row.capabilities_json,
    runtimeSettings: row.runtime_settings_json,
    status: row.status,
    errorMessage: row.error_message ?? undefined,
    timeCreated: row.time_created,
    timeUpdated: row.time_updated,
    timeLastUsed: row.time_last_used ?? undefined,
  }
}

export interface Interface {
  readonly register: (
    input: LocalModelSchema.RegisterInput,
  ) => Effect.Effect<
    LocalModelSchema.Record,
    LocalModelSchema.RegisterError | LocalModelSchema.DuplicatePathError | LocalModelSchema.InvalidPathError
  >
  readonly get: (id: LocalModelSchema.ID) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError>
  readonly getByPath: (
    filePath: string,
  ) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError | LocalModelSchema.InvalidPathError>
  readonly list: () => Effect.Effect<readonly LocalModelSchema.Record[]>
  readonly update: (
    id: LocalModelSchema.ID,
    input: LocalModelSchema.UpdateInput,
  ) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError>
  readonly remove: (id: LocalModelSchema.ID) => Effect.Effect<void, LocalModelSchema.NotFoundError>
  readonly checkFileAvailability: (
    id: LocalModelSchema.ID,
  ) => Effect.Effect<LocalModelSchema.Status, LocalModelSchema.NotFoundError>
  readonly checkAllAvailability: () => Effect.Effect<ReadonlyMap<LocalModelSchema.ID, LocalModelSchema.Status>>
  readonly relinkPath: (
    id: LocalModelSchema.ID,
    newFilePath: string,
  ) => Effect.Effect<
    LocalModelSchema.Record,
    LocalModelSchema.NotFoundError | LocalModelSchema.DuplicatePathError | LocalModelSchema.InvalidPathError
  >
  readonly syncWithCatalog: () => Effect.Effect<void>
  readonly subscribe: (listener: () => void) => () => void
}

export class Service extends Context.Service<Service, Interface>()("@opencode/LocalModelRegistry") {}

export const layer: Layer.Layer<Service, never, Database.Service> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const database = yield* Database.Service
    const context = yield* Effect.context<never>()
    const providerService = Context.getOption(context, Provider.Service)
    const localState = { models: [] as readonly Model.Info[] }
    const listeners = new Set<() => void>()

    const subscribe: Interface["subscribe"] = (listener) => {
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

    if (Option.isSome(providerService)) {
      const providers = providerService.value
      yield* providers.transform((editor) => {
        if (localState.models.length > 0) {
          editor.update(PROVIDER_ID, (p) => {
            p.name = "Local Models (GGUF)"
            p.activation = "enabled"
            p.package = "@opencode/ai/providers/openai-compatible"
          })
          editor.models.set(PROVIDER_ID, localState.models)
        } else {
          editor.models.set(PROVIDER_ID, [])
        }
      })
    }

    const syncWithCatalog = () =>
      Effect.gen(function* () {
        const rows = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.status, "ready"))
          .all()
          .pipe(Effect.orDie)

        const projected = rows.map((r) => projectToModelInfo(rowToRecord(r)))
        localState.models = projected

        if (Option.isSome(providerService)) {
          yield* providerService.value.reload()
        }
        notifyListeners()
      })

    const register: Interface["register"] = (input) =>
      Effect.gen(function* () {
        const { canonicalPath, sizeBytes } = yield* normalizeAndValidatePath(input.filePath)
        const canonicalAbsolutePath = AbsolutePath.make(canonicalPath)

        // Verify file fingerprint integrity if fileHash was provided during preview
        if (input.fileHash) {
          try {
            const fd = openSync(canonicalPath, "r")
            try {
              const sampleBuf = new Uint8Array(Math.min(4096, sizeBytes))
              readSync(fd, sampleBuf, 0, sampleBuf.byteLength, 0)
              const currentHash = createHash("sha256").update(sampleBuf).digest("hex")
              if (currentHash !== input.fileHash) {
                return yield* Effect.fail(
                  new LocalModelSchema.InvalidPathError({
                    filePath: canonicalPath,
                    reason: `File fingerprint on disk does not match preview header hash. The file may have been modified or replaced.`,
                  }),
                )
              }
            } finally {
              closeSync(fd)
            }
          } catch (e) {
            if (e instanceof LocalModelSchema.InvalidPathError) {
              return yield* Effect.fail(e)
            }
          }
        }

        // Check for duplicate canonical path in registry
        const existing = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.file_path, canonicalAbsolutePath))
          .get()
          .pipe(Effect.orDie)

        if (existing) {
          return yield* Effect.fail(
            new LocalModelSchema.DuplicatePathError({
              filePath: canonicalPath,
              existingModelId: existing.id,
            }),
          )
        }

        const id = generateModelId(canonicalPath)

        const capabilities: LocalModelSchema.Capabilities = {
          tools: input.capabilities?.tools ?? true,
          vision: input.capabilities?.vision ?? false,
          reasoning: input.capabilities?.reasoning ?? false,
        }

        const runtimeSettings: LocalModelSchema.RuntimeSettings = {
          gpuLayers: input.runtimeSettings?.gpuLayers ?? "auto",
          customContextLimit: input.runtimeSettings?.customContextLimit,
          temperature: input.runtimeSettings?.temperature,
          threads: input.runtimeSettings?.threads,
        }

        const inserted = yield* database.db
          .insert(LocalModelTable)
          .values({
            id,
            name: input.name,
            file_path: canonicalAbsolutePath,
            file_size_bytes: input.fileSizeBytes > 0 ? input.fileSizeBytes : sizeBytes,
            file_hash: input.fileHash ?? null,
            format: "gguf",
            architecture: input.architecture,
            parameter_count: input.parameterCount,
            quantization: input.quantization,
            context_length: input.contextLength,
            capabilities_json: capabilities,
            runtime_settings_json: runtimeSettings,
            status: "ready",
            error_message: null,
            time_created: Date.now(),
            time_updated: Date.now(),
            time_last_used: null,
          })
          .returning()
          .get()
          .pipe(Effect.orDie)

        if (!inserted) {
          return yield* Effect.fail(
            new LocalModelSchema.RegisterError({
              message: "Failed to insert local model record into database",
              filePath: canonicalPath,
            }),
          )
        }

        yield* syncWithCatalog()
        return rowToRecord(inserted)
      })

    const get: Interface["get"] = (id) =>
      Effect.gen(function* () {
        const row = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.id, id))
          .get()
          .pipe(Effect.orDie)

        if (!row) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }
        return rowToRecord(row)
      })

    const getByPath: Interface["getByPath"] = (rawPath) =>
      Effect.gen(function* () {
        const { canonicalPath } = yield* normalizeAndValidatePath(rawPath)
        const canonicalAbsolutePath = AbsolutePath.make(canonicalPath)
        const row = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.file_path, canonicalAbsolutePath))
          .get()
          .pipe(Effect.orDie)

        if (!row) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id: canonicalPath }))
        }
        return rowToRecord(row)
      })

    const list: Interface["list"] = () =>
      Effect.gen(function* () {
        const rows = yield* database.db.select().from(LocalModelTable).all().pipe(Effect.orDie)
        return rows.map(rowToRecord)
      })

    const update: Interface["update"] = (id, input) =>
      Effect.gen(function* () {
        const existing = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.id, id))
          .get()
          .pipe(Effect.orDie)

        if (!existing) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        const updatedSettings: LocalModelSchema.RuntimeSettings = input.runtimeSettings
          ? {
              ...existing.runtime_settings_json,
              ...input.runtimeSettings,
            }
          : existing.runtime_settings_json

        const updatedCapabilities: LocalModelSchema.Capabilities = input.capabilities
          ? {
              ...existing.capabilities_json,
              ...input.capabilities,
            }
          : existing.capabilities_json

        const updated = yield* database.db
          .update(LocalModelTable)
          .set({
            name: input.name ?? existing.name,
            capabilities_json: updatedCapabilities,
            runtime_settings_json: updatedSettings,
            time_updated: Date.now(),
          })
          .where(eq(LocalModelTable.id, id))
          .returning()
          .get()
          .pipe(Effect.orDie)

        if (!updated) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        yield* syncWithCatalog()
        return rowToRecord(updated)
      })

    const remove: Interface["remove"] = (id) =>
      Effect.gen(function* () {
        const existing = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.id, id))
          .get()
          .pipe(Effect.orDie)

        if (!existing) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        // Delete database record only; physical file on disk is explicitly NEVER deleted
        yield* database.db.delete(LocalModelTable).where(eq(LocalModelTable.id, id)).run().pipe(Effect.orDie)

        yield* syncWithCatalog()
      })

    const checkFileAvailability: Interface["checkFileAvailability"] = (id) =>
      Effect.gen(function* () {
        const existing = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.id, id))
          .get()
          .pipe(Effect.orDie)

        if (!existing) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        const fileExists = existsSync(existing.file_path) && statSync(existing.file_path).isFile()
        const newStatus: LocalModelSchema.Status = fileExists ? "ready" : "missing"
        const newError = fileExists ? null : "Model file not found on disk"

        if (existing.status !== newStatus || existing.error_message !== newError) {
          yield* database.db
            .update(LocalModelTable)
            .set({
              status: newStatus,
              error_message: newError,
              time_updated: Date.now(),
            })
            .where(eq(LocalModelTable.id, id))
            .run()
            .pipe(Effect.orDie)

          yield* syncWithCatalog()
        }

        return newStatus
      })

    const checkAllAvailability: Interface["checkAllAvailability"] = () =>
      Effect.gen(function* () {
        const all = yield* database.db.select().from(LocalModelTable).all().pipe(Effect.orDie)
        const statusMap = new Map<LocalModelSchema.ID, LocalModelSchema.Status>()
        let changed = false

        for (const row of all) {
          const fileExists = existsSync(row.file_path) && statSync(row.file_path).isFile()
          const newStatus: LocalModelSchema.Status = fileExists ? "ready" : "missing"
          const newError = fileExists ? null : "Model file not found on disk"
          statusMap.set(row.id, newStatus)

          if (row.status !== newStatus || row.error_message !== newError) {
            changed = true
            yield* database.db
              .update(LocalModelTable)
              .set({
                status: newStatus,
                error_message: newError,
                time_updated: Date.now(),
              })
              .where(eq(LocalModelTable.id, row.id))
              .run()
              .pipe(Effect.orDie)
          }
        }

        if (changed) {
          yield* syncWithCatalog()
        }

        return statusMap
      })

    const relinkPath: Interface["relinkPath"] = (id, newFilePath) =>
      Effect.gen(function* () {
        const existing = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(eq(LocalModelTable.id, id))
          .get()
          .pipe(Effect.orDie)

        if (!existing) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        const { canonicalPath, sizeBytes } = yield* normalizeAndValidatePath(newFilePath)
        const canonicalAbsolutePath = AbsolutePath.make(canonicalPath)

        // Ensure new path is not already in use by another model
        const conflict = yield* database.db
          .select()
          .from(LocalModelTable)
          .where(and(eq(LocalModelTable.file_path, canonicalAbsolutePath), ne(LocalModelTable.id, id)))
          .get()
          .pipe(Effect.orDie)

        if (conflict) {
          return yield* Effect.fail(
            new LocalModelSchema.DuplicatePathError({
              filePath: canonicalPath,
              existingModelId: conflict.id,
            }),
          )
        }

        const updated = yield* database.db
          .update(LocalModelTable)
          .set({
            file_path: canonicalAbsolutePath,
            file_size_bytes: sizeBytes,
            status: "ready",
            error_message: null,
            time_updated: Date.now(),
          })
          .where(eq(LocalModelTable.id, id))
          .returning()
          .get()
          .pipe(Effect.orDie)

        if (!updated) {
          return yield* Effect.fail(new LocalModelSchema.NotFoundError({ id }))
        }

        yield* syncWithCatalog()
        return rowToRecord(updated)
      })

    // Initial catalog sync on layer initialization
    yield* syncWithCatalog()

    return {
      register,
      get,
      getByPath,
      list,
      update,
      remove,
      checkFileAvailability,
      checkAllAvailability,
      relinkPath,
      syncWithCatalog,
      subscribe,
    }
  }),
)

export const node = makeGlobalNode({ service: Service, layer, deps: [Database.node] })
