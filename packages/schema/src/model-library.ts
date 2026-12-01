export * as ModelLibrary from "./model-library.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

export const ModelSource = Schema.Literals(["huggingface", "ollama", "custom"])
export type ModelSource = typeof ModelSource.Type

export const CapabilityEvidenceLevel = Schema.Literals(["verified", "publisher-reported", "inferred", "unknown"])
export type CapabilityEvidenceLevel = typeof CapabilityEvidenceLevel.Type

export const CompatibilityTier = Schema.Literals([
  "likely_compatible",
  "potentially_compatible",
  "insufficient_resources",
  "unknown",
])
export type CompatibilityTier = typeof CompatibilityTier.Type

export const ModelFormat = Schema.Literals(["gguf", "ollama", "unknown"])
export type ModelFormat = typeof ModelFormat.Type

export const ModelVariant = Schema.Struct({
  filename: Schema.String,
  quantization: Schema.String,
  sizeBytes: Schema.Finite,
  downloadUrl: Schema.String,
  sha256: Schema.String.pipe(optional),
})
export type ModelVariant = typeof ModelVariant.Type

export const DiscoveredModelSummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  source: ModelSource,
  publisher: Schema.String,
  description: Schema.String,
  architecture: Schema.String,
  parameterCount: Schema.String,
  downloads: Schema.Finite,
  likes: Schema.Finite,
  variants: Schema.Array(ModelVariant),
  tags: Schema.Array(Schema.String),
  capabilities: Schema.Struct({
    tools: Schema.Boolean,
    vision: Schema.Boolean,
    reasoning: Schema.Boolean,
  }),
  capabilityEvidence: Schema.Struct({
    tools: CapabilityEvidenceLevel,
    vision: CapabilityEvidenceLevel,
    reasoning: CapabilityEvidenceLevel,
  }),
  license: Schema.String,
  updatedAt: Schema.Finite,
})
export type DiscoveredModelSummary = typeof DiscoveredModelSummary.Type

export const DiscoveredModelDetail = Schema.Struct({
  summary: DiscoveredModelSummary,
  repositoryUrl: Schema.String,
  contextLength: Schema.Finite,
  fullDescription: Schema.String,
  readme: Schema.String.pipe(optional),
  compatibility: Schema.Struct({
    nativeGguf: Schema.Boolean,
    ollama: Schema.Boolean,
    lmStudio: Schema.Boolean,
    genericOpenAi: Schema.Boolean,
  }),
  supportedModalities: Schema.Array(Schema.String),
})
export type DiscoveredModelDetail = typeof DiscoveredModelDetail.Type

export const DiscoverySearchQuery = Schema.Struct({
  query: Schema.String.pipe(optional),
  source: Schema.Union([ModelSource, Schema.Literal("all")]).pipe(optional),
  sort: Schema.Literals(["popularity", "downloads", "recently_updated", "size", "relevance"]).pipe(optional),
  order: Schema.Literals(["asc", "desc"]).pipe(optional),
  parameterSize: Schema.Literals(["all", "small", "medium", "large", "xlarge"]).pipe(optional),
  quantization: Schema.String.pipe(optional),
  toolCalling: Schema.Boolean.pipe(optional),
  vision: Schema.Boolean.pipe(optional),
  reasoning: Schema.Boolean.pipe(optional),
  license: Schema.String.pipe(optional),
  limit: Schema.Finite.pipe(optional),
  offset: Schema.Finite.pipe(optional),
})
export type DiscoverySearchQuery = typeof DiscoverySearchQuery.Type

export const DiscoverySearchResult = Schema.Struct({
  models: Schema.Array(DiscoveredModelSummary),
  total: Schema.Finite,
  offset: Schema.Finite,
  limit: Schema.Finite,
  source: Schema.String,
})
export type DiscoverySearchResult = typeof DiscoverySearchResult.Type

export const HardwareCompatibilityReport = Schema.Struct({
  tier: CompatibilityTier,
  estimatedWeightsBytes: Schema.Finite,
  estimatedKvCacheBytes: Schema.Finite,
  estimatedActivationBytes: Schema.Finite,
  totalEstimatedBytes: Schema.Finite,
  safeAllocationLimitBytes: Schema.Finite,
  hostTotalMemoryBytes: Schema.Finite,
  hostFreeMemoryBytes: Schema.Finite,
  gpuBackend: Schema.Literals(["metal", "cuda", "cpu", "unknown"]),
  isSafeToLoad: Schema.Boolean,
  warning: Schema.String.pipe(optional),
  rejectionReason: Schema.String.pipe(optional),
})
export type HardwareCompatibilityReport = typeof HardwareCompatibilityReport.Type

export const DownloadJobStatus = Schema.Literals([
  "pending",
  "downloading",
  "paused",
  "completed",
  "failed",
  "cancelled",
])
export type DownloadJobStatus = typeof DownloadJobStatus.Type

export const DownloadJobRecord = Schema.Struct({
  id: Schema.String,
  modelId: Schema.String,
  modelName: Schema.String,
  source: ModelSource,
  filename: Schema.String,
  downloadUrl: Schema.String,
  destinationPath: Schema.String,
  tempPath: Schema.String,
  totalBytes: Schema.Finite,
  downloadedBytes: Schema.Finite,
  speedBytesPerSec: Schema.Finite,
  estimatedRemainingSeconds: Schema.Finite,
  status: DownloadJobStatus,
  supportsRange: Schema.Boolean,
  expectedSha256: Schema.String.pipe(optional),
  actualSha256: Schema.String.pipe(optional),
  errorMessage: Schema.String.pipe(optional),
  timeStarted: Schema.Finite,
  timeUpdated: Schema.Finite,
  timeCompleted: Schema.Finite.pipe(optional),
})
export type DownloadJobRecord = typeof DownloadJobRecord.Type

export const StartDownloadInput = Schema.Struct({
  modelId: Schema.String,
  modelName: Schema.String,
  source: ModelSource,
  filename: Schema.String,
  downloadUrl: Schema.String,
  expectedSha256: Schema.String.pipe(optional),
  totalBytes: Schema.Finite.pipe(optional),
})
export type StartDownloadInput = typeof StartDownloadInput.Type

export const StorageSettingsRecord = Schema.Struct({
  storagePath: Schema.String,
  totalSpaceBytes: Schema.Finite,
  freeSpaceBytes: Schema.Finite,
  usedSpaceBytes: Schema.Finite,
  modelCount: Schema.Finite,
})
export type StorageSettingsRecord = typeof StorageSettingsRecord.Type
