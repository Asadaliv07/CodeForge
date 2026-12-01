import { describe, expect, test } from "bun:test"
import { redactHeaders, redactObject, redactString } from "./redact.js"

describe("Redact Utility", () => {
  test("redacts OpenAI API keys", () => {
    const raw = "Connecting with key sk-proj-abc12345678901234567890xyz to OpenAI endpoint"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("sk-proj-abc12345678901234567890xyz")
    expect(redacted).toContain("[REDACTED OPENAI KEY]")
  })

  test("redacts Anthropic API keys", () => {
    const raw = "Anthropic key is sk-ant-api03-abcdef123456789012345678_uvwxyz for claude"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("sk-ant-api03-abcdef123456789012345678_uvwxyz")
    expect(redacted).toContain("[REDACTED ANTHROPIC KEY]")
  })

  test("redacts Google AI API keys", () => {
    const raw = "Gemini key: AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q")
    expect(redacted).toContain("[REDACTED GOOGLE KEY]")
  })

  test("redacts GitHub tokens", () => {
    const raw = "GitHub token ghp_1234567890abcdefghijklmnopqrstuvwxyz and github_pat_11ABCD_1234567890abcdef"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("ghp_1234567890abcdefghijklmnopqrstuvwxyz")
    expect(redacted).not.toContain("github_pat_11ABCD_1234567890abcdef")
    expect(redacted).toContain("[REDACTED GITHUB TOKEN]")
  })

  test("redacts Bearer authorization tokens", () => {
    const raw = "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.doNotLeak"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.doNotLeak")
    expect(redacted).toContain("Bearer [REDACTED]")
  })

  test("redacts URL basic auth credentials and query tokens", () => {
    const raw = "https://user:super_secret_password@api.example.com/v1?token=secret_token_123&other=normal"
    const redacted = redactString(raw)
    expect(redacted).not.toContain("super_secret_password")
    expect(redacted).not.toContain("secret_token_123")
    expect(redacted).toContain("user:[REDACTED]@api.example.com")
    expect(redacted).toContain("token=[REDACTED]")
    expect(redacted).toContain("other=normal")
  })

  test("redacts PEM private keys", () => {
    const raw = `-----BEGIN RSA PRIVATE KEY-----
MIIEowIBAAKCAQEA0Y1+examplePrivateData...
-----END RSA PRIVATE KEY-----`
    const redacted = redactString(raw)
    expect(redacted).not.toContain("examplePrivateData")
    expect(redacted).toBe("[REDACTED PRIVATE KEY]")
  })

  test("redacts sensitive object keys in nested structures", () => {
    const config = {
      model: "gpt-4o",
      apiKey: "sk-proj-sensitive12345678901234567890",
      headers: {
        authorization: "Bearer my-jwt-token-value",
        "content-type": "application/json",
      },
      nested: {
        password: "secret_db_pass",
        publicData: "hello world",
      },
      list: [{ secret: "hidden" }, "raw string with sk-ant-api03-abcdef123456789012345678_uvwxyz"],
    }

    const cleaned = redactObject(config)
    expect(cleaned.apiKey).toBe("[REDACTED]")
    expect(cleaned.headers.authorization).toBe("[REDACTED]")
    expect(cleaned.headers["content-type"]).toBe("application/json")
    expect(cleaned.nested.password).toBe("[REDACTED]")
    expect(cleaned.nested.publicData).toBe("hello world")
    expect((cleaned.list[0] as { secret: string }).secret).toBe("[REDACTED]")
    expect(cleaned.list[1] as string).toContain("[REDACTED ANTHROPIC KEY]")
  })

  test("redacts sensitive HTTP headers map", () => {
    const headers = {
      authorization: "Bearer some-token",
      "x-api-key": "some-key",
      cookie: "session=xyz123",
      accept: "application/json",
    }
    const cleaned = redactHeaders(headers)
    expect(cleaned.authorization).toBe("[REDACTED]")
    expect(cleaned["x-api-key"]).toBe("[REDACTED]")
    expect(cleaned.cookie).toBe("[REDACTED]")
    expect(cleaned.accept).toBe("application/json")
  })
})
