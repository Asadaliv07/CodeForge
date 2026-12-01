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

const LMSTUDIO_TIMEOUT_MS = 3500

interface LMStudioNativeModel {
  readonly key: string
  readonly display_name?: string
  readonly architecture?: string
  readonly max_context_length?: number | null
  readonly loaded_instances?: readonly {
    readonly config?: { readonly context_length?: number }
  }[]
  readonly capabilities?: {
    readonly vision?: boolean
    readonly trained_for_tool_use?: boolean
  }
  readonly has_vision_adapter?: boolean
}

export class LMStudioAdapter implements ExternalProviderAdapter {
  public readonly type = "lmstudio" as const
  public readonly defaultEndpoint = "http://127.0.0.1:1234"

  public async testConnection(endpoint: string, apiKey?: string): Promise<TestConnectionResult> {
    const start = Date.now()
    const validation = validateEndpoint(endpoint, { allowNonLoopback: true })
    if (!validation.isValid) {
      return { success: false, message: validation.error ?? "Invalid endpoint URL" }
    }

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      // Try native /api/v1/models first, fallback to /v1/models
      let url = `${validation.normalizedUrl}/api/v1/models`
      let res: Response
      try {
        res = await safeFetch(url, { method: "GET", headers, signal: controller.signal }, { allowNonLoopback: true })
        if (!res.ok) {
          url = `${validation.normalizedUrl}/v1/models`
          res = await safeFetch(url, { method: "GET", headers, signal: controller.signal }, { allowNonLoopback: true })
        }
      } catch {
        url = `${validation.normalizedUrl}/v1/models`
        res = await safeFetch(url, { method: "GET", headers, signal: controller.signal }, { allowNonLoopback: true })
      }
      clearTimeout(timeout)

      if (!res.ok) {
        return {
          success: false,
          message: `LM Studio endpoint returned HTTP ${res.status} ${res.statusText}`,
          latencyMs: Date.now() - start,
        }
      }

      const json = (await res.json()) as { models?: readonly unknown[]; data?: readonly unknown[] }
      const models = json.models ?? json.data ?? []
      const modelCount = Array.isArray(models) ? models.length : 0

      return {
        success: true,
        message: `Successfully connected to LM Studio (${modelCount} model${modelCount === 1 ? "" : "s"} found)`,
        detectedModels: modelCount,
        latencyMs: Date.now() - start,
      }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      const sanitized = sanitizeErrorMessage(rawMsg, apiKey)
      return {
        success: false,
        message: `Could not connect to LM Studio at ${validation.normalizedUrl}: ${sanitized}`,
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
      const timeout = setTimeout(() => controller.abort(), LMSTUDIO_TIMEOUT_MS)

      const headers: Record<string, string> = { Accept: "application/json" }
      if (apiKey && apiKey.trim().length > 0) {
        headers.Authorization = `Bearer ${apiKey.trim()}`
      }

      // 1. Try querying native LM Studio API v1
      let nativeModels: readonly LMStudioNativeModel[] = []
      let usingNativeApi = false

      try {
        const nativeRes = await safeFetch(
          `${validation.normalizedUrl}/api/v1/models`,
          { method: "GET", headers, signal: controller.signal },
          { allowNonLoopback: true },
        )
        if (nativeRes.ok) {
          const nativeJson = (await nativeRes.json()) as { models?: readonly LMStudioNativeModel[] }
          if (Array.isArray(nativeJson.models)) {
            nativeModels = nativeJson.models
            usingNativeApi = true
          }
        }
      } catch {
        // Fallback to OpenAI-compatible /v1/models
      }

      // 2. Fallback to /v1/models
      if (!usingNativeApi) {
        const openAiRes = await safeFetch(
          `${validation.normalizedUrl}/v1/models`,
          { method: "GET", headers, signal: controller.signal },
          { allowNonLoopback: true },
        )
        if (!openAiRes.ok) {
          clearTimeout(timeout)
          return { models: [], error: `HTTP ${openAiRes.status} ${openAiRes.statusText}` }
        }
        const openAiJson = (await openAiRes.json()) as { data?: readonly { id: string }[] }
        clearTimeout(timeout)

        if (!Array.isArray(openAiJson.data)) {
          return { models: [], error: "Malformed LM Studio /v1/models response" }
        }

        const discovered: ExternalModel[] = openAiJson.data.slice(0, MAX_DISCOVERED_MODELS).map((m) => {
          const rawId = m.id
          const modelId = sanitizeModelIdentifier(rawId)
          const lower = modelId.toLowerCase()
          const isToolLikely =
            lower.includes("qwen") || lower.includes("llama-3") || lower.includes("llama3") || lower.includes("mistral")
          const isVisionLikely = lower.includes("vision") || lower.includes("vl")
          const isReasoningLikely = lower.includes("r1") || lower.includes("reasoning") || lower.includes("qwq")

          return {
            id: modelId,
            name: modelId,
            providerId: ExternalLocalProvider.ID.make("lmstudio"),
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
      }

      clearTimeout(timeout)

      // 3. Process native models
      const discovered: ExternalModel[] = nativeModels.slice(0, MAX_DISCOVERED_MODELS).map((item) => {
        const rawKey = item.key
        const modelId = sanitizeModelIdentifier(rawKey)
        const name = sanitizeModelIdentifier(item.display_name || item.key)
        const isLoaded = Array.isArray(item.loaded_instances) && item.loaded_instances.length > 0
        const loadedCtx = item.loaded_instances?.[0]?.config?.context_length
        const ctx = clampContextLength(loadedCtx ?? item.max_context_length ?? undefined, 8192)

        const hasVisionReported = item.capabilities?.vision === true || item.has_vision_adapter === true
        const hasToolsReported = item.capabilities?.trained_for_tool_use === true

        const lower = modelId.toLowerCase()
        const isToolLikely =
          hasToolsReported || lower.includes("qwen") || lower.includes("llama3") || lower.includes("llama-3")
        const isVisionLikely = hasVisionReported || lower.includes("vision")
        const isReasoningLikely = lower.includes("r1") || lower.includes("reasoning") || lower.includes("qwq")

        return {
          id: modelId,
          name,
          providerId: ExternalLocalProvider.ID.make("lmstudio"),
          family: item.architecture ? sanitizeModelIdentifier(item.architecture) : undefined,
          contextLength: ctx,
          capabilities: {
            tools: isToolLikely,
            toolCallingLevel: hasToolsReported ? "reported" : isToolLikely ? "inferred" : "unknown",
            vision: isVisionLikely,
            visionLevel: hasVisionReported ? "reported" : isVisionLikely ? "inferred" : "unknown",
            reasoning: isReasoningLikely,
            reasoningLevel: isReasoningLikely ? "inferred" : "unknown",
            embedding: false,
            embeddingLevel: "unknown",
          },
          isLoaded,
        }
      })

      return { models: discovered }
    } catch (e) {
      const rawMsg = e instanceof Error ? e.message : String(e)
      return { models: [], error: sanitizeErrorMessage(rawMsg, apiKey) }
    }
  }
}
