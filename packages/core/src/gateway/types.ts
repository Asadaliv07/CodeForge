export * as GatewayTypes from "./types.js"

import { Schema } from "effect"

export const CustomModelConfigSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Model identifier as accepted by the endpoint" }),
  name: Schema.optional(Schema.String).annotate({ description: "Human-readable display name" }),
  family: Schema.optional(Schema.String).annotate({ description: "Model family grouping, e.g. llama, qwen, mistral" }),
  contextLength: Schema.optional(Schema.Int).annotate({ description: "Maximum context window token limit" }),
  maxOutputTokens: Schema.optional(Schema.Int).annotate({ description: "Maximum completion token limit" }),
  capabilities: Schema.optional(
    Schema.Struct({
      tools: Schema.optional(Schema.Boolean).annotate({
        description: "Whether the model supports function/tool calling",
      }),
      vision: Schema.optional(Schema.Boolean).annotate({
        description: "Whether the model supports image/vision input",
      }),
      streaming: Schema.optional(Schema.Boolean).annotate({ description: "Whether the model supports SSE streaming" }),
      reasoning: Schema.optional(
        Schema.Struct({
          supported: Schema.Boolean,
          effort: Schema.optional(Schema.Array(Schema.String)),
        }),
      ).annotate({ description: "Reasoning/thinking capability support" }),
    }),
  ),
  cost: Schema.optional(
    Schema.Struct({
      input: Schema.Number.annotate({ description: "Cost per million input tokens in USD" }),
      output: Schema.Number.annotate({ description: "Cost per million output tokens in USD" }),
    }),
  ),
}).annotate({ identifier: "OpenForge.Gateway.CustomModelConfig" })

export type CustomModelConfig = typeof CustomModelConfigSchema.Type

export const CustomProviderConfigSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "Unique provider identifier (e.g. 'custom-vllm', 'org-gateway')" }),
  name: Schema.String.annotate({ description: "Display name for the provider" }),
  baseURL: Schema.String.annotate({
    description: "Base URL of the OpenAI-compatible endpoint (e.g. 'http://localhost:8000/v1')",
  }),
  apiKey: Schema.optional(Schema.String).annotate({ description: "Optional API key for authorization" }),
  envKey: Schema.optional(Schema.String).annotate({
    description: "Optional environment variable name holding the API key",
  }),
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)).annotate({
    description: "Custom HTTP headers to include with requests",
  }),
  timeout: Schema.optional(Schema.Int).annotate({ description: "Total request timeout in milliseconds" }),
  headerTimeout: Schema.optional(Schema.Int).annotate({ description: "Connection / header timeout in milliseconds" }),
  chunkTimeout: Schema.optional(Schema.Int).annotate({ description: "Streaming chunk timeout in milliseconds" }),
  package: Schema.optional(Schema.String).annotate({
    description: "Provider adapter package. Defaults to @opencode/ai/providers/openai-compatible",
  }),
  models: Schema.optional(Schema.Array(CustomModelConfigSchema)).annotate({
    description: "Pre-configured models for this provider",
  }),
  defaultModelId: Schema.optional(Schema.String).annotate({
    description: "Default model ID to select when none is specified",
  }),
}).annotate({ identifier: "OpenForge.Gateway.CustomProviderConfig" })

export type CustomProviderConfig = typeof CustomProviderConfigSchema.Type

export interface DiscoveredModel {
  readonly id: string
  readonly name: string
  readonly family?: string
  readonly contextLength?: number
  readonly capabilities: {
    readonly tools: boolean
    readonly vision: boolean
    readonly streaming: boolean
    readonly reasoning: boolean
  }
  readonly raw?: Record<string, unknown>
}

export interface GatewaySanitizedError {
  readonly code: string
  readonly message: string
  readonly detail?: string
  readonly status?: number
}

export interface ConnectionTestResult {
  readonly ok: boolean
  readonly statusCode?: number
  readonly latencyMs: number
  readonly discoveredModels: readonly DiscoveredModel[]
  readonly error?: GatewaySanitizedError
}

export interface GatewayProviderStatus {
  readonly id: string
  readonly name: string
  readonly type: "builtin" | "custom"
  readonly isAvailable: boolean
  readonly baseURL?: string
  readonly modelCount: number
  readonly hasCredentials: boolean
  readonly models: readonly {
    readonly id: string
    readonly name: string
    readonly tools: boolean
    readonly vision: boolean
  }[]
}
