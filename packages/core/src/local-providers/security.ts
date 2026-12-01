import { redactString } from "@opencode/util/redact"

/**
 * Validates and normalizes an external local provider endpoint.
 * Enforces loopback restriction for automated discovery, blocks SSRF vectors,
 * validates URL protocols, inspects redirect targets, and sanitizes responses.
 */

export interface EndpointValidationResult {
  readonly isValid: boolean
  readonly isLoopback: boolean
  readonly normalizedUrl: string
  readonly error?: string
}

export const MAX_DISCOVERED_MODELS = 500
export const MAX_MODEL_NAME_LENGTH = 256
export const MIN_CONTEXT_LENGTH = 512
export const MAX_CONTEXT_LENGTH = 1_048_576

const BLOCKED_HOSTS = new Set([
  "169.254.169.254", // AWS/GCP/Azure link-local metadata
  "169.254.170.2", // AWS ECS task metadata
  "metadata.google.internal",
  "instance-data",
  "0.0.0.0",
  "255.255.255.255",
  "::",
  "[::]",
])

/**
 * Normalizes an IPv6 / IPv4-mapped hostname by removing outer brackets.
 */
function cleanHostname(hostname: string): string {
  let cleaned = hostname.toLowerCase().trim()
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1)
  }
  return cleaned
}

/**
 * Checks whether a given hostname represents a local loopback interface.
 * Handles IPv4, IPv6, IPv4-mapped IPv6, and localhost subdomains.
 */
export function isLoopbackHost(rawHostname: string): boolean {
  const host = cleanHostname(rawHostname)

  // Standard loopback hostnames
  if (host === "localhost" || host.endsWith(".localhost")) {
    return true
  }

  // IPv6 loopback
  if (host === "::1") {
    return true
  }

  // IPv4 loopback range 127.0.0.0/8
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    const parts = host.split(".").map(Number)
    return parts.every((p) => p >= 0 && p <= 255)
  }

  // IPv4-mapped IPv6 loopback (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice(7)
    if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(mapped)) {
      const parts = mapped.split(".").map(Number)
      return parts.every((p) => p >= 0 && p <= 255)
    }
  }

  return false
}

/**
 * Checks if a hostname matches link-local, cloud metadata, or unroutable addresses.
 */
export function isBlockedSsrfTarget(host: string): boolean {
  if (BLOCKED_HOSTS.has(host)) {
    return true
  }

  // Check IPv4 link-local / metadata (169.254.0.0/16)
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // Check IPv4-mapped IPv6 metadata (::ffff:169.254.x.x or hex ::ffff:a9fe:a9fe)
  if (host.startsWith("::ffff:169.254.") || host.startsWith("::ffff:a9fe:a9fe")) {
    return true
  }

  // Check IPv6 link-local (fe80::/10)
  if (host.startsWith("fe80:") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
    return true
  }

  // Check integer/decimal representation of 169.254.169.254 (2852039166 or 0xa9fea9fe)
  if (host === "2852039166" || host.toLowerCase() === "0xa9fea9fe") {
    return true
  }

  return false
}

/**
 * Validates an endpoint URL.
 * @param rawUrl The URL string provided by config or discovery
 * @param options.allowNonLoopback Whether user explicitly authorized a non-loopback/remote endpoint
 */
export function validateEndpoint(
  rawUrl: string,
  options: { allowNonLoopback?: boolean } = {},
): EndpointValidationResult {
  if (!rawUrl || typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: "Endpoint URL cannot be empty",
    }
  }

  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: `Invalid URL format: ${rawUrl}`,
    }
  }

  // Protocol validation: Strictly HTTP or HTTPS
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: `Unsupported protocol: "${parsed.protocol}". Only HTTP and HTTPS are permitted.`,
    }
  }

  // Embedded credentials check (reject user:pass in URL)
  if (parsed.username || parsed.password) {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: "Embedded credentials in endpoint URLs are not allowed. Provide API keys via the dedicated apiKey field.",
    }
  }

  // Port validation: If present, must be integer between 1 and 65535
  if (parsed.port) {
    const portNum = Number(parsed.port)
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return {
        isValid: false,
        isLoopback: false,
        normalizedUrl: "",
        error: `Invalid port number: "${parsed.port}". Port must be an integer between 1 and 65535.`,
      }
    }
  }

  const hostname = cleanHostname(parsed.hostname)

  // SSRF Protection: Reject cloud metadata and forbidden hostnames
  if (isBlockedSsrfTarget(hostname)) {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: `Access to metadata or forbidden IP address is strictly blocked: ${hostname}`,
    }
  }

  const isLoopback = isLoopbackHost(hostname)

  if (!isLoopback && !options.allowNonLoopback) {
    return {
      isValid: false,
      isLoopback: false,
      normalizedUrl: "",
      error: `Automated discovery only permits local loopback endpoints (127.0.0.1 / localhost). Remote or LAN endpoints (${hostname}) require explicit user configuration.`,
    }
  }

  // Normalize: remove trailing slash, keep path if provided
  let normalized = parsed.origin + parsed.pathname.replace(/\/+$/, "")
  if (parsed.pathname === "/") {
    normalized = parsed.origin
  }

  return {
    isValid: true,
    isLoopback,
    normalizedUrl: normalized,
  }
}

