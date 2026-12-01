export * as GatewaySecurity from "./security.js"

import type { GatewaySanitizedError } from "./types.js"

// Forbidden headers that cannot be set as custom headers to prevent security tampering
const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "upgrade",
])

// SSRF blocked hostnames and IP patterns (cloud metadata services, link-local, IPv4-mapped IPv6)
const BLOCKED_HOST_PATTERNS = [
  /^169\.254\./, // Link-local / Cloud metadata (AWS, Azure, GCP 169.254.169.254)
  /^::ffff:(?:169\.254\.|a9fe:)/i, // IPv4-mapped IPv6 metadata (decimal and hex representations)
  /^fe80:/i, // IPv6 link-local
  /^fd00:ec2::254$/i, // AWS IMDSv2 IPv6 metadata service
  /^metadata\.google\.internal$/i,
  /^instance-data$/i,
  /^metadata\.packet\.net$/i,
  /^100\.100\.100\.200$/, // Alibaba Cloud metadata
]

/**
 * Validates a custom provider endpoint URL for security, protocol compliance, and SSRF avoidance.
 * Explicitly allows legitimate local development hosts (localhost, 127.0.0.1, ::1) and LAN endpoints.
 */
export function validateEndpointURL(input: string): { ok: true; url: string } | { ok: false; error: string } {
  if (!input || typeof input !== "string" || input.trim() === "") {
    return { ok: false, error: "Endpoint URL cannot be empty" }
  }

  const trimmed = input.trim()

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: `Invalid URL format: '${trimmed}'` }
  }

  // Only http and https protocols are permitted
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: `Unsupported protocol '${parsed.protocol}'. Only http: and https: are allowed.` }
  }

  // Reject embedded credentials in URL (e.g. http://user:pass@host)
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs with embedded credentials (username/password) are not permitted." }
  }

  // Clean hostname (strip IPv6 enclosing brackets if present)
  const cleanHost = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "")

  // Prevent SSRF against cloud provider metadata services and prohibited link-local scopes
  for (const pattern of BLOCKED_HOST_PATTERNS) {
    if (pattern.test(cleanHost) || pattern.test(parsed.hostname.toLowerCase())) {
      return {
        ok: false,
        error: `Endpoint host '${parsed.hostname}' is restricted for security (metadata service / link-local protection).`,
      }
    }
  }

  // Strip trailing slashes for clean normalization
  const normalized = trimmed.replace(/\/+$/, "")
  return { ok: true, url: normalized }
}

/**
 * Sanitizes and filters custom HTTP headers.
 * Strips forbidden headers (Authorization, Host, Cookie, etc.) and guards against CRLF injection.
 */
export function sanitizeCustomHeaders(headers?: Readonly<Record<string, string>>): Record<string, string> {
  if (!headers || typeof headers !== "object") return {}

  const sanitized: Record<string, string> = {}

  for (const [key, rawValue] of Object.entries(headers)) {
    if (typeof rawValue !== "string") continue
    const trimmedKey = key.trim()
    const lowerKey = trimmedKey.toLowerCase()

    // Disallow forbidden headers
    if (FORBIDDEN_HEADERS.has(lowerKey)) continue

    // Guard against CRLF injection
    if (/[\r\n]/.test(rawValue) || /[\r\n]/.test(trimmedKey)) continue

    sanitized[trimmedKey] = rawValue.trim()
  }

  return sanitized
}

/**
 * Universal secret redactor for logs, error messages, and output strings.
 * Redacts Bearer tokens, OpenAI/Anthropic keys, passwords, and sensitive query params.
 */
