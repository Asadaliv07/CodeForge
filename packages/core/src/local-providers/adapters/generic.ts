import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import type { ExternalProviderAdapter, ExternalModel, TestConnectionResult } from "../types.js"
import {
  validateEndpoint,
  safeFetch,
  sanitizeErrorMessage,
  sanitizeModelIdentifier,
  MAX_DISCOVERED_MODELS,
} from "../security.js"

const GENERIC_TIMEOUT_MS = 3500

export class GenericOpenAIAdapter implements ExternalProviderAdapter {
  public readonly type = "generic" as const
  public readonly defaultEndpoint = "http://127.0.0.1:8000/v1"

  public async testConnection(endpoint: string, apiKey?: string): Promise<TestConnectionResult> {
    const start = Date.now()
    const validation = validateEndpoint(endpoint, { allowNonLoopback: true })
    if (!validation.isValid) {
      return { success: false, message: validation.error ?? "Invalid endpoint URL" }
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), GENERIC_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      // Query /models (or relative to normalized URL)
      const url = validation.normalizedUrl.endsWith("/v1")
        ? `${validation.normalizedUrl}/models`
        : `${validation.normalizedUrl}/v1/models`

      const res = await safeFetch(
        url,
        { method: "GET", headers, signal: controller.signal },
        { allowNonLoopback: true },
      )
      clearTimeout(timeout)

      if (!res.ok) {
        return {
          success: false,
          message: `Endpoint returned HTTP ${res.status} ${res.statusText}`,
          latencyMs: Date.now() - start,
        }
      }

      const json = (await res.json()) as { data?: readonly unknown[]; models?: readonly unknown[] }
      const models = json.data ?? json.models ?? []
      const modelCount = Array.isArray(models) ? models.length : 0

      return {
        success: true,
        message: `Successfully connected to OpenAI-compatible server (${modelCount} model${modelCount === 1 ? "" : "s"} discovered)`,
        detectedModels: modelCount,
        latencyMs: Date.now() - start,
      }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      const sanitized = sanitizeErrorMessage(rawMsg, apiKey)
      return {
        success: false,
        message: `Could not connect to generic local server at ${validation.normalizedUrl}: ${sanitized}`,
        latencyMs: Date.now() - start,
      }
    }
  }

  public async probeAndDiscover(
    endpoint: string,
    apiKey?: string,
    customModelIds?: readonly string[],
  ): Promise<{ models: readonly ExternalModel[]; error?: string }> {
    const validation = validateEndpoint(endpoint, { allowNonLoopback: true })
    if (!validation.isValid) {
      return { models: [], error: validation.error }
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), GENERIC_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      const url = validation.normalizedUrl.endsWith("/v1")
        ? `${validation.normalizedUrl}/models`
        : `${validation.normalizedUrl}/v1/models`

      let modelsData: readonly { id: string; name?: string }[] = []

      try {
        const res = await safeFetch(
          url,
          { method: "GET", headers, signal: controller.signal },
          { allowNonLoopback: true },
        )
        clearTimeout(timeout)

        if (res.ok) {
          const json = (await res.json()) as { data?: readonly { id: string }[]; models?: readonly { id: string }[] }
          modelsData = json.data ?? json.models ?? []
        }
      } catch {
        // Fallback to customModelIds
      }

      // If no models were discovered from /v1/models, fallback to customModelIds
      if ((!modelsData || modelsData.length === 0) && customModelIds && customModelIds.length > 0) {
        modelsData = customModelIds.map((id) => ({ id, name: id }))
      }

      const discovered: ExternalModel[] = (modelsData ?? []).slice(0, MAX_DISCOVERED_MODELS).map((m) => {
        const rawId = m.id
        const modelId = sanitizeModelIdentifier(rawId)
        const name = sanitizeModelIdentifier(m.name || modelId)
        const lower = modelId.toLowerCase()

        const isToolLikely =
          lower.includes("qwen") ||
          lower.includes("llama3") ||
          lower.includes("llama-3") ||
          lower.includes("mistral") ||
          lower.includes("command-r") ||
          lower.includes("hermes") ||
          lower.includes("function")

        const isVisionLikely =
          lower.includes("vision") ||
          lower.includes("vl") ||
          lower.includes("pixtral") ||
          lower.includes("llava") ||
          lower.includes("minicpm-v")

        const isReasoningLikely = lower.includes("r1") || lower.includes("reasoning") || lower.includes("qwq")

        return {
          id: modelId,
          name,
          providerId: ExternalLocalProvider.ID.make("generic-local"),
          contextLength: 8192,
          capabilities: {
            tools: isToolLikely,
            toolCallingLevel: isToolLikely ? "inferred" : "unknown",
            vision: isVisionLikely,
            visionLevel: isVisionLikely ? "inferred" : "unknown",
            reasoning: isReasoningLikely,
            reasoningLevel: isReasoningLikely ? "inferred" : "unknown",
            embedding: false,
            embeddingLevel: "unknown",
          },
          isLoaded: true,
        }
      })

      return { models: discovered }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      return { models: [], error: sanitizeErrorMessage(rawMsg, apiKey) }
    }
  }
}
