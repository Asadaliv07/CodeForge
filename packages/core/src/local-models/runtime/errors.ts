import { Schema } from "effect"

export class EngineNotFoundError extends Schema.TaggedError<EngineNotFoundError>()("LocalRuntime.EngineNotFoundError", {
  message: Schema.String,
  searchPaths: Schema.Array(Schema.String),
  diagnostic: Schema.String,
}) {}

export class EngineLaunchError extends Schema.TaggedError<EngineLaunchError>()("LocalRuntime.EngineLaunchError", {
  message: Schema.String,
  executablePath: Schema.String,
  exitCode: Schema.optional(Schema.Int),
  stderr: Schema.optional(Schema.String),
}) {}

export class StartupTimeoutError extends Schema.TaggedError<StartupTimeoutError>()("LocalRuntime.StartupTimeoutError", {
  message: Schema.String,
  timeoutMs: Schema.Int,
  lastStderr: Schema.optional(Schema.String),
}) {}

export class PortCollisionError extends Schema.TaggedError<PortCollisionError>()("LocalRuntime.PortCollisionError", {
  message: Schema.String,
  port: Schema.Int,
}) {}

export class ModelNotReadyError extends Schema.TaggedError<ModelNotReadyError>()("LocalRuntime.ModelNotReadyError", {
  message: Schema.String,
  currentStatus: Schema.String,
}) {}

export class ModelLoadError extends Schema.TaggedError<ModelLoadError>()("LocalRuntime.ModelLoadError", {
  message: Schema.String,
  modelPath: Schema.String,
  reason: Schema.String,
}) {}

export class InferenceError extends Schema.TaggedError<InferenceError>()("LocalRuntime.InferenceError", {
  message: Schema.String,
  statusCode: Schema.optional(Schema.Int),
  responseBody: Schema.optional(Schema.String),
}) {}

export class InferenceCancelledError extends Schema.TaggedError<InferenceCancelledError>()(
  "LocalRuntime.InferenceCancelledError",
  {
    message: Schema.String,
    durationMs: Schema.Int,
  },
) {}

export class RuntimeCrashError extends Schema.TaggedError<RuntimeCrashError>()("LocalRuntime.RuntimeCrashError", {
  message: Schema.String,
  exitCode: Schema.optional(Schema.Int),
  signal: Schema.optional(Schema.String),
  stderrTail: Schema.optional(Schema.String),
}) {}

export class InvalidStateTransitionError extends Schema.TaggedError<InvalidStateTransitionError>()(
  "LocalRuntime.InvalidStateTransitionError",
  {
    fromStatus: Schema.String,
    toStatus: Schema.String,
    message: Schema.String,
  },
) {}
