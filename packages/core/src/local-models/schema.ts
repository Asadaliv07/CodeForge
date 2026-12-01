export * as LocalModelSchema from "./schema.js"

import { Schema } from "effect"
import { optional } from "@opencode/schema/schema"
import { AbsolutePath } from "../schema.js"

export const ID = Schema.String.pipe(Schema.brand("LocalModel.ID"), Schema.annotate({ identifier: "LocalModel.ID" }))
export type ID = typeof ID.Type

export const Status = Schema.Literals(["ready", "missing", "error"])
export type Status = typeof Status.Type

export const Capabilities = Schema.Struct({
  tools: Schema.Boolean,
  vision: Schema.Boolean,
  reasoning: Schema.Boolean,
})
export type Capabilities = typeof Capabilities.Type

export const RuntimeSettings = Schema.Struct({
  gpuLayers: Schema.Union([Schema.Int, Schema.Literal("auto")]).pipe(optional),
  customContextLimit: Schema.Int.pipe(optional),
  temperature: Schema.Number.pipe(optional),
  threads: Schema.Int.pipe(optional),
})
export type RuntimeSettings = typeof RuntimeSettings.Type

export const Record = Schema.Struct({
  id: ID,
  name: Schema.String,
  filePath: AbsolutePath,
  fileSizeBytes: Schema.Finite,
  fileHash: Schema.String.pipe(optional),
  format: Schema.Literal("gguf"),
  architecture: Schema.String,
  parameterCount: Schema.String,
  quantization: Schema.String,
  contextLength: Schema.Int,
  capabilities: Capabilities,
  runtimeSettings: RuntimeSettings,
  status: Status,
  errorMessage: Schema.String.pipe(optional),
  timeCreated: Schema.Finite,
  timeUpdated: Schema.Finite,
  timeLastUsed: Schema.Finite.pipe(optional),
})
export type Record = typeof Record.Type

export const RegisterInput = Schema.Struct({
  name: Schema.String,
  filePath: Schema.String,
  fileSizeBytes: Schema.Finite,
  fileHash: Schema.String.pipe(optional),
  architecture: Schema.String,
  parameterCount: Schema.String,
  quantization: Schema.String,
  contextLength: Schema.Int,
  capabilities: Capabilities.pipe(optional),
  runtimeSettings: RuntimeSettings.pipe(optional),
})
export type RegisterInput = typeof RegisterInput.Type

export const UpdateInput = Schema.Struct({
  name: Schema.String.pipe(optional),
  capabilities: Capabilities.pipe(optional),
  runtimeSettings: RuntimeSettings.pipe(optional),
})
export type UpdateInput = typeof UpdateInput.Type

export class RegisterError extends Schema.TaggedError<RegisterError>()("LocalModel.RegisterError", {
  message: Schema.String,
  filePath: Schema.String.pipe(optional),
}) {}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("LocalModel.NotFoundError", {
  id: Schema.String,
}) {}

export class DuplicatePathError extends Schema.TaggedError<DuplicatePathError>()("LocalModel.DuplicatePathError", {
  filePath: Schema.String,
  existingModelId: ID.pipe(optional),
}) {}

export class InvalidPathError extends Schema.TaggedError<InvalidPathError>()("LocalModel.InvalidPathError", {
  filePath: Schema.String,
  reason: Schema.String,
}) {}
