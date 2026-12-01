import { Schema } from "effect"
import { optional } from "@opencode/schema/schema"

export class GgufInvalidMagicError extends Schema.TaggedError<GgufInvalidMagicError>()("Gguf.InvalidMagicError", {
  filePath: Schema.String,
  actualMagic: Schema.String,
  message: Schema.String,
}) {}

export class GgufUnsupportedVersionError extends Schema.TaggedError<GgufUnsupportedVersionError>()(
  "Gguf.UnsupportedVersionError",
  {
    filePath: Schema.String,
    version: Schema.Int,
    supportedVersions: Schema.Array(Schema.Int),
    message: Schema.String,
  },
) {}

export class GgufTruncatedFileError extends Schema.TaggedError<GgufTruncatedFileError>()("Gguf.TruncatedFileError", {
  filePath: Schema.String,
  expectedBytes: Schema.Finite,
  actualBytes: Schema.Finite,
  message: Schema.String,
}) {}

export class GgufHeaderTooLargeError extends Schema.TaggedError<GgufHeaderTooLargeError>()("Gguf.HeaderTooLargeError", {
  filePath: Schema.String,
  bytesRead: Schema.Finite,
  maxAllowedBytes: Schema.Finite,
  message: Schema.String,
}) {}

export class GgufResourceLimitError extends Schema.TaggedError<GgufResourceLimitError>()("Gguf.ResourceLimitError", {
  filePath: Schema.String,
  resource: Schema.String,
  declaredCount: Schema.Finite,
  maxAllowed: Schema.Finite,
  message: Schema.String,
}) {}

export class GgufParameterBombError extends Schema.TaggedError<GgufParameterBombError>()("Gguf.ParameterBombError", {
  filePath: Schema.String,
  declaredParameters: Schema.Finite,
  maxPhysicalParameters: Schema.Finite,
  message: Schema.String,
}) {}

export class GgufMalformedMetadataError extends Schema.TaggedError<GgufMalformedMetadataError>()(
  "Gguf.MalformedMetadataError",
  {
    filePath: Schema.String,
    key: Schema.String.pipe(optional),
    offset: Schema.Finite,
    reason: Schema.String,
    message: Schema.String,
  },
) {}

export class GgufFileNotFoundError extends Schema.TaggedError<GgufFileNotFoundError>()("Gguf.FileNotFoundError", {
  filePath: Schema.String,
  message: Schema.String,
}) {}

export class GgufPermissionError extends Schema.TaggedError<GgufPermissionError>()("Gguf.PermissionError", {
  filePath: Schema.String,
  message: Schema.String,
}) {}

export class GgufTimeoutError extends Schema.TaggedError<GgufTimeoutError>()("Gguf.TimeoutError", {
  filePath: Schema.String,
  timeoutMs: Schema.Int,
  message: Schema.String,
}) {}

export type GgufParseError =
  | GgufInvalidMagicError
  | GgufUnsupportedVersionError
  | GgufTruncatedFileError
  | GgufHeaderTooLargeError
  | GgufResourceLimitError
  | GgufParameterBombError
  | GgufMalformedMetadataError
  | GgufFileNotFoundError
  | GgufPermissionError
  | GgufTimeoutError
