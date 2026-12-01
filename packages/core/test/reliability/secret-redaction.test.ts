import { describe, expect, test } from "bun:test"
import { redactObject, redactString } from "@opencode/util/redact"

describe("Reliability Suite: Universal Secret Redaction", () => {
  test("scrubs all provider API key variants from arbitrary log messages", () => {
    const logMessage = [
      "OpenAI failure with key sk-proj-1234567890abcdef1234567890",
      "Anthropic failure with key sk-ant-api03-abcdef123456789012345678_xyz0",
      "Google Gemini failure with key AIzaSyD1E2F3G4H5I6J7K8L9M0N1O2P3Q4R5S6T",
      "GitHub PAT failure with token ghp_1234567890abcdefghijklmnopqrstuvwxyz",
      "Fine-grained GitHub token github_pat_11ABCD_1234567890abcdefghijkl",
    ].join("\n")

    const scrubbed = redactString(logMessage)

    expect(scrubbed).not.toContain("sk-proj-1234567890abcdef1234567890")
    expect(scrubbed).not.toContain("sk-ant-api03-abcdef123456789012345678_xyz0")
    expect(scrubbed).not.toContain("AIzaSyD1E2F3G4H5I6J7K8L9M0N1O2P3Q4R5S6T")
    expect(scrubbed).not.toContain("ghp_1234567890abcdefghijklmnopqrstuvwxyz")
    expect(scrubbed).not.toContain("github_pat_11ABCD_1234567890abcdefghijkl")

    expect(scrubbed).toContain("[REDACTED OPENAI KEY]")
    expect(scrubbed).toContain("[REDACTED ANTHROPIC KEY]")
    expect(scrubbed).toContain("[REDACTED GOOGLE KEY]")
    expect(scrubbed).toContain("[REDACTED GITHUB TOKEN]")
  })

  test("redacts Bearer tokens and URLs with embedded user:password credentials", () => {
    const raw =
      "POST https://admin:superSecretPass123@api.openforge.ai/v1/chat with Authorization: Bearer eyJhbGciOi..."
    const scrubbed = redactString(raw)

    expect(scrubbed).not.toContain("superSecretPass123")
    expect(scrubbed).not.toContain("eyJhbGciOi...")
    expect(scrubbed).toContain("admin:[REDACTED]@api.openforge.ai")
    expect(scrubbed).toContain("Authorization: Bearer [REDACTED]")
  })

  test("recursively sanitizes nested metadata structures and header dictionaries", () => {
    const requestDetails = {
      method: "POST",
      url: "https://api.openai.com/v1/chat/completions",
      headers: {
        authorization: "Bearer secret-bearer-token-12345",
        "x-api-key": "secret-api-key",
        cookie: "session_id=abcdef123456789",
        "content-type": "application/json",
      },
      body: {
        apiKey: "sk-proj-nested-key-12345678901234567890",
        prompt: "Public user prompt text",
        token: "credential-token-value",
      },
    }

    const sanitized = redactObject(requestDetails)
    expect(sanitized.headers.authorization).toBe("[REDACTED]")
    expect(sanitized.headers["x-api-key"]).toBe("[REDACTED]")
    expect(sanitized.headers.cookie).toBe("[REDACTED]")
    expect(sanitized.headers["content-type"]).toBe("application/json")
    expect(sanitized.body.apiKey).toBe("[REDACTED]")
    expect(sanitized.body.token).toBe("[REDACTED]")
    expect(sanitized.body.prompt).toBe("Public user prompt text")
  })
})
