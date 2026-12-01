import { AIError, ToolFailure, type FinishReasonDetails } from "@opencode/ai/effect"
import { Tool } from "@opencode/schema/tool"
import { SessionError } from "@opencode/schema/session-error"
import { Permission } from "../permission.js"
import { Integration } from "../integration.js"
import { AgentNotFoundError, StepFailedError } from "./error.js"
import { ModelResolver } from "../model-resolver.js"
import { ModelRetry } from "../model-retry.js"
import { SessionRunnerModel } from "./runner/model.js"

const tokenSharingMessages = {
  subscription_sharing_user_not_eligible:
    "ChatGPT token sharing isn't available for this account. Connect with an API key or choose another provider.",
  subscription_sharing_usage_limit_exceeded: "ChatGPT usage limit reached. Check ChatGPT Settings → Usage for details.",
  subscription_sharing_workplace_individual_usage_limit_exceeded:
    "You've reached the usage limit your ChatGPT workspace admin set for you. Ask them to raise it in the OpenAI Admin Console.",
  subscription_sharing_usage_unavailable: "ChatGPT usage can't be checked right now. Try again later.",
  subscription_sharing_unsupported_capability:
    "This request uses a feature ChatGPT token sharing doesn't support. Remove the unsupported feature and try again.",
  subscription_sharing_route_not_supported:
    "ChatGPT token sharing doesn't support this API route. Check the configured endpoint and HTTP method.",
  subscription_sharing_invalid_user: "This ChatGPT connection is no longer valid. Reconnect to ChatGPT.",
  subscription_sharing_user_unavailable: "Your ChatGPT account is temporarily unavailable. Try again later.",
  chatpass_v2_scope_not_authorized:
    "This ChatGPT connection isn't authorized for this request. Reconnect to ChatGPT or choose another connection.",
  chatpass_v2_invalid_authorization_context:
    "This ChatGPT connection isn't authorized for this request. Reconnect to ChatGPT or choose another connection.",
}

const FREE_USAGE_LIMIT_MESSAGE =
  "Free usage limit reached. Connect a provider API key in Settings → Providers or switch to a local model to keep going."
const BUDGET_LIMIT_MESSAGE = "Workspace usage limit reached. Model use is paused until the limit resets."
const MODEL_BUDGET_LIMIT_MESSAGE = "You've reached the spend limit for this model. Switch models to keep going."

export function toSessionError(cause: unknown): SessionError.Error {
  if (cause instanceof AIError) {
    // ChatGPT's usage limit arrives in HTTP and stream errors alike, whatever their reason, so its code decides the type.
    if (cause.reason.body?.includes("subscription_sharing_usage_limit_exceeded"))
      return providerError("provider.chatgpt-limit", cause.reason)
    switch (cause.reason._tag) {
      case "RateLimit":
        return providerError("provider.rate-limit", cause.reason)
      case "Authentication":
        return providerError("provider.auth", cause.reason)
      case "QuotaExceeded":
        if (cause.reason.body?.includes("FreeUsageLimitError"))
          return { ...providerError("provider.free-limit", cause.reason), message: FREE_USAGE_LIMIT_MESSAGE }
        if (cause.reason.body?.includes("BudgetLimitError")) return budgetLimit(cause.reason)
        if (cause.reason.body?.includes("GoUsageLimitError")) return goLimit(cause.reason)
        return providerError("provider.quota", cause.reason)
      case "ContentPolicy":
        return providerError("provider.content-filter", cause.reason)
      case "Transport":
        if (ModelRetry.isUnreachable(cause)) return unreachable(cause.reason)
        return providerError("provider.transport", cause.reason)
      case "ProviderInternal":
        return providerError("provider.internal", cause.reason)
      case "InvalidProviderOutput":
        return providerError("provider.invalid-output", cause.reason)
      case "InvalidRequest":
        return providerError("provider.invalid-request", cause.reason)
      case "UnsupportedOperation":
        return providerError("provider.unsupported-operation", cause.reason)
      case "UnknownProvider":
        return providerError("provider.unknown", cause.reason)
      case "Timeout":
        return providerError("provider.timeout", cause.reason)
      default: {
        const exhaustive: never = cause.reason
        return exhaustive
      }
    }
  }
  if (cause instanceof Permission.BlockedError) return { type: "permission.rejected", message: cause.message }
  if (cause instanceof Permission.CorrectedError) return { type: "permission.rejected", message: cause.feedback }
  if (cause instanceof ToolFailure || cause instanceof Tool.Error) {
    if (cause.error === undefined) return { type: "tool.execution", message: cause.message }
    // The canonical error is the sole model-visible representation, so a cause
    // with no message must not erase the tool's curated failure message.
    const unwrapped = toSessionError(cause.error)
    return unwrapped.message === "" ? { ...unwrapped, type: "tool.execution", message: cause.message } : unwrapped
  }
  if (cause instanceof StepFailedError) return cause.error
  if (cause instanceof ModelResolver.UnsupportedCompactionError)
    return { type: "provider.unsupported-operation", message: cause.message }
  if (cause instanceof AgentNotFoundError) return { type: "unknown", message: cause.message }
  if (
    cause instanceof SessionRunnerModel.ModelNotSelectedError ||
    cause instanceof SessionRunnerModel.ModelUnavailableError ||
    cause instanceof ModelResolver.VariantUnavailableError ||
    cause instanceof ModelResolver.UnsupportedPackageError ||
    cause instanceof ModelResolver.ModelConfigurationError ||
    cause instanceof ModelResolver.ModelInitializationError ||
    cause instanceof ModelResolver.UnresolvedProviderVariablesError
  )
    return { type: "provider.no-route", message: cause.message }
  if (cause instanceof Integration.AuthorizationError) return { type: "provider.auth", message: cause.message }
  return { type: "unknown", message: cause instanceof Error ? cause.message : String(cause) }
}

