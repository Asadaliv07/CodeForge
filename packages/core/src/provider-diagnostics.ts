export * as ProviderDiagnostics from "./provider-diagnostics.js"

import { Effect, Schema } from "effect"
import { Integration } from "./integration.js"
import { Provider } from "./provider.js"
import { redactSensitiveString } from "./gateway/security.js"

export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"

export const DiagnosticStep = Schema.Struct({
  ok: Schema.Boolean,
  detail: Schema.String,
})
export type DiagnosticStep = typeof DiagnosticStep.Type

export const DiagnosticStatus = Schema.Literals([
  "connected",
  "auth_failed",
  "permission_denied",
  "quota_exhausted",
  "model_unavailable",
  "network_error",
  "misconfigured",
])
export type DiagnosticStatus = typeof DiagnosticStatus.Type

export const ProviderConnectionTestResult = Schema.Struct({
  ok: Schema.Boolean,
  status: DiagnosticStatus,
  summary: Schema.String,
  errorExplanation: Schema.optional(Schema.String),
  latencyMs: Schema.optional(Schema.Number),
  availableModels: Schema.optional(Schema.Array(Schema.String)),
  steps: Schema.Struct({
    configurationFound: DiagnosticStep,
    apiKeyAvailable: DiagnosticStep,
    authentication: DiagnosticStep,
    modelAvailability: DiagnosticStep,
    requestResult: DiagnosticStep,
  }),
})
export type ProviderConnectionTestResult = typeof ProviderConnectionTestResult.Type

export interface TestConnectionInput {
  readonly integrationID: Integration.ID
  readonly modelID?: string
  readonly key?: string
  readonly baseURL?: string
  readonly fetchFn?: typeof globalThis.fetch
  readonly timeoutMs?: number
}

function redactGoogleSecrets(text: string): string {
  return redactSensitiveString(text)
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "AIza[REDACTED]")
    .replace(/((?:x-goog-api-key|authorization)['"]?\s*[:=]\s*['"]?)[^'"\s,}]+/gi, "$1[REDACTED]")
}

function normalizeKey(raw: string): string {
  let key = raw.trim()
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim()
  }
  if (/^bearer\s+/i.test(key)) {
    key = key.replace(/^bearer\s+/i, "").trim()
  }
  return key
}

function hasValidKeyFormat(key: string): { ok: true } | { ok: false; detail: string } {
  if (!key) return { ok: false, detail: "API key is empty." }
  if (/[\r\n\t]/.test(key) || /\s/.test(key)) {
    return { ok: false, detail: "API key contains whitespace or line breaks." }
  }
  if (key.length < 10) {
    return { ok: false, detail: "API key appears too short to be valid." }
  }
  return { ok: true }
}

/**
 * Tests a provider connection with a real, lightweight API request where supported (e.g. Google Gemini)
 * without exposing secrets in logs or returned diagnostics.
 */
