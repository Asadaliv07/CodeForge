/**
 * CodeForge Reliability & Observability Pipeline
 * Universal Secret Redaction Utility
 *
 * Ensures API keys, tokens, credentials, private keys, and sensitive headers
 * are never written to disk in plaintext logs or exported in diagnostic archives.
 */

export * as Redact from "./redact.js"

const SECRET_PATTERNS: Array<{ readonly name: string; readonly pattern: RegExp; readonly replacement: string }> = [
  // Private Keys (PEM / SSH)
  {
    name: "private-key",
    pattern: /-----BEGIN (?:[A-Z0-9_-]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9_-]+ )?PRIVATE KEY-----/g,
    replacement: "[REDACTED PRIVATE KEY]",
  },
  // Anthropic API Keys (checked before OpenAI)
  {
    name: "anthropic-key",
    pattern: /\bsk-ant-(?:api03-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED ANTHROPIC KEY]",
  },
  // OpenAI API Keys (standard and project-scoped, excluding anthropic)
  {
    name: "openai-key",
    pattern: /\bsk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: "[REDACTED OPENAI KEY]",
  },
  // Google AI / Gemini API Keys
  {
    name: "google-key",
    pattern: /\bAIza[0-9A-Za-z-_]{35}\b/g,
    replacement: "[REDACTED GOOGLE KEY]",
  },
  // GitHub Personal Access Tokens and App Tokens
  {
    name: "github-token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    replacement: "[REDACTED GITHUB TOKEN]",
  },
  // Bearer tokens in Authorization headers or text
  {
    name: "bearer-token",
    pattern: /(Bearer\s+)[A-Za-z0-9._~+/=-]{10,}/gi,
    replacement: "$1[REDACTED]",
  },
  // Basic Auth in URLs: https://user:pass@host
  {
    name: "url-basic-auth",
    pattern: /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:\s/@]+):([^@\s/]+)@/g,
    replacement: "$1$2:[REDACTED]@",
  },
  // AWS Access Key ID
  {
    name: "aws-access-key",
    pattern: /\b(AKIA[0-9A-Z]{16})\b/g,
    replacement: "[REDACTED AWS KEY]",
  },
  // Slack Tokens
  {
    name: "slack-token",
    pattern: /\bxox[baprs]-[0-9]{10,13}-[0-9]{10,13}[a-zA-Z0-9-]*\b/g,
    replacement: "[REDACTED SLACK TOKEN]",
  },
]

const SENSITIVE_KEY_PATTERN =
  /(?:api.?key|secret|password|passwd|token$|authorization$|cookie$|credential|private.?key|access.?token|auth.?token)/i
const SENSITIVE_QUERY_PARAMS = new Set([
  "key",
  "api_key",
  "apikey",
  "token",
  "access_token",
  "secret",
  "password",
  "auth",
])

/**
 * Checks whether an object property or header name represents a sensitive secret.
 */
export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key)
}

/**
 * Sanitizes URLs to remove sensitive embedded credentials or query parameters.
 */
function sanitizeUrl(urlString: string): string {
  try {
    if (!urlString.includes("://")) return urlString
    // Pre-redact URL basic auth password
    let cleaned = urlString.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^:\s/@]+):([^@\s/]+)@/g, "$1$2:[REDACTED]@")
    if (!URL.canParse(cleaned)) return cleaned
    const url = new URL(cleaned)
    let modified = false
    for (const param of Array.from(url.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAMS.has(param.toLowerCase()) || isSensitiveKey(param)) {
        url.searchParams.set(param, "[REDACTED]")
        modified = true
      }
    }
    const finalUrl = modified ? url.toString() : cleaned
    return finalUrl.replaceAll("%5BREDACTED%5D", "[REDACTED]")
  } catch {
    return urlString
  }
}

/**
 * Redacts known secret patterns from a string.
 */
export function redactString(text: string): string {
  if (!text || typeof text !== "string") return text
  let result = text
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement)
  }
  if (result.includes("://")) {
    result = sanitizeUrl(result)
  }
  return result
}

/**
 * Recursively redacts sensitive values from an arbitrary data structure (Objects, Arrays, Primitives).
 */
export function redactObject<T>(input: T, seen = new WeakSet<object>()): T {
  if (input === null || input === undefined) return input

  if (typeof input === "string") {
    return redactString(input) as unknown as T
  }

  if (typeof input !== "object") {
    return input
  }

  if (seen.has(input as object)) {
    return input
  }
  seen.add(input as object)

  if (Array.isArray(input)) {
    return input.map((item) => redactObject(item, seen)) as unknown as T
  }

  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (isSensitiveKey(key)) {
      result[key] = "[REDACTED]"
    } else if (typeof value === "string") {
      result[key] = redactString(value)
    } else {
      result[key] = redactObject(value, seen)
    }
  }

  return result as T
}

/**
 * Redacts a map of HTTP headers, replacing sensitive header values.
 */
export function redactHeaders(
  headers: Record<string, string | undefined | string[]>,
): Record<string, string | undefined | string[]> {
  const result: Record<string, string | undefined | string[]> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (isSensitiveKey(key)) {
      result[key] = "[REDACTED]"
    } else if (typeof value === "string") {
      result[key] = redactString(value)
    } else if (Array.isArray(value)) {
      result[key] = value.map((v) => redactString(v))
    } else {
      result[key] = value
    }
  }
  return result
}
