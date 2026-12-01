export * as GatewayValidator from "./validator.js"

import type { ConnectionTestResult, CustomProviderConfig, DiscoveredModel } from "./types.js"
import { safeFetch, sanitizeCustomHeaders, sanitizeGatewayError, validateEndpointURL } from "./security.js"
import { discoverEndpointModels, inferFamily } from "./discovery.js"

/**
 * Non-destructively tests connection to an OpenAI-compatible endpoint.
 * Measures latency, performs model discovery if supported, and validates authentication.
 * Errors are thoroughly sanitized to ensure no credentials or internal infrastructure are leaked.
 */
export async function testConnection(
  config: CustomProviderConfig,
  options?: {
    timeoutMs?: number
    fetchFn?: typeof globalThis.fetch
  },
): Promise<ConnectionTestResult> {
  const startTime = Date.now()
  const fetchFn = options?.fetchFn ?? globalThis.fetch
  const timeoutMs = options?.timeoutMs ?? config.headerTimeout ?? config.timeout ?? 8_000

  // 1. Validate endpoint URL
  const urlCheck = validateEndpointURL(config.baseURL)
  if (!urlCheck.ok) {
    return {
      ok: false,
      latencyMs: Date.now() - startTime,
      discoveredModels: [],
      error: sanitizeGatewayError(urlCheck.error, "Invalid endpoint URL"),
    }
  }

  const base = urlCheck.url
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...sanitizeCustomHeaders(config.headers),
  }

  if (config.apiKey && config.apiKey.trim()) {
    headers["Authorization"] = `Bearer ${config.apiKey.trim()}`
  }

  // 2. Attempt model discovery or ping endpoint
  try {
    const discoveryResult = await discoverEndpointModels(config, fetchFn)
    const latencyMs = Date.now() - startTime

    if (discoveryResult.ok && discoveryResult.models.length > 0) {
      return {
        ok: true,
        statusCode: 200,
        latencyMs,
        discoveredModels: discoveryResult.models,
      }
    }

    // If discovery failed due to authentication or timeout, return the sanitized error immediately
    if (
      !discoveryResult.ok &&
      (discoveryResult.error.includes("401") ||
        discoveryResult.error.includes("403") ||
        discoveryResult.error.includes("timed out"))
    ) {
      return {
        ok: false,
        latencyMs,
        discoveredModels: [],
        error: sanitizeGatewayError(discoveryResult.error, "Endpoint authentication or connection failed"),
      }
    }

    // 3. Fallback: If model discovery endpoint is not available or returned non-JSON,
    // probe /health or root / with HEAD or GET to see if host is reachable
    const probeUrl = base.endsWith("/v1") ? base.slice(0, -3) : base
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    const probeResponse = await safeFetch(
      probeUrl,
      {
        method: "GET",
        headers: sanitizeCustomHeaders(config.headers),
        signal: controller.signal,
      },
      { fetchFn },
    ).catch(() => undefined)

    clearTimeout(timer)

    if (probeResponse && probeResponse.ok) {
      // Host is reachable! If user configured manual models, accept connection
      const manualModels = parseManualModels(config)
      return {
        ok: true,
        statusCode: probeResponse.status,
        latencyMs: Date.now() - startTime,
        discoveredModels: manualModels,
      }
    }

    // If both failed, return sanitized error
    return {
      ok: false,
      latencyMs: Date.now() - startTime,
      discoveredModels: [],
      error: sanitizeGatewayError(discoveryResult.ok ? "No models found" : discoveryResult.error),
    }
  } catch (err: unknown) {
    return {
      ok: false,
      latencyMs: Date.now() - startTime,
      discoveredModels: [],
      error: sanitizeGatewayError(err, "Connection failed"),
    }
  }
}

/**
 * Normalizes manual models from configuration into DiscoveredModel shape.
 */
export function parseManualModels(config: CustomProviderConfig): DiscoveredModel[] {
  if (!config.models || config.models.length === 0) return []

  return config.models.map((m) => ({
    id: m.id,
    name: m.name ?? m.id,
    family: m.family ?? inferFamily(m.id),
    contextLength: m.contextLength,
    capabilities: {
      tools: m.capabilities?.tools ?? true,
      vision: m.capabilities?.vision ?? false,
      streaming: m.capabilities?.streaming ?? true,
      reasoning: m.capabilities?.reasoning?.supported ?? false,
    },
  }))
}
