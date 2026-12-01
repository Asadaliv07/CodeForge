import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import type { ExternalProviderAdapter, ExternalModel, TestConnectionResult } from "../types.js"
import {
  validateEndpoint,
  safeFetch,
  sanitizeErrorMessage,
  sanitizeModelIdentifier,
  clampContextLength,
  MAX_DISCOVERED_MODELS,
} from "../security.js"

const OLLAMA_TIMEOUT_MS = 3500

interface OllamaTagModel {
  readonly name: string
  readonly model?: string
  readonly modified_at?: string
  readonly size?: number
  readonly digest?: string
  readonly details?: {
    readonly parent_model?: string
    readonly format?: string
    readonly family?: string
    readonly families?: readonly string[]
    readonly parameter_size?: string
    readonly quantization_level?: string
  }
}

interface OllamaShowResult {
  readonly modelfile?: string
  readonly parameters?: string
  readonly template?: string
  readonly details?: {
    readonly parent_model?: string
    readonly format?: string
    readonly family?: string
    readonly families?: readonly string[]
    readonly parameter_size?: string
    readonly quantization_level?: string
  }
  readonly model_info?: Record<string, unknown>
  readonly capabilities?: readonly string[]
}

export class OllamaAdapter implements ExternalProviderAdapter {
  public readonly type = "ollama" as const
  public readonly defaultEndpoint = "http://127.0.0.1:11434"

  public async testConnection(endpoint: string, apiKey?: string): Promise<TestConnectionResult> {
    const start = Date.now()
    const validation = validateEndpoint(endpoint, { allowNonLoopback: true })
    if (!validation.isValid) {
      return { success: false, message: validation.error ?? "Invalid endpoint URL" }
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      const res = await safeFetch(
        `${validation.normalizedUrl}/api/tags`,
        {
          method: "GET",
          headers,
          signal: controller.signal,
        },
        { allowNonLoopback: true },
      )
      clearTimeout(timeout)

      if (!res.ok) {
        return {
          success: false,
          message: `Ollama endpoint returned HTTP ${res.status} ${res.statusText}`,
          latencyMs: Date.now() - start,
        }
      }

      const json = (await res.json()) as { models?: readonly unknown[] }
      const modelCount = Array.isArray(json.models) ? json.models.length : 0

      return {
        success: true,
        message: `Successfully connected to Ollama (${modelCount} model${modelCount === 1 ? "" : "s"} found)`,
        detectedModels: modelCount,
        latencyMs: Date.now() - start,
      }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      const sanitized = sanitizeErrorMessage(rawMsg, apiKey)
      return {
        success: false,
        message: `Could not connect to Ollama at ${validation.normalizedUrl}: ${sanitized}`,
        latencyMs: Date.now() - start,
      }
    }
  }

  public async probeAndDiscover(
    endpoint: string,
    apiKey?: string,
  ): Promise<{ models: readonly ExternalModel[]; error?: string }> {
    const validation = validateEndpoint(endpoint, { allowNonLoopback: true })
    if (!validation.isValid) {
      return { models: [], error: validation.error }
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), OLLAMA_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      const res = await safeFetch(
        `${validation.normalizedUrl}/api/tags`,
        {
          method: "GET",
          headers,
          signal: controller.signal,
        },
        { allowNonLoopback: true },
      )
      clearTimeout(timeout)

      if (!res.ok) {
        return { models: [], error: `HTTP ${res.status} ${res.statusText}` }
      }

      const json = (await res.json()) as { models?: readonly OllamaTagModel[] }
      if (!Array.isArray(json.models)) {
        return { models: [], error: "Malformed /api/tags response: missing models array" }
      }

      const discovered: ExternalModel[] = []

      // Query /api/show for each model with bounded count and concurrency to extract capabilities
      for (const item of json.models.slice(0, MAX_DISCOVERED_MODELS)) {
        const rawModelId = item.model ?? item.name
        if (!rawModelId || rawModelId.trim().length === 0) continue
        const modelId = sanitizeModelIdentifier(rawModelId)

        let showInfo: OllamaShowResult | undefined
        try {
          const showCtrl = new AbortController()
          const showTimer = setTimeout(() => showCtrl.abort(), 1500)
          const showRes = await safeFetch(
            `${validation.normalizedUrl}/api/show`,
            {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              body: JSON.stringify({ model: rawModelId }),
              signal: showCtrl.signal,
            },
            { allowNonLoopback: true },
          )
          clearTimeout(showTimer)
          if (showRes.ok) {
            showInfo = (await showRes.json()) as OllamaShowResult
          }
        } catch {
          // Fallback if /api/show fails
        }

        const family = showInfo?.details?.family ?? item.details?.family
        const parameterSize = showInfo?.details?.parameter_size ?? item.details?.parameter_size
        const quantization = showInfo?.details?.quantization_level ?? item.details?.quantization_level

        // Context length extraction from model_info or default
        let contextLength: number | undefined
        if (showInfo?.model_info) {
          for (const [k, v] of Object.entries(showInfo.model_info)) {
            if (k.endsWith(".context_length") && typeof v === "number" && v > 0) {
              contextLength = v
              break
            }
          }
        }

        // Capabilities evaluation
        const reportedCaps = showInfo?.capabilities ?? []
        const hasToolsReported = reportedCaps.includes("tools")
        const hasVisionReported = reportedCaps.includes("vision")

        // Heuristic detection if not explicitly reported
        const modelLower = modelId.toLowerCase()
        const isToolLikely =
          hasToolsReported ||
          modelLower.includes("llama3") ||
          modelLower.includes("llama-3") ||
          modelLower.includes("qwen") ||
          modelLower.includes("mistral") ||
          modelLower.includes("command-r") ||
          modelLower.includes("hermes")

        const isVisionLikely =
          hasVisionReported ||
          modelLower.includes("llava") ||
          modelLower.includes("vision") ||
          modelLower.includes("minicpm-v")

        const isReasoningLikely =
          (showInfo?.template && showInfo.template.includes("<think>")) ||
          reportedCaps.includes("thinking") ||
          modelLower.includes("r1") ||
          modelLower.includes("reasoning") ||
          modelLower.includes("qwq")

        discovered.push({
          id: modelId,
          name: sanitizeModelIdentifier(item.name || modelId),
          providerId: ExternalLocalProvider.ID.make("ollama"),
          family: family ? sanitizeModelIdentifier(family) : undefined,
          parameterSize: parameterSize ? sanitizeModelIdentifier(parameterSize) : undefined,
          quantization: quantization ? sanitizeModelIdentifier(quantization) : undefined,
          contextLength: clampContextLength(contextLength, 8192),
          capabilities: {
            tools: isToolLikely,
            toolCallingLevel: hasToolsReported ? "reported" : isToolLikely ? "inferred" : "unknown",
            vision: isVisionLikely,
            visionLevel: hasVisionReported ? "reported" : isVisionLikely ? "inferred" : "unknown",
            reasoning: Boolean(isReasoningLikely),
            reasoningLevel: isReasoningLikely
              ? reportedCaps.includes("thinking")
                ? "reported"
                : "inferred"
              : "unknown",
            embedding: reportedCaps.includes("embedding"),
            embeddingLevel: reportedCaps.includes("embedding") ? "reported" : "unknown",
          },
          isLoaded: true,
        })
      }

      return { models: discovered }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      return { models: [], error: sanitizeErrorMessage(rawMsg, apiKey) }
    }
  }
}
