import { describe, expect, it } from "bun:test"
import http from "node:http"
import {
  isLoopbackHost,
  validateEndpoint,
  safeFetch,
  sanitizeModelIdentifier,
  clampContextLength,
  maskApiKey,
  sanitizeErrorMessage,
  MIN_CONTEXT_LENGTH,
  MAX_CONTEXT_LENGTH,
} from "../../src/local-providers/security.js"

describe("Milestone 6.1: Adversarial Security & SSRF Protection", () => {
  describe("A. Advanced SSRF Vectors & Host Normalization", () => {
    it("rejects IPv4-mapped IPv6 cloud metadata addresses", () => {
      const mapped = validateEndpoint("http://[::ffff:169.254.169.254]:8080/v1")
      expect(mapped.isValid).toBe(false)
      expect(mapped.error).toContain("blocked")
    })

    it("rejects IPv6 link-local fe80:: addresses", () => {
      const linkLocal = validateEndpoint("http://[fe80::1ff:fe23:4567]:8080/v1")
      expect(linkLocal.isValid).toBe(false)
      expect(linkLocal.error).toContain("blocked")
    })

    it("identifies IPv4-mapped IPv6 loopback interfaces", () => {
      expect(isLoopbackHost("::ffff:127.0.0.1")).toBe(true)
      expect(isLoopbackHost("[::ffff:127.0.0.1]")).toBe(true)
      expect(isLoopbackHost("::ffff:169.254.169.254")).toBe(false)
    })

    it("rejects integer/hex representations of metadata IP", () => {
      // 2852039166 = 169.254.169.254
      const intIp = validateEndpoint("http://2852039166:8080/v1")
      expect(intIp.isValid).toBe(false)
      expect(intIp.error).toContain("blocked")

      const hexIp = validateEndpoint("http://0xa9fea9fe:8080/v1")
      expect(hexIp.isValid).toBe(false)
      expect(hexIp.error).toContain("blocked")
    })

    it("rejects unroutable or broadcast hosts", () => {
      expect(validateEndpoint("http://0.0.0.0:8000").isValid).toBe(false)
      expect(validateEndpoint("http://255.255.255.255:8000").isValid).toBe(false)
      expect(validateEndpoint("http://[::]:8000").isValid).toBe(false)
    })

    it("strictly blocks embedded credentials in URL to prevent smuggling", () => {
      const credUrl = validateEndpoint("http://admin:secret123@127.0.0.1:11434")
      expect(credUrl.isValid).toBe(false)
      expect(credUrl.error).toContain("Embedded credentials")
    })

    it("validates and restricts port ranges", () => {
      expect(validateEndpoint("http://127.0.0.1:0/v1").isValid).toBe(false)
      expect(validateEndpoint("http://127.0.0.1:70000/v1").isValid).toBe(false)
      expect(validateEndpoint("http://127.0.0.1:-80/v1").isValid).toBe(false)
      expect(validateEndpoint("http://127.0.0.1:8080/v1").isValid).toBe(true)
    })
  })

  describe("B. Redirect SSRF & Destination Validation (safeFetch)", () => {
    it("intercepts HTTP 302 redirect targeting cloud metadata IP and aborts", async () => {
      // Start a mock server that attempts an SSRF redirect to AWS metadata
      const server = http.createServer((req, res) => {
        res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" })
        res.end()
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address() as { port: number }
      const mockUrl = `http://127.0.0.1:${address.port}/redirect-attack`

      try {
        let errorCaught: Error | undefined
        try {
          await safeFetch(mockUrl, { method: "GET" })
        } catch (e) {
          errorCaught = e as Error
        }

        expect(errorCaught).toBeDefined()
        expect(errorCaught?.message).toContain("SSRF redirect blocked")
      } finally {
        server.close()
      }
    })

    it("intercepts redirect to non-loopback when allowNonLoopback is false", async () => {
      const server = http.createServer((req, res) => {
        res.writeHead(302, { Location: "http://192.168.1.1:8000/api" })
        res.end()
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address() as { port: number }
      const mockUrl = `http://127.0.0.1:${address.port}/redirect-lan`

      try {
        let errorCaught: Error | undefined
        try {
          await safeFetch(mockUrl, { method: "GET" }, { allowNonLoopback: false })
        } catch (e) {
          errorCaught = e as Error
        }

        expect(errorCaught).toBeDefined()
        expect(errorCaught?.message).toContain("SSRF redirect blocked")
      } finally {
        server.close()
      }
    })

    it("strips Authorization header on cross-origin redirect", async () => {
      let forwardedAuth: string | null = null

      const targetServer = http.createServer((req, res) => {
        forwardedAuth = req.headers["authorization"] ?? null
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: true }))
      })
      await new Promise<void>((resolve) => targetServer.listen(0, "127.0.0.1", resolve))
      const targetAddr = targetServer.address() as { port: number }

      const redirectServer = http.createServer((req, res) => {
        res.writeHead(302, { Location: `http://127.0.0.1:${targetAddr.port}/target` })
        res.end()
      })
      await new Promise<void>((resolve) => redirectServer.listen(0, "127.0.0.1", resolve))
      const redirectAddr = redirectServer.address() as { port: number }

      try {
        const res = await safeFetch(
          `http://127.0.0.1:${redirectAddr.port}/source`,
          {
            headers: { Authorization: "Bearer sk-super-secret-key" },
          },
          { allowNonLoopback: true },
        )
        expect(res.status).toBe(200)
        // Authorization must have been stripped on port/origin redirect
        expect(forwardedAuth).toBeNull()
      } finally {
        redirectServer.close()
        targetServer.close()
      }
    })

    it("prevents infinite redirect loops", async () => {
      const server = http.createServer((req, res) => {
        res.writeHead(302, { Location: "/loop" })
        res.end()
      })
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      const address = server.address() as { port: number }

      try {
        let err: Error | undefined
        try {
          await safeFetch(`http://127.0.0.1:${address.port}/loop`, {}, { maxRedirects: 2 })
        } catch (e) {
          err = e as Error
        }
        expect(err).toBeDefined()
        expect(err?.message).toContain("redirect")
      } finally {
        server.close()
      }
    })
  })

  describe("C. Response Validation & Malformed Payload Protection", () => {
    it("sanitizes long model names and strips control characters", () => {
      const maliciousId = "qwen\x00\x08malicious\x1B[31m" + "a".repeat(400)
      const sanitized = sanitizeModelIdentifier(maliciousId)
      expect(sanitized.length).toBeLessThanOrEqual(256)
      expect(sanitized).not.toContain("\x00")
      expect(sanitized).not.toContain("\x1B")
    })

    it("clamps aberrant context lengths within safe limits", () => {
      expect(clampContextLength(-100)).toBe(8192)
      expect(clampContextLength(10)).toBe(MIN_CONTEXT_LENGTH) // clamped to 512
      expect(clampContextLength(100_000_000)).toBe(MAX_CONTEXT_LENGTH) // clamped to 1,048,576
      expect(clampContextLength(32768)).toBe(32768)
      expect(clampContextLength(NaN)).toBe(8192)
    })
  })

  describe("D. Authentication & Secret Sanitization", () => {
    it("masks API keys properly without leaking interior characters", () => {
      expect(maskApiKey("short")).toBe("••••••••")
      expect(maskApiKey("sk-live-1234567890abcdef")).toBe("sk-••••••••cdef")
      expect(maskApiKey("")).toBe("")
      expect(maskApiKey(undefined)).toBe("")
    })

    it("sanitizes API keys from nested exception messages and traces", () => {
      const secret = "sk-live-secret-token-98765"
      const errorMsg = `FetchError: connect ECONNREFUSED 127.0.0.1:11434 with Bearer ${secret} in stack trace`
      const cleaned = sanitizeErrorMessage(errorMsg, secret)
      expect(cleaned).not.toContain(secret)
      expect(cleaned).toContain("REDACTED")
    })
  })
})
