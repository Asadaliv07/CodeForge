export * as ExternalLocalProvider from "./external-local-provider.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

export const ID = Schema.String.pipe(
  Schema.brand("ExternalLocalProvider.ID"),
  Schema.annotate({ identifier: "ExternalLocalProvider.ID" }),
)
export type ID = typeof ID.Type

export const ProviderType = Schema.Literals(["ollama", "lmstudio", "generic"])
export type ProviderType = typeof ProviderType.Type

export const HealthStatus = Schema.Literals([
  "disconnected",
  "discovering",
  "connecting",
  "connected",
  "degraded",
  "error",
])
export type HealthStatus = typeof HealthStatus.Type

export const CapabilityEvidence = Schema.Literals(["confirmed", "reported", "inferred", "unknown"])
export type CapabilityEvidence = typeof CapabilityEvidence.Type

export const NormalizedCapabilities = Schema.Struct({
  tools: Schema.Boolean,
  toolCallingLevel: CapabilityEvidence,
  vision: Schema.Boolean,
  visionLevel: CapabilityEvidence,
  reasoning: Schema.Boolean,
  reasoningLevel: CapabilityEvidence,
  embedding: Schema.Boolean,
  embeddingLevel: CapabilityEvidence,
})
export type NormalizedCapabilities = typeof NormalizedCapabilities.Type

export const ExternalModel = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  providerId: ID,
  family: Schema.String.pipe(optional),
  parameterSize: Schema.String.pipe(optional),
  quantization: Schema.String.pipe(optional),
  contextLength: Schema.Int.pipe(optional),
  capabilities: NormalizedCapabilities,
  isLoaded: Schema.Boolean.pipe(optional),
})
export type ExternalModel = typeof ExternalModel.Type

export const ModelCapabilityOverride = Schema.Struct({
  modelId: Schema.String,
  tools: Schema.Boolean.pipe(optional),
  vision: Schema.Boolean.pipe(optional),
  reasoning: Schema.Boolean.pipe(optional),
})
export type ModelCapabilityOverride = typeof ModelCapabilityOverride.Type

export const ProviderRecord = Schema.Struct({
  id: ID,
  type: ProviderType,
  name: Schema.String,
  endpoint: Schema.String,
  defaultEndpoint: Schema.String,
  enabled: Schema.Boolean,
  hasApiKey: Schema.Boolean,
  health: HealthStatus,
  errorMessage: Schema.String.pipe(optional),
  lastConnected: Schema.Finite.pipe(optional),
  models: Schema.Array(ExternalModel),
  customModelIds: Schema.Array(Schema.String).pipe(optional),
  modelOverrides: Schema.Array(ModelCapabilityOverride).pipe(optional),
})
export type ProviderRecord = typeof ProviderRecord.Type

export const ConfigureInput = Schema.Struct({
  id: ID,
  endpoint: Schema.String.pipe(optional),
  apiKey: Schema.String.pipe(optional),
  enabled: Schema.Boolean.pipe(optional),
  customModelIds: Schema.Array(Schema.String).pipe(optional),
  modelOverrides: Schema.Array(ModelCapabilityOverride).pipe(optional),
})
export type ConfigureInput = typeof ConfigureInput.Type

export const TestConnectionInput = Schema.Struct({
  type: ProviderType,
  endpoint: Schema.String,
  apiKey: Schema.String.pipe(optional),
})
export type TestConnectionInput = typeof TestConnectionInput.Type

export const TestConnectionResult = Schema.Struct({
  success: Schema.Boolean,
  message: Schema.String,
  detectedModels: Schema.Int.pipe(optional),
  latencyMs: Schema.Finite.pipe(optional),
})
export type TestConnectionResult = typeof TestConnectionResult.Type
