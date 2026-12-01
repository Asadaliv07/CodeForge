import { describe, expect, test } from "bun:test"
import {
  redactSensitiveString,
  safeFetch,
  sanitizeCustomHeaders,
  sanitizeGatewayError,
  validateEndpointURL,
  validateRedirect,
} from "../../src/gateway/security.js"

describe("OpenForge LLM Gateway - Security & URL Validation", () => {
  test("accepts valid HTTPS and HTTP URLs", () => {
    const res1 = validateEndpointURL("https://api.openai.com/v1")
    expect(res1.ok).toBe(true)
    if (res1.ok) expect(res1.url).toBe("https://api.openai.com/v1")

    const res2 = validateEndpointURL("http://localhost:8000/v1/")
    expect(res2.ok).toBe(true)
    if (res2.ok) expect(res2.url).toBe("http://localhost:8000/v1")
  })

  test("rejects invalid schemes (e.g. file:, ftp:, javascript:)", () => {
    const res1 = validateEndpointURL("ftp://evil.com/v1")
    expect(res1.ok).toBe(false)
    if (!res1.ok) expect(res1.error).toContain("Unsupported protocol")

    const res2 = validateEndpointURL("file:///etc/passwd")
    expect(res2.ok).toBe(false)
    if (!res2.ok) expect(res2.error).toContain("Unsupported protocol")
  })

  test("rejects URLs with embedded credentials", () => {
    const res = validateEndpointURL("https://user:secretpassword@api.example.com/v1")
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain("embedded credentials")
  })

  test("blocks SSRF attempts against cloud metadata services", () => {
    const awsMetadata = validateEndpointURL("http://169.254.169.254/latest/meta-data")
    expect(awsMetadata.ok).toBe(false)
    if (!awsMetadata.ok) expect(awsMetadata.error).toContain("restricted for security")

    const gcpMetadata = validateEndpointURL("http://metadata.google.internal/computeMetadata/v1")
    expect(gcpMetadata.ok).toBe(false)
    if (!gcpMetadata.ok) expect(gcpMetadata.error).toContain("restricted for security")
  })

  test("allows legitimate local development hosts", () => {
    expect(validateEndpointURL("http://localhost:11434").ok).toBe(true)
    expect(validateEndpointURL("http://127.0.0.1:8000/v1").ok).toBe(true)
    expect(validateEndpointURL("http://[::1]:8080/v1").ok).toBe(true)
  })

  test("sanitizes custom headers by stripping forbidden headers", () => {
    const headers = {
      "X-Custom-Org": "OpenForge-Engineering",
      Authorization: "Bearer stolen-token",
      "proxy-authorization": "Basic secret",
      Cookie: "session_id=12345",
      Host: "spoofed.internal",
      "Content-Length": "100",
      "X-Target-Route": "coding-agent",
    }

    const sanitized = sanitizeCustomHeaders(headers)
    expect(sanitized["X-Custom-Org"]).toBe("OpenForge-Engineering")
    expect(sanitized["X-Target-Route"]).toBe("coding-agent")
    expect(sanitized["Authorization"]).toBeUndefined()
    expect(sanitized["proxy-authorization"]).toBeUndefined()
    expect(sanitized["Cookie"]).toBeUndefined()
    expect(sanitized["Host"]).toBeUndefined()
    expect(sanitized["Content-Length"]).toBeUndefined()
  })

  test("prevents CRLF header injection", () => {
    const headers = {
      "X-Safe": "normal-value",
      "X-Injected\r\nInjected-Header": "bad",
      "X-Injected-Value": "bad\r\nInjected: true",
    }
    const sanitized = sanitizeCustomHeaders(headers)
    expect(sanitized["X-Safe"]).toBe("normal-value")
    expect(sanitized["X-Injected-Value"]).toBeUndefined()
  })

  test("redacts sensitive Bearer tokens, API keys, and auth headers", () => {
    const rawLog =
      "Request failed with Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 and key sk-abcdef1234567890abcdef at http://api.com?api_key=secretKey123"
    const redacted = redactSensitiveString(rawLog)

    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9")
    expect(redacted).not.toContain("sk-abcdef1234567890abcdef")
    expect(redacted).not.toContain("secretKey123")
    expect(redacted).toContain("Bearer [REDACTED]")
    expect(redacted).toContain("sk-[REDACTED]")
    expect(redacted).toContain("api_key=[REDACTED]")
  })

  test("normalizes and sanitizes errors without leaking credentials", () => {
    const rawError = new Error("Failed to connect with Authorization: Bearer supersecrettoken")
    const sanitized = sanitizeGatewayError(rawError)

    expect(sanitized.code).toBe("GATEWAY_ERROR")
    expect(sanitized.message).not.toContain("supersecrettoken")
    expect(sanitized.message).toContain("Bearer [REDACTED]")
  })

  test("blocks IPv4-mapped IPv6, IPv6 link-local, and cloud IMDSv2 metadata endpoints", () => {
    // IPv4-mapped IPv6 pointing to 169.254.169.254
    const mapped1 = validateEndpointURL("http://[::ffff:169.254.169.254]/latest/meta-data")
    expect(mapped1.ok).toBe(false)

    // IPv6 link-local (fe80::)
    const linkLocal = validateEndpointURL("http://[fe80::1]/v1")
    expect(linkLocal.ok).toBe(false)

    // AWS IMDSv2 IPv6 metadata service
    const awsIpv6 = validateEndpointURL("http://[fd00:ec2::254]/latest/meta-data")
    expect(awsIpv6.ok).toBe(false)

    // Alibaba cloud metadata
    const alibaba = validateEndpointURL("http://100.100.100.200/latest/meta-data")
    expect(alibaba.ok).toBe(false)

    // Decimal representation of metadata IP
    const decimalIp = validateEndpointURL("http://2852039166/latest/meta-data")
    expect(decimalIp.ok).toBe(false)
  })

  test("permits legitimate local development and LAN network endpoints", () => {
    // Localhost and loopbacks
    expect(validateEndpointURL("http://localhost:8000/v1").ok).toBe(true)
    expect(validateEndpointURL("http://127.0.0.1:11434").ok).toBe(true)
    expect(validateEndpointURL("http://[::1]:8080").ok).toBe(true)

    // Private LAN networks for self-hosted LLMs (vLLM, Ollama, TGI)
    expect(validateEndpointURL("http://192.168.1.100:11434/v1").ok).toBe(true)
    expect(validateEndpointURL("http://10.0.0.15:8000/v1").ok).toBe(true)
    expect(validateEndpointURL("http://172.16.0.5:8080/v1").ok).toBe(true)
  })

  test("validates redirects and strips credentials on cross-origin redirects", () => {
    const originalUrl = "https://proxy.example.com/v1/models"

    // 1. Same-origin redirect preserves credentials
    const sameOrigin = validateRedirect(originalUrl, "/v1/models-redirected")
    expect(sameOrigin.ok).toBe(true)
    if (sameOrigin.ok) {
      expect(sameOrigin.stripCredentials).toBe(false)
      expect(sameOrigin.url).toBe("https://proxy.example.com/v1/models-redirected")
    }

    // 2. Cross-origin redirect flags credential stripping
    const crossOrigin = validateRedirect(originalUrl, "https://other-domain.com/v1/models")
    expect(crossOrigin.ok).toBe(true)
    if (crossOrigin.ok) {
      expect(crossOrigin.stripCredentials).toBe(true)
      expect(crossOrigin.url).toBe("https://other-domain.com/v1/models")
    }

    // 3. Redirect to prohibited metadata destination is strictly blocked
    const maliciousRedirect = validateRedirect(originalUrl, "http://169.254.169.254/latest/meta-data")
    expect(maliciousRedirect.ok).toBe(false)
    if (!maliciousRedirect.ok) {
      expect(maliciousRedirect.error).toContain("restricted for security")
    }
  })

  test("safeFetch strips Authorization header across domain redirects", async () => {
    let secondHopHeaders: Record<string, string> = {}

    const mockFetch = async (url: any, init?: any): Promise<Response> => {
      const urlStr = String(url)
      if (urlStr === "https://first-origin.com/v1") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://second-origin.com/v1" },
        })
      }
      if (urlStr === "https://second-origin.com/v1") {
        secondHopHeaders = init?.headers ?? {}
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response(null, { status: 404 })
    }

    const res = await safeFetch(
      "https://first-origin.com/v1",
      {
        headers: {
          Authorization: "Bearer sensitive-api-key",
          "X-Custom": "custom-val",
        },
      },
      { fetchFn: mockFetch as any },
    )

    expect(res.status).toBe(200)
    // Authorization header MUST be stripped on cross-origin hop
    expect(secondHopHeaders["Authorization"]).toBeUndefined()
    expect(secondHopHeaders["authorization"]).toBeUndefined()
    // Non-sensitive header is retained
    expect(secondHopHeaders["X-Custom"]).toBe("custom-val")
  })
})