/**
 * Safe fetch wrapper that enforces SSRF validation on redirects.
 * Disallows redirects to cloud metadata endpoints or non-loopback addresses when unauthorized.
 */
export async function safeFetch(
  url: string,
  init?: RequestInit,
  options: { allowNonLoopback?: boolean; maxRedirects?: number } = {},
): Promise<Response> {
  const maxRedirects = options.maxRedirects ?? 3
  let currentUrl = url
  let currentInit: RequestInit = {
    ...init,
    redirect: "manual", // Intercept redirects manually
  }

  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount++) {
    const validation = validateEndpoint(currentUrl, { allowNonLoopback: options.allowNonLoopback })
    if (!validation.isValid) {
      throw new Error(`SSRF security check failed for URL "${currentUrl}": ${validation.error}`)
    }

    const res = await fetch(currentUrl, currentInit)

    // Check if HTTP redirect response (301, 302, 303, 307, 308)
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location")
      if (!location) {
        return res
      }

      if (redirectCount >= maxRedirects) {
        throw new Error(`Too many redirects (exceeded limit of ${maxRedirects})`)
      }

      // Resolve relative redirect against current URL
      const nextUrl = new URL(location, currentUrl).toString()
      const nextValidation = validateEndpoint(nextUrl, { allowNonLoopback: options.allowNonLoopback })
      if (!nextValidation.isValid) {
        throw new Error(`SSRF redirect blocked to unsafe destination "${nextUrl}": ${nextValidation.error}`)
      }

      // Strip Authorization header if redirect changes origin/host for safety
      const currentOrigin = new URL(currentUrl).origin
      const nextOrigin = new URL(nextUrl).origin
      let nextHeaders = currentInit.headers
      if (currentOrigin !== nextOrigin && nextHeaders) {
        const h = new Headers(nextHeaders)
        h.delete("authorization")
        nextHeaders = h
      }

      currentUrl = nextUrl
      currentInit = {
        ...currentInit,
        headers: nextHeaders,
        // For 303, change method to GET
        method: res.status === 303 ? "GET" : currentInit.method,
      }
      continue
    }

    return res
  }

  throw new Error(`Exceeded maximum redirect count of ${maxRedirects}`)
}

/**
 * Safely sanitizes model identifiers against character injection or oversized names.
 */
export function sanitizeModelIdentifier(id: string): string {
  if (!id || typeof id !== "string") return "unknown"
  return id
    .trim()
    .replace(/[\x00-\x1F\x7F]/g, "") // remove control characters
    .slice(0, MAX_MODEL_NAME_LENGTH)
}

/**
 * Clamps a context length value within safe operational bounds.
 */
export function clampContextLength(val?: number, fallback = 8192): number {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
    return fallback
  }
  return Math.min(Math.max(Math.round(val), MIN_CONTEXT_LENGTH), MAX_CONTEXT_LENGTH)
}

/**
 * Safely masks an API key for display in diagnostics and UI.
 */
export function maskApiKey(apiKey?: string): string {
  if (!apiKey || typeof apiKey !== "string" || apiKey.trim().length === 0) {
    return ""
  }
  const trimmed = apiKey.trim()
  if (trimmed.length <= 8) {
    return "••••••••"
  }
  return `${trimmed.slice(0, 3)}••••••••${trimmed.slice(-4)}`
}

/**
 * Redacts any occurrence of the API key from error strings.
 */
export function sanitizeErrorMessage(message: string, apiKey?: string): string {
  let cleaned = redactString(message)
  if (apiKey && apiKey.trim().length > 0) {
    cleaned = cleaned.replaceAll(apiKey.trim(), "[REDACTED]")
  }
  return cleaned
}