export function redactSensitiveString(input: string): string {
  if (!input || typeof input !== "string") return input

  let result = input

  // Redact Bearer tokens: Bearer eyJ... or Bearer sk-...
  result = result.replace(/Bearer\s+[A-Za-z0-9_.\-~+/=]{8,}/gi, "Bearer [REDACTED]")

  // Redact standard API keys (sk-..., key-..., etc.)
  result = result.replace(/(?:sk|ak|api|key)-[A-Za-z0-9_\-]{16,}/gi, (match) => {
    const prefix = match.split("-")[0]
    return `${prefix}-[REDACTED]`
  })

  // Redact authorization header patterns: "authorization": "..." or authorization: ...
  result = result.replace(/(['"]?authorization['"]?\s*:\s*['"])(?:Bearer\s+)?[^'"]+(['"])/gi, "$1[REDACTED]$2")

  // Redact query parameter keys: ?key=... or &api_key=... or &token=...
  result = result.replace(/([?&](?:api[_-]?key|key|token|secret|password)=)[^&#\s]+/gi, "$1[REDACTED]")

  return result
}

/**
 * Normalizes and sanitizes any error (network error, HTTP error, defect) into a safe,
 * useful GatewaySanitizedError without exposing credentials or internal IP schemes.
 */
export function sanitizeGatewayError(cause: unknown, defaultMessage = "Gateway request failed"): GatewaySanitizedError {
  let message = defaultMessage
  let detail: string | undefined
  let status: number | undefined
  let code = "GATEWAY_ERROR"

  if (typeof cause === "string") {
    message = cause.trim() || defaultMessage
  } else if (cause && typeof cause === "object") {
    const err = cause as Record<string, unknown>

    if (typeof err.status === "number") {
      status = err.status
    } else if (typeof err.statusCode === "number") {
      status = err.statusCode
    }

    if (typeof err.code === "string") {
      code = err.code
    } else if (typeof err._tag === "string") {
      code = err._tag
    }

    if (typeof err.message === "string" && err.message.trim()) {
      message = err.message.trim()
    }

    if (typeof err.detail === "string" && err.detail.trim()) {
      detail = err.detail.trim()
    } else if (err.cause && typeof (err.cause as { message?: unknown }).message === "string") {
      detail = String((err.cause as { message?: unknown }).message).trim()
    }
  }

  // Redact secrets from message and detail
  const safeMessage = redactSensitiveString(message)
  const safeDetail = detail ? redactSensitiveString(detail) : undefined

  return {
    code,
    message: safeMessage,
    detail: safeDetail,
    status,
  }
}

/**
 * Validates a redirect from sourceUrl to targetUrl:
 * - Resolves relative redirects against sourceUrl
 * - Validates targetUrl against SSRF / metadata rules
 * - Determines whether cross-origin credentials must be stripped
 */
export function validateRedirect(
  sourceUrl: string,
  targetUrl: string,
): { ok: true; url: string; stripCredentials: boolean } | { ok: false; error: string } {
  let resolved: URL
  try {
    resolved = new URL(targetUrl, sourceUrl)
  } catch {
    return { ok: false, error: `Invalid redirect URL: '${targetUrl}'` }
  }

  const check = validateEndpointURL(resolved.href)
  if (!check.ok) {
    return { ok: false, error: `Redirect target rejected: ${check.error}` }
  }

  const sourceOrigin = new URL(sourceUrl).origin
  const targetOrigin = resolved.origin
  const stripCredentials = sourceOrigin.toLowerCase() !== targetOrigin.toLowerCase()

  return { ok: true, url: check.url, stripCredentials }
}

/**
 * Safe fetch wrapper that handles redirects safely:
 * - Enforces manual redirect inspection
 * - Blocks redirects to cloud metadata or link-local endpoints
 * - Automatically strips Authorization headers on cross-origin redirects
 * - Respects maxRedirects limit to prevent infinite loops
 */
export async function safeFetch(
  inputUrl: string,
  init: RequestInit = {},
  options?: {
    maxRedirects?: number
    fetchFn?: typeof globalThis.fetch
  },
): Promise<Response> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch
  const maxRedirects = options?.maxRedirects ?? 3

  let currentUrl = inputUrl
  let currentHeaders: Record<string, string> = {}

  if (init.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        currentHeaders[k] = v
      })
    } else if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) {
        currentHeaders[k] = v
      }
    } else {
      currentHeaders = { ...(init.headers as Record<string, string>) }
    }
  }

  let redirectCount = 0

  while (redirectCount <= maxRedirects) {
    const urlCheck = validateEndpointURL(currentUrl)
    if (!urlCheck.ok) {
      throw new Error(`Security violation: ${urlCheck.error}`)
    }

    const response = await fetchFn(currentUrl, {
      ...init,
      headers: currentHeaders,
      redirect: "manual",
    })

    // If not a redirect, return response
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return response
    }

    // Handle redirect
    const location = response.headers.get("location")
    if (!location) {
      return response
    }

    redirectCount++
    if (redirectCount > maxRedirects) {
      throw new Error(`Exceeded maximum redirect limit of ${maxRedirects}`)
    }

    const redirectCheck = validateRedirect(currentUrl, location)
    if (!redirectCheck.ok) {
      throw new Error(`Security violation during redirect: ${redirectCheck.error}`)
    }

    if (redirectCheck.stripCredentials) {
      // Strip sensitive authorization headers across origins
      const sanitized: Record<string, string> = {}
      for (const [k, v] of Object.entries(currentHeaders)) {
        if (k.toLowerCase() !== "authorization" && k.toLowerCase() !== "proxy-authorization") {
          sanitized[k] = v
        }
      }
      currentHeaders = sanitized
    }

    currentUrl = redirectCheck.url
  }

  throw new Error(`Exceeded maximum redirect limit of ${maxRedirects}`)
}
