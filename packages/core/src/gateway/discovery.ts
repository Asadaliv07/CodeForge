export * as GatewayDiscovery from "./discovery.js"

import type { CustomModelConfig, CustomProviderConfig, DiscoveredModel } from "./types.js"
import { safeFetch, sanitizeCustomHeaders, validateEndpointURL } from "./security.js"

interface RawModelItem {
  id?: unknown
  name?: unknown
  model?: unknown
  owned_by?: unknown
  context_length?: unknown
  max_model_len?: unknown
  max_tokens?: unknown
  capabilities?: unknown
}

interface RawModelsResponse {
  data?: unknown
  models?: unknown
}

/**
 * Attempts dynamic model discovery from an OpenAI-compatible endpoint.
 * Discovers models from `/models` or `/v1/models` and normalizes metadata.
 */
export async function discoverEndpointModels(
  config: CustomProviderConfig,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ ok: true; models: DiscoveredModel[] } | { ok: false; error: string }> {
  const urlCheck = validateEndpointURL(config.baseURL)
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error }
  }

  const base = urlCheck.url
  // Build discovery URL: if base ends with /v1, use /v1/models, else probe /models or /v1/models
  const discoveryUrls = base.endsWith("/v1")
    ? [`${base}/models`]
    : [`${base}/v1/models`, `${base}/models`, `${base}/api/tags`]

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...sanitizeCustomHeaders(config.headers),
  }

  if (config.apiKey && config.apiKey.trim()) {
    headers["Authorization"] = `Bearer ${config.apiKey.trim()}`
  }

  const timeoutMs = config.headerTimeout ?? config.timeout ?? 10_000
  let lastError = "Discovery endpoints unreachable"

  for (const url of discoveryUrls) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)

      const response = await safeFetch(
        url,
        {
          method: "GET",
          headers,
          signal: controller.signal,
        },
        { fetchFn },
      )

      clearTimeout(timer)

      if (!response.ok) {
        lastError = `Endpoint returned HTTP ${response.status} (${response.statusText})`
        // Stop immediately on authentication errors
        if (response.status === 401 || response.status === 403) {
          return { ok: false, error: lastError }
        }
        continue
      }

      const json = (await response.json()) as RawModelsResponse | RawModelItem[]
      const discovered = parseDiscoveredModels(json, config)
      if (discovered.length > 0) {
        return { ok: true, models: discovered }
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        return { ok: false, error: `Connection timed out after ${timeoutMs}ms` }
      } else if (err instanceof Error) {
        lastError = err.message
      } else {
        lastError = String(err)
      }
    }
  }

  return { ok: false, error: lastError }
}

/**
 * Parses raw JSON responses from various OpenAI-compatible and local AI engines.
 */
export function parseDiscoveredModels(payload: unknown, config?: CustomProviderConfig): DiscoveredModel[] {
  if (!payload || typeof payload !== "object") return []

  const rawList: RawModelItem[] = []

  if (Array.isArray(payload)) {
    rawList.push(...(payload as RawModelItem[]))
  } else {
    const obj = payload as RawModelsResponse
    if (Array.isArray(obj.data)) {
      rawList.push(...(obj.data as RawModelItem[]))
    } else if (Array.isArray(obj.models)) {
      rawList.push(...(obj.models as RawModelItem[]))
    }
  }

  // Pre-configured models lookup for capability and limit overrides
  const manualConfigs = new Map<string, CustomModelConfig>()
  if (config?.models) {
    for (const m of config.models) {
      manualConfigs.set(m.id, m)
    }
  }

  const results: DiscoveredModel[] = []

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue

    const id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.trim()
        : typeof item.model === "string" && item.model.trim()
          ? item.model.trim()
          : typeof item.name === "string" && item.name.trim()
            ? item.name.trim()
            : undefined

    if (!id) continue

    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim() : id
    const manual = manualConfigs.get(id)

    // Context length discovery
    let contextLength: number | undefined
    if (typeof manual?.contextLength === "number" && manual.contextLength > 0) {
      contextLength = manual.contextLength
    } else if (typeof item.context_length === "number" && item.context_length > 0) {
      contextLength = item.context_length
    } else if (typeof item.max_model_len === "number" && item.max_model_len > 0) {
      contextLength = item.max_model_len
    } else if (typeof item.max_tokens === "number" && item.max_tokens > 0) {
      contextLength = item.max_tokens
    }

    // Capability inference
    const capabilities = inferCapabilities(id, manual?.capabilities)

    results.push({
      id,
      name,
      family: manual?.family ?? inferFamily(id),
      contextLength,
      capabilities,
      raw: item as Record<string, unknown>,
    })
  }

  return results
}

/**
 * Infers model capabilities based on model ID patterns, respecting manual overrides.
 * Never silently advertises unsupported capabilities.
 */
export function inferCapabilities(
  modelId: string,
  manual?: CustomModelConfig["capabilities"],
): {
  tools: boolean
  vision: boolean
  streaming: boolean
  reasoning: boolean
} {
  const lower = modelId.toLowerCase()

  // Manual configuration takes absolute precedence when defined
  const tools =
    manual?.tools !== undefined
      ? manual.tools
      : /instruct|tool|function|gpt-|claude-|qwen2\.5|llama-3\.[123]|mistral|deepseek/i.test(lower)

  const vision =
    manual?.vision !== undefined ? manual.vision : /vl|vision|multimodal|4o|omni|pixtral|llava/i.test(lower)

  const streaming = manual?.streaming !== undefined ? manual.streaming : true

  const reasoning = manual?.reasoning !== undefined ? manual.reasoning.supported : /r1|reasoning|o1|o3|qwq/i.test(lower)

  return { tools, vision, streaming, reasoning }
}

/**
 * Infers model family from model identifier.
 */
export function inferFamily(modelId: string): string | undefined {
  const lower = modelId.toLowerCase()
  if (lower.includes("llama")) return "llama"
  if (lower.includes("qwen")) return "qwen"
  if (lower.includes("mistral") || lower.includes("mixtral")) return "mistral"
  if (lower.includes("deepseek")) return "deepseek"
  if (lower.includes("gpt")) return "gpt"
  if (lower.includes("claude")) return "claude"
  if (lower.includes("gemma")) return "gemma"
  return undefined
}
