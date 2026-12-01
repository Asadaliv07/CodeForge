import { Schema } from "effect"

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
  gpuDeviceName: Schema.optional(Schema.String),
  gpuVramBytes: Schema.optional(Schema.Finite),
  warning: Schema.optional(Schema.String),
})
export type HardwareInfo = typeof HardwareInfo.Type

export const EngineDiscoveryResult = Schema.Struct({
  available: Schema.Boolean,
  executablePath: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  commit: Schema.optional(Schema.String),
  backend: Schema.optional(Schema.String),
  buildInfo: Schema.optional(Schema.String),
  diagnostic: Schema.String,
})
export type EngineDiscoveryResult = typeof EngineDiscoveryResult.Type

export const RuntimeProcessConfig = Schema.Struct({
  modelPath: Schema.String,
  modelId: Schema.String,
  port: Schema.Int,
  apiKey: Schema.String,
  contextLength: Schema.Int,
  gpuLayers: Schema.Int,
  threads: Schema.Int,
  flashAttention: Schema.Boolean,
  idleTimeoutMinutes: Schema.Int,
})
export type RuntimeProcessConfig = typeof RuntimeProcessConfig.Type

export interface InferenceRequest {
  readonly prompt: string
  readonly system?: string
  readonly temperature?: number
  readonly topP?: number
  readonly topK?: number
  readonly maxTokens?: number
  readonly stopSequences?: readonly string[]
  readonly signal?: AbortSignal
}

export type InferenceStreamEvent =
  | { readonly type: "start"; readonly modelId: string }
  | { readonly type: "delta"; readonly text: string }
  | {
      readonly type: "completion"
      readonly fullText: string
      readonly tokensGenerated: number
      readonly finishReason: string
      readonly durationMs: number
    }
  | {
      readonly type: "usage"
      readonly promptTokens: number
      readonly completionTokens: number
      readonly totalTokens: number
    }
  | { readonly type: "cancelled"; readonly durationMs: number }
  | { readonly type: "error"; readonly error: string }

export const RuntimeStatusReport = Schema.Struct({
  status: RuntimeStatus,
  engine: EngineDiscoveryResult,
  hardware: HardwareInfo,
  activeModelId: Schema.optional(Schema.String),
  activeModelPath: Schema.optional(Schema.String),
  port: Schema.optional(Schema.Int),
  pid: Schema.optional(Schema.Int),
  startedAt: Schema.optional(Schema.Finite),
  idleTimeoutMinutes: Schema.Int,
  lastActivityTime: Schema.optional(Schema.Finite),
  errorMessage: Schema.optional(Schema.String),
})
export type RuntimeStatusReport = typeof RuntimeStatusReport.Type
