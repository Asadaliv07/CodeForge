import { describe, expect, it } from "bun:test"
import {
  isLoopbackHost,
  validateEndpoint,
  maskApiKey,
  sanitizeErrorMessage,
} from "../../src/local-providers/security.js"

describe("Milestone 6: External Local Provider Security & Validation", () => {
  describe("Loopback Identification", () => {
    it("correctly identifies standard loopback hostnames and IPs", () => {
      expect(isLoopbackHost("127.0.0.1")).toBe(true)
      expect(isLoopbackHost("localhost")).toBe(true)
      expect(isLoopbackHost("::1")).toBe(true)
      expect(isLoopbackHost("[::1]")).toBe(true)
      expect(isLoopbackHost("my-app.localhost")).toBe(true)
    })

    it("rejects non-loopback IPs and domains", () => {
      expect(isLoopbackHost("192.168.1.1")).toBe(false)
      expect(isLoopbackHost("10.0.0.5")).toBe(false)
      expect(isLoopbackHost("example.com")).toBe(false)
      expect(isLoopbackHost("169.254.169.254")).toBe(false)
    })
  })

  describe("SSRF Protection & Endpoint Validation", () => {
    it("permits valid loopback HTTP and HTTPS endpoints", () => {
      const v1 = validateEndpoint("http://127.0.0.1:11434")
      expect(v1.isValid).toBe(true)
      expect(v1.isLoopback).toBe(true)
      expect(v1.normalizedUrl).toBe("http://127.0.0.1:11434")

      const v2 = validateEndpoint("http://localhost:1234/v1/")
      expect(v2.isValid).toBe(true)
      expect(v2.isLoopback).toBe(true)
      expect(v2.normalizedUrl).toBe("http://localhost:1234/v1")
    })

    it("blocks dangerous cloud metadata IPs and SSRF targets", () => {
      const aws = validateEndpoint("http://169.254.169.254/latest/meta-data/")
      expect(aws.isValid).toBe(false)
      expect(aws.error).toContain("Access to metadata or forbidden IP address is strictly blocked")

      const gcp = validateEndpoint("http://metadata.google.internal/computeMetadata/v1/")
      expect(gcp.isValid).toBe(false)
      expect(gcp.error).toContain("Access to metadata or forbidden IP address is strictly blocked")

      const zero = validateEndpoint("http://0.0.0.0:8000")
      expect(zero.isValid).toBe(false)
    })

    it("rejects non-loopback endpoints when allowNonLoopback is false (auto-discovery safe)", () => {
      const lan = validateEndpoint("http://192.168.1.100:11434", { allowNonLoopback: false })
      expect(lan.isValid).toBe(false)
      expect(lan.error).toContain("Automated discovery only permits local loopback endpoints")
    })

    it("permits non-loopback endpoints when user explicitly configures them (allowNonLoopback: true)", () => {
      const remote = validateEndpoint("https://my-local-server.lan:8443/v1", { allowNonLoopback: true })
      expect(remote.isValid).toBe(true)
      expect(remote.isLoopback).toBe(false)
      expect(remote.normalizedUrl).toBe("https://my-local-server.lan:8443/v1")
    })

    it("rejects non-HTTP/HTTPS protocols", () => {
      expect(validateEndpoint("file:///etc/passwd").isValid).toBe(false)
      expect(validateEndpoint("ftp://127.0.0.1:21").isValid).toBe(false)
      expect(validateEndpoint("javascript:alert(1)").isValid).toBe(false)
    })
  })

  describe("Secret Masking & Redaction", () => {
    it("masks API keys properly for UI display", () => {
      expect(maskApiKey("")).toBe("")
      expect(maskApiKey("short")).toBe("••••••••")
      expect(maskApiKey("sk-proj-1234567890abcdef")).toBe("sk-••••••••cdef")
    })

    it("redacts sensitive keys from error messages", () => {
      const secret = "sk-ant-api03-super-secret-token"
      const errorMsg = `Connection failed to http://127.0.0.1:11434 with key ${secret}`
      const cleaned = sanitizeErrorMessage(errorMsg, secret)

      expect(cleaned).not.toContain(secret)
      expect(cleaned).toContain("[REDACTED")
    })
  })
})
