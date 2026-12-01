import { redactSecrets } from "../lifecycle/process-supervisor.js"

export type ProviderConnectionState =
  | "not_configured"
  | "testing"
  | "connected"
  | "auth_failed"
  | "network_unavailable"
  | "model_unavailable"
  | "rate_limited"
  | "provider_error"
  | "unsupported"

export interface ProviderConnectionTestInput {
  readonly provider: "openai" | "anthropic" | "gemini" | "openai-compatible"
  readonly apiKey: string
  readonly baseUrl?: string
  readonly model?: string
  readonly timeoutMs?: number
  readonly fetchFn?: typeof globalThis.fetch
}

export interface ProviderConnectionTestResult {
  readonly state: ProviderConnectionState
  readonly ok: boolean
  readonly provider: string
  readonly latencyMs: number
  readonly discoveredModels: readonly string[]
  readonly capabilitiesVerified: {
    readonly credentialValid: boolean
    readonly providerReachable: boolean
    readonly modelListed: boolean
    readonly inferenceVerified: boolean
  }
  readonly error?: string
  readonly testedAt: number
}

function validateSafeProviderUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { ok: false, error: "Invalid provider base URL" }
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: `Unsupported URL scheme: ${parsed.protocol}` }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Embedded credentials in URL are not allowed" }
  }
  const host = parsed.hostname.toLowerCase()
  if (
    host === "169.254.169.254" ||
    host.startsWith("169.254.") ||
    host === "metadata.google.internal"
  ) {
    return { ok: false, error: "Cloud metadata / link-local endpoints are blocked" }
  }
  return { ok: true, url: raw.replace(/\/+$/, "") }
}

const DEFAULT_BASE_URLS: Record<ProviderConnectionTestInput["provider"], string> = {
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
  "openai-compatible": "",
}

export async function testProviderConnection(input: ProviderConnectionTestInput): Promise<ProviderConnectionTestResult> {
  const start = Date.now()
  const fetchFn = input.fetchFn ?? globalThis.fetch
  const apiKey = input.apiKey.trim()
  const emptyCaps = {
    credentialValid: false,
    providerReachable: false,
    modelListed: false,
    inferenceVerified: false,
  }
  if (!apiKey) {
    return {
      state: "not_configured",
      ok: false,
      provider: input.provider,
      latencyMs: 0,
      discoveredModels: [],
      capabilitiesVerified: emptyCaps,
      error: "API key is required",
      testedAt: Date.now(),
    }
  }

  const rawBaseUrl = (input.baseUrl?.trim() || DEFAULT_BASE_URLS[input.provider]).replace(/\/+$/, "")
  if (!rawBaseUrl) {
    return {
      state: "unsupported",
      ok: false,
      provider: input.provider,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      capabilitiesVerified: emptyCaps,
      error: "Base URL is required for openai-compatible providers",
      testedAt: Date.now(),
    }
  }

  const urlCheck = validateSafeProviderUrl(rawBaseUrl)
  if (!urlCheck.ok) {
    return {
      state: "unsupported",
      ok: false,
      provider: input.provider,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      capabilitiesVerified: emptyCaps,
      error: urlCheck.error,
      testedAt: Date.now(),
    }
  }
  const baseUrl = urlCheck.url

  let url: string
  const headers: Record<string, string> = { Accept: "application/json" }
  if (input.provider === "anthropic") {
    url = `${baseUrl}/models`
    headers["x-api-key"] = apiKey
    headers["anthropic-version"] = "2023-06-01"
  } else if (input.provider === "gemini") {
    url = `${baseUrl}/models`
    headers["x-goog-api-key"] = apiKey
  } else {
    url = `${baseUrl}/models`
    headers["Authorization"] = `Bearer ${apiKey}`
  }

  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(input.timeoutMs ?? 10_000),
    })
    const latencyMs = Date.now() - start

    if (res.status === 401 || res.status === 403) {
      return {
        state: "auth_failed",
        ok: false,
        provider: input.provider,
        latencyMs,
        discoveredModels: [],
        capabilitiesVerified: { credentialValid: false, providerReachable: true, modelListed: false, inferenceVerified: false },
        error: `Authentication failed (HTTP ${res.status})`,
        testedAt: Date.now(),
      }
    }
    if (res.status === 429) {
      return {
        state: "rate_limited",
        ok: false,
        provider: input.provider,
        latencyMs,
        discoveredModels: [],
        capabilitiesVerified: { credentialValid: true, providerReachable: true, modelListed: false, inferenceVerified: false },
        error: "Rate limited by provider (HTTP 429)",
        testedAt: Date.now(),
      }
    }
    if (!res.ok) {
      return {
        state: "provider_error",
        ok: false,
        provider: input.provider,
        latencyMs,
        discoveredModels: [],
        capabilitiesVerified: { credentialValid: false, providerReachable: true, modelListed: false, inferenceVerified: false },
        error: `Provider returned HTTP ${res.status}`,
        testedAt: Date.now(),
      }
    }

    const body = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>
      models?: Array<{ name?: string; id?: string }>
    }
    const discoveredModels = Array.isArray(body.data)
      ? body.data.map((m) => String(m.id ?? "")).filter(Boolean)
      : Array.isArray(body.models)
        ? body.models.map((m) => String(m.id ?? m.name ?? "").replace(/^models\//, "")).filter(Boolean)
        : []

    if (input.model && discoveredModels.length > 0 && !discoveredModels.includes(input.model)) {
      return {
        state: "model_unavailable",
        ok: false,
        provider: input.provider,
        latencyMs,
        discoveredModels,
        capabilitiesVerified: { credentialValid: true, providerReachable: true, modelListed: false, inferenceVerified: false },
        error: `Requested model '${input.model}' was not returned by ${input.provider}`,
        testedAt: Date.now(),
      }
    }

    return {
      state: "connected",
      ok: true,
      provider: input.provider,
      latencyMs,
      discoveredModels,
      capabilitiesVerified: {
        credentialValid: true,
        providerReachable: true,
        modelListed: input.model ? discoveredModels.includes(input.model) : discoveredModels.length > 0,
        inferenceVerified: false, // /models check does not execute an inference completion
      },
      testedAt: Date.now(),
    }
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err))
    return {
      state: "network_unavailable",
      ok: false,
      provider: input.provider,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      capabilitiesVerified: emptyCaps,
      error: `Network error: ${msg}`,
      testedAt: Date.now(),
    }
  }
}