export function contentFilterError(summary: string, reason: FinishReasonDetails): SessionError.Error {
  return {
    type: "provider.content-filter",
    message: [reason.category === undefined ? summary : `${summary} (${reason.category})`, reason.explanation]
      .filter(Boolean)
      .join(": "),
  }
}

// OpenCode Console names what a refusing budget covers, in its envelope's metadata or, for Google clients, ErrorInfo.
function budgetLimit(reason: AIError["reason"]): SessionError.Error {
  if (/"coverage"\s*:\s*"models"/.test(reason.body ?? ""))
    return { ...providerError("provider.model-budget-limit", reason), message: MODEL_BUDGET_LIMIT_MESSAGE }
  return { ...providerError("provider.budget-limit", reason), message: BUDGET_LIMIT_MESSAGE }
}

// OpenCode Console names the Go limit that refused the request (5 hour, weekly or monthly) in its envelope's metadata.
function goLimit(reason: AIError["reason"]): SessionError.Error {
  const name = /"limitName"\s*:\s*"([^"]+)"/.exec(reason.body ?? "")?.[1]
  return {
    ...providerError("provider.go-limit", reason),
    message: `Usage limit reached${name ? ` (${name})` : ""}. Connect a provider API key in Settings → Providers or switch to another model to keep going.`,
  }
}

// Names the network as the problem, so a DNS outage doesn't read like a broken model or provider.
function unreachable(reason: AIError["reason"]): SessionError.Error {
  const host = "url" in reason && reason.url !== undefined ? URL.parse(reason.url)?.hostname : undefined
  return {
    ...providerError("provider.transport", reason),
    message: `Can't reach ${host || "the provider"}. Check the network connection. (${reason.message})`,
  }
}

function redactSecrets(input: string): string {
  return input
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, "AIza[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9_.\-~+/=]{8,}/gi, "Bearer [REDACTED]")
    .replace(/(?:sk|ak|api|key)-[A-Za-z0-9_-]{16,}/gi, (match) => `${match.split("-")[0]}-[REDACTED]`)
    .replace(/([?&](?:api[_-]?key|key|token|secret|password)=)[^&#\s"]+/gi, "$1[REDACTED]")
    .replace(/((?:x-goog-api-key|authorization)['"]?\s*[:=]\s*['"]?)[^'"\s,}]+/gi, "$1[REDACTED]")
}

function summarizeProviderMessage(type: string, reason: AIError["reason"]): string {
  const tokenSharing = Object.entries(tokenSharingMessages).find(([code]) => reason.body?.includes(code))?.[1]
  if (tokenSharing) return tokenSharing

  const combined = `${reason.message}\n${reason.body ?? ""}`
  const isGoogle =
    reason.http?.url?.includes("googleapis.com") ||
    combined.includes("googleapis.com") ||
    combined.includes("ai.google.dev") ||
    combined.includes("API_KEY_INVALID") ||
    combined.includes("generate_content_free_tier")

  if (type === "provider.auth" && isGoogle) {
    if (reason.http?.status === 403 || /permission_denied|permission denied/i.test(combined)) {
      return "Gemini API permission denied. Verify that your API key has access to the Generative Language API and that any key restrictions allow this request."
    }
    return "Gemini API authentication failed: your API key is invalid or expired. Check your key in Settings → Providers → Google, or generate a new key in Google AI Studio."
  }

  if (type === "provider.quota" && isGoogle) {
    const model = /\bmodel:\s*([a-zA-Z0-9._-]+)/i.exec(combined)?.[1]
    if (/generate_content_free_tier|\blimit:\s*0\b/i.test(combined)) {
      return `Gemini quota unavailable${model ? ` for ${model}` : ""} on your current plan (free-tier limit is 0). Enable billing in Google AI Studio / Google Cloud, or switch to a supported free-tier model (such as gemini-2.5-flash).`
    }
    return `Gemini API quota exceeded${model ? ` for ${model}` : ""}. Check your plan, billing, and quota limits in Google AI Studio.`
  }

  if (type === "provider.invalid-request" && isGoogle) {
    if (/not found for api version|is not supported for generateContent|models\/[^\s]+ is not found/i.test(combined)) {
      return "The selected Gemini model is not available or does not support chat requests on this API endpoint. Select a different model or run Test Connection in Settings → Providers."
    }
  }

  if (/opencode\s+\d+\.\d+\.\d+.*free tier|required to use the free tier/i.test(combined)) {
    return "Free-tier access or quota is unavailable for this built-in model. Connect your own provider API key in Settings → Providers or select a local model to continue."
  }

  const sanitized = redactSecrets(reason.message)
  return sanitized.length > 400 ? `${sanitized.slice(0, 400)}…` : sanitized
}

function providerError(type: string, reason: AIError["reason"]): SessionError.Error {
  const status = reason.http?.status
  const retryAfterMs = "retryAfterMs" in reason ? reason.retryAfterMs : undefined
  return {
    type,
    message: summarizeProviderMessage(type, reason),
    ...(status === undefined ? {} : { status }),
    ...(reason.body === undefined ? {} : { response: { body: redactSecrets(reason.body) } }),
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  }
}
