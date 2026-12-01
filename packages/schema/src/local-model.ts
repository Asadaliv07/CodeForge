export * as LocalModel from "./local-model.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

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
  filePath: Schema.String,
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

export const CapabilityExplanation = Schema.Struct({
  status: Schema.Literals(["detected", "likely", "unknown", "unsupported"]),
  reason: Schema.String,
})
export type CapabilityExplanation = typeof CapabilityExplanation.Type

export const ModelCapabilitiesSchema = Schema.Struct({
  textGeneration: CapabilityExplanation,
  toolCalling: CapabilityExplanation,
  vision: CapabilityExplanation,
  reasoning: CapabilityExplanation,
  audio: CapabilityExplanation,
  embeddings: CapabilityExplanation,
})
export type ModelCapabilitiesSchema = typeof ModelCapabilitiesSchema.Type

export const ImportPreviewSchema = Schema.Struct({
  canonicalPath: Schema.String,
  fileName: Schema.String,
  fileSizeBytes: Schema.Finite,
  fileSizeBytesFormatted: Schema.String,
  headerSha256: Schema.String,
  format: Schema.Literal("gguf"),
  version: Schema.Int,
  suggestedName: Schema.String,
  metadata: Schema.Struct({
    architecture: Schema.Struct({
      raw: Schema.String,
      display: Schema.String,
      source: Schema.String,
    }),
    name: Schema.Struct({
      value: Schema.String,
      source: Schema.String,
    }),
    parameterCount: Schema.Struct({
      approximateNumber: Schema.Finite,
      formatted: Schema.String,
      source: Schema.String,
    }),
    quantization: Schema.Struct({
      tag: Schema.String,
      typeId: Schema.Int.pipe(optional),
      source: Schema.String,
    }),
    contextLength: Schema.Struct({
      native: Schema.Int,
      recommendedLimit: Schema.Int,
      source: Schema.String,
    }),
    architectureDetails: Schema.Struct({
      blockCount: Schema.Int.pipe(optional),
      embeddingLength: Schema.Int.pipe(optional),
      feedForwardLength: Schema.Int.pipe(optional),
      headCount: Schema.Int.pipe(optional),
      headCountKv: Schema.Int.pipe(optional),
      ropeFreqBase: Schema.Finite.pipe(optional),
    }),
    tokenizer: Schema.Struct({
      model: Schema.String.pipe(optional),
      chatTemplate: Schema.String.pipe(optional),
      bosTokenId: Schema.Int.pipe(optional),
      eosTokenId: Schema.Int.pipe(optional),
      hasChatTemplate: Schema.Boolean,
    }),
    general: Schema.Struct({
      fileSizeBytes: Schema.Finite,
      fileSizeBytesFormatted: Schema.String,
      author: Schema.String.pipe(optional),
      description: Schema.String.pipe(optional),
      license: Schema.String.pipe(optional),
      tensorCount: Schema.Int,
      kvEntriesCount: Schema.Int,
      headerSizeBytes: Schema.Int,
      headerSha256: Schema.String,
    }),
    capabilities: ModelCapabilitiesSchema,
    warnings: Schema.Array(Schema.String),
  }),
  recommendedRuntimeSettings: Schema.Struct({
    gpuLayers: Schema.Union([Schema.Int, Schema.Literal("auto")]),
    customContextLimit: Schema.Int,
    temperature: Schema.Number,
    threads: Schema.Int,
  }),
  isDuplicate: Schema.Boolean,
  existingModelId: Schema.String.pipe(optional),
})
export type ImportPreviewSchema = typeof ImportPreviewSchema.Type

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

export const RuntimeStatus = Schema.Literals([
  "unavailable",
  "stopped",
  "starting",
  "ready",
  "loading",
  "loaded",
  "generating",
  "unloading",
  "error",
])
export type RuntimeStatus = typeof RuntimeStatus.Type

export const GpuBackend = Schema.Literals(["metal", "cuda", "vulkan", "cpu"])
export type GpuBackend = typeof GpuBackend.Type

export const HardwareInfo = Schema.Struct({
  platform: Schema.String,
  arch: Schema.String,
  cpuCores: Schema.Int,
  totalMemoryBytes: Schema.Finite,
  freeMemoryBytes: Schema.Finite,
  gpuBackend: GpuBackend,
  gpuDeviceName: Schema.String.pipe(optional),
  gpuVramBytes: Schema.Finite.pipe(optional),
  warning: Schema.String.pipe(optional),
})
export type HardwareInfo = typeof HardwareInfo.Type

export const EngineDiscoveryResult = Schema.Struct({
  available: Schema.Boolean,
  executablePath: Schema.String.pipe(optional),
  version: Schema.String.pipe(optional),
  commit: Schema.String.pipe(optional),
  backend: Schema.String.pipe(optional),
  buildInfo: Schema.String.pipe(optional),
  diagnostic: Schema.String,
})
export type EngineDiscoveryResult = typeof EngineDiscoveryResult.Type

export const RuntimeStatusReport = Schema.Struct({
  status: RuntimeStatus,
  engine: EngineDiscoveryResult,
  hardware: HardwareInfo,
  activeModelId: Schema.String.pipe(optional),
  activeModelPath: Schema.String.pipe(optional),
  port: Schema.Int.pipe(optional),
  pid: Schema.Int.pipe(optional),
  startedAt: Schema.Finite.pipe(optional),
  idleTimeoutMinutes: Schema.Int,
  lastActivityTime: Schema.Finite.pipe(optional),
  errorMessage: Schema.String.pipe(optional),
})
export type RuntimeStatusReport = typeof RuntimeStatusReport.Type

export const InferenceRequestInput = Schema.Struct({
  prompt: Schema.String,
  system: Schema.String.pipe(optional),
  temperature: Schema.Number.pipe(optional),
  topP: Schema.Number.pipe(optional),
  topK: Schema.Int.pipe(optional),
  maxTokens: Schema.Int.pipe(optional),
  stopSequences: Schema.Array(Schema.String).pipe(optional),
})
export type InferenceRequestInput = typeof InferenceRequestInput.Type

export const InferenceResponseOutput = Schema.Struct({
  text: Schema.String,
  tokensGenerated: Schema.Int,
  finishReason: Schema.String,
  durationMs: Schema.Finite,
})
export type InferenceResponseOutput = typeof InferenceResponseOutput.Type