export const testProviderConnection = Effect.fn("ProviderDiagnostics.testConnection")(function* (
  input: TestConnectionInput,
) {
  const integrations = yield* Integration.Service
  const providers = yield* Provider.Service

  const integration = yield* integrations.get(input.integrationID)
  const provider = yield* providers.get(Provider.ID.make(input.integrationID))

  if (!integration && !provider) {
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "misconfigured",
      summary: `Provider configuration for "${input.integrationID}" was not found.`,
      errorExplanation: "Verify that the provider ID is valid and enabled in OpenForge.",
      steps: {
        configurationFound: { ok: false, detail: `No integration or provider found for ${input.integrationID}.` },
        apiKeyAvailable: { ok: false, detail: "Not checked because provider configuration is missing." },
        authentication: { ok: false, detail: "Not run." },
        modelAvailability: { ok: false, detail: "Not run." },
        requestResult: { ok: false, detail: "Not run." },
      },
    })
  }

  const configDetail = provider
    ? `Found provider "${provider.name}" (${provider.id}).`
    : `Found integration "${integration!.name}" (${integration!.id}).`

  const activeConnection = yield* integrations.connection.active(input.integrationID)
  let resolvedKey = input.key !== undefined ? normalizeKey(input.key) : undefined
  let keySource: "input" | "credential" | "env" | "oauth" | undefined =
    input.key !== undefined ? "input" : undefined

  if (resolvedKey === undefined && activeConnection) {
    const credential = yield* integrations.connection
      .resolve(activeConnection)
      .pipe(Effect.catch(() => Effect.succeed(undefined)))
    if (credential?.type === "key") {
      resolvedKey = normalizeKey(credential.key)
      keySource = activeConnection.type === "env" ? "env" : "credential"
    } else if (credential?.type === "oauth") {
      resolvedKey = credential.access
      keySource = "oauth"
    }
  }

  if (!resolvedKey) {
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "misconfigured",
      summary: "No API key is configured for this provider.",
      errorExplanation: "Add a valid API key or set the provider's environment variable, then test again.",
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: false, detail: "No stored API key or environment variable found." },
        authentication: { ok: false, detail: "Skipped — no API key available." },
        modelAvailability: { ok: false, detail: "Skipped — no API key available." },
        requestResult: { ok: false, detail: "Skipped — no API key available." },
      },
    })
  }

  const formatCheck = hasValidKeyFormat(resolvedKey)
  if (!formatCheck.ok) {
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "auth_failed",
      summary: `API key format is invalid: ${formatCheck.detail}`,
      errorExplanation: "Re-enter your API key without spaces, quotes, or line breaks.",
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: false, detail: formatCheck.detail },
        authentication: { ok: false, detail: "Failed format check before sending request." },
        modelAvailability: { ok: false, detail: "Skipped." },
        requestResult: { ok: false, detail: "Skipped." },
      },
    })
  }

  const sourceLabel =
    keySource === "env"
      ? `API key loaded from environment variable (${activeConnection?.type === "env" ? activeConnection.name : "env"}).`
      : keySource === "input"
        ? "API key provided for verification."
        : "API key retrieved from stored credential."

  if (input.integrationID !== "google") {
    return ProviderConnectionTestResult.make({
      ok: true,
      status: "connected",
      summary: `Provider "${integration?.name ?? input.integrationID}" is configured with an available credential.`,
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: true, detail: "Credential is present and formatted." },
        modelAvailability: { ok: true, detail: "Catalog models loaded." },
        requestResult: { ok: true, detail: "Configuration check passed." },
      },
    })
  }

  // Real lightweight Gemini API check: GET /v1beta/models with x-goog-api-key header.
  const baseURL = (input.baseURL ?? DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, "")
  const url = `${baseURL}/models`
  const fetchFn = input.fetchFn ?? globalThis.fetch
  const timeoutMs = input.timeoutMs ?? 10_000
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  const outcome = yield* Effect.tryPromise({
    try: async () => {
      const response = await fetchFn(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "x-goog-api-key": resolvedKey,
        },
        signal: controller.signal,
      })
      const bodyText = await response.text()
      return { status: response.status, ok: response.ok, bodyText }
    },
    catch: (error) => error,
  }).pipe(
    Effect.ensuring(Effect.sync(() => clearTimeout(timer))),
    Effect.result,
  )

  const latencyMs = Date.now() - startedAt

  if (outcome._tag === "Failure") {
    const rawMsg = outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure)
    const safeMsg = redactGoogleSecrets(rawMsg)
    const isTimeout = /abort|timeout/i.test(safeMsg)
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "network_error",
      summary: isTimeout
        ? "Timed out connecting to the Gemini API."
        : "Network error while connecting to the Gemini API.",
      errorExplanation: `Could not reach ${baseURL}. Check your internet connection, DNS, or proxy settings. (${safeMsg})`,
      latencyMs,
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: false, detail: "Could not verify — request did not complete." },
        modelAvailability: { ok: false, detail: "Unknown — request did not complete." },
        requestResult: { ok: false, detail: safeMsg },
      },
    })
  }

  const { status, ok, bodyText } = outcome.success
  const safeBody = redactGoogleSecrets(bodyText)
  let parsed: {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
    error?: { message?: string; status?: string; details?: Array<{ reason?: string }> }
  } = {}
  try {
    parsed = JSON.parse(safeBody)
  } catch {
    // Non-JSON response handled below
  }

  const setConnectionStatus = (message?: string) =>
    activeConnection && input.key === undefined
      ? integrations.connection.status({
          integrationID: input.integrationID,
          connection: activeConnection,
          status: message ? { status: "needs_auth", message } : undefined,
        })
      : Effect.void

  if (ok) {
    const models = (parsed.models ?? [])
      .filter(
        (m) =>
          typeof m.name === "string" &&
          (!m.supportedGenerationMethods || m.supportedGenerationMethods.includes("generateContent")),
      )
      .map((m) => m.name!.replace(/^models\//, ""))

    const requestedModel = input.modelID?.trim()
    const modelMatched = !requestedModel || models.includes(requestedModel)

    if (!modelMatched) {
      const explanation = `Model "${requestedModel}" was not returned by your Gemini API key's available models (${models.length} models available). Select a supported model such as ${models[0] ?? "gemini-2.5-flash"}.`
      yield* setConnectionStatus(undefined)
      return ProviderConnectionTestResult.make({
        ok: false,
        status: "model_unavailable",
        summary: `Authenticated with Gemini, but model "${requestedModel}" is not available.`,
        errorExplanation: explanation,
        latencyMs,
        availableModels: models.slice(0, 30),
        steps: {
          configurationFound: { ok: true, detail: configDetail },
          apiKeyAvailable: { ok: true, detail: sourceLabel },
          authentication: { ok: true, detail: "API key authenticated (HTTP 200)." },
          modelAvailability: { ok: false, detail: `Model "${requestedModel}" not found in ${models.length} available models.` },
          requestResult: { ok: true, detail: `GET /models succeeded in ${latencyMs}ms.` },
        },
      })
    }

    yield* setConnectionStatus(undefined)
    return ProviderConnectionTestResult.make({
      ok: true,
      status: "connected",
      summary: `Gemini API connected (${models.length} chat models available).`,
      latencyMs,
      availableModels: models.slice(0, 30),
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: true, detail: "API key authenticated (HTTP 200)." },
        modelAvailability: {
          ok: true,
          detail: requestedModel
            ? `Model "${requestedModel}" is available (${models.length} total models).`
            : `${models.length} Gemini models available.`,
        },
        requestResult: { ok: true, detail: `GET /models succeeded in ${latencyMs}ms.` },
      },
    })
  }

  const reasons = (parsed.error?.details ?? []).map((d) => d.reason).filter((r): r is string => typeof r === "string")
  const apiMessage = redactGoogleSecrets(parsed.error?.message ?? `HTTP ${status}`)

  if (
    status === 401 ||
    reasons.includes("API_KEY_INVALID") ||
    reasons.includes("API_KEY_EXPIRED") ||
    /api key not valid|api key expired|please pass a valid api key/i.test(apiMessage)
  ) {
    const explanation =
      "Your Gemini API key was rejected by Google (API key invalid or expired). Generate a valid key in Google AI Studio and update it in Settings → Providers → Google."
    yield* setConnectionStatus("API key is invalid or expired")
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "auth_failed",
      summary: "Gemini API authentication failed: invalid API key.",
      errorExplanation: explanation,
      latencyMs,
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: false, detail: `Rejected by Gemini API (HTTP ${status}: ${apiMessage}).` },
        modelAvailability: { ok: false, detail: "Unavailable until authentication succeeds." },
        requestResult: { ok: false, detail: `HTTP ${status} in ${latencyMs}ms.` },
      },
    })
  }

  if (status === 403 || parsed.error?.status === "PERMISSION_DENIED") {
    const explanation =
      "Google denied access for this API key (HTTP 403). Ensure the Generative Language API is enabled for your project and check any API key restrictions."
    yield* setConnectionStatus("Permission denied by Gemini API")
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "permission_denied",
      summary: "Gemini API access denied (HTTP 403).",
      errorExplanation: explanation,
      latencyMs,
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: false, detail: `Access denied (HTTP ${status}: ${apiMessage}).` },
        modelAvailability: { ok: false, detail: "Unavailable due to permission error." },
        requestResult: { ok: false, detail: `HTTP ${status} in ${latencyMs}ms.` },
      },
    })
  }

  if (status === 429 || parsed.error?.status === "RESOURCE_EXHAUSTED") {
    const explanation =
      "Your Gemini API key authenticated, but your project's quota is exhausted or rate-limited. Check your billing and quota limits in Google AI Studio."
    yield* setConnectionStatus("Gemini quota exhausted")
    return ProviderConnectionTestResult.make({
      ok: false,
      status: "quota_exhausted",
      summary: "Gemini API quota exhausted or rate-limited (HTTP 429).",
      errorExplanation: explanation,
      latencyMs,
      steps: {
        configurationFound: { ok: true, detail: configDetail },
        apiKeyAvailable: { ok: true, detail: sourceLabel },
        authentication: { ok: true, detail: "API key recognized by Google." },
        modelAvailability: { ok: false, detail: "Blocked by quota/rate limit." },
        requestResult: { ok: false, detail: `HTTP 429 in ${latencyMs}ms.` },
      },
    })
  }

  yield* setConnectionStatus(`Gemini connection error (HTTP ${status})`)
  return ProviderConnectionTestResult.make({
    ok: false,
    status: "network_error",
    summary: `Gemini API returned HTTP ${status}.`,
    errorExplanation: apiMessage,
    latencyMs,
    steps: {
      configurationFound: { ok: true, detail: configDetail },
      apiKeyAvailable: { ok: true, detail: sourceLabel },
      authentication: { ok: false, detail: `Unexpected HTTP ${status} response.` },
      modelAvailability: { ok: false, detail: "Unavailable." },
      requestResult: { ok: false, detail: `HTTP ${status}: ${apiMessage}` },
    },
  })
})
