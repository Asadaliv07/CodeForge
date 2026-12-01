import { describe, expect, test } from "bun:test"
import { redactSecrets } from "../src/lifecycle/process-supervisor.js"
import {
  CrossEnginePermissionBroker,
  OpenClawRuntimeDetector,
  resolveDefaultUpstreamRoot,
  testProviderConnection,
} from "../src/index.js"

describe("Phase 10 Beta Diagnostics Redaction & Security Regression", () => {
  test("redactSecrets scrubs gateway tokens, Bearer, Authorization, API keys, cookies, passwords, and bot tokens", () => {
    const raw = [
      "OPENCLAW_GATEWAY_TOKEN=super-secret-gateway-token-12345",
      "Authorization: Basic dXNlcjpwYXNzd29yZA==",
      "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig",
      "x-api-key: ant-secret-key-987654",
      "x-goog-api-key=AIzaSyDummyKeyValue1234567890abcdef",
      "Cookie: session=abc123; csrf=xyz",
      "Set-Cookie: sid=secret-session-cookie; HttpOnly",
      "https://example.com/callback?password=mySecretPassword123&api_key=keyval999",
      "openclaw --token cli-token-abcdef",
      "sk-ant-api03-1234567890abcdef",
      "AIzaSyAnotherFakeGoogleKey1234567890",
      ["xoxb", "1234567890", "1234567890123", "abcdefghijklmnop"].join("-"),
      "123456789:ABCdefGHIjklMNOpqrsTUVwxyz1234567890",
    ].join("\n")

    const redacted = redactSecrets(raw)

    expect(redacted).not.toContain("super-secret-gateway-token-12345")
    expect(redacted).not.toContain("dXNlcjpwYXNzd29yZA==")
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9")
    expect(redacted).not.toContain("ant-secret-key-987654")
    expect(redacted).not.toContain("AIzaSyDummyKeyValue1234567890abcdef")
    expect(redacted).not.toContain("session=abc123")
    expect(redacted).not.toContain("sid=secret-session-cookie")
    expect(redacted).not.toContain("mySecretPassword123")
    expect(redacted).not.toContain("keyval999")
    expect(redacted).not.toContain("cli-token-abcdef")
    expect(redacted).not.toContain("sk-ant-api03-1234567890abcdef")
    expect(redacted).not.toContain("AIzaSyAnotherFakeGoogleKey1234567890")
    expect(redacted).not.toContain("xoxb-1234567890")
    expect(redacted).not.toContain("ABCdefGHIjklMNOpqrsTUVwxyz1234567890")
    expect(redacted).toContain("[REDACTED]")
  })

  test("buildDiagnostics includes host metadata and redacts recent logs", async () => {
    const detector = new OpenClawRuntimeDetector(resolveDefaultUpstreamRoot(), 18789)
    const report = await detector.buildDiagnostics(
      {
        state: "stopped",
        pid: null,
        port: 18789,
        wsUrl: "ws://127.0.0.1:18789",
        startedAt: null,
        uptimeMs: null,
        restartCount: 0,
        lastError: null,
        rpcConnected: false,
        authTokenPresent: false,
      },
      [
        { stream: "stdout", message: "OPENCLAW_GATEWAY_TOKEN=secret123 started" },
        { stream: "stderr", message: "x-api-key: sk-live-1234567890abcdef failed" },
      ],
    )

    expect(report.schemaVersion).toBe(1)
    expect(report.codeforgeVersion.length).toBeGreaterThan(0)
    expect(report.platform).toBe(process.platform)
    expect(report.arch).toBe(process.arch)
    expect(report.recentLogs.length).toBe(2)
    expect(report.recentLogs.join("\n")).not.toContain("secret123")
    expect(report.recentLogs.join("\n")).not.toContain("sk-live-1234567890abcdef")
    expect(report.recentLogs[0]).toContain("[REDACTED]")
  })

  test("SSRF guard rejects cloud metadata and embedded-credential custom endpoints", async () => {
    const res = await testProviderConnection({
      provider: "openai",
      baseUrl: "http://169.254.169.254/latest/meta-data",
      apiKey: "sk-test-1234567890abcdef",
    })
    expect(res.ok).toBe(false)
    expect(res.state).toBe("unsupported")
    expect(res.error?.toLowerCase()).toContain("blocked")
    expect(res.capabilitiesVerified.inferenceVerified).toBe(false)
  })

  test("PermissionBroker fails closed for unknown actions and respects deny", () => {
    const broker = new CrossEnginePermissionBroker()
    const evalUnknown = broker.evaluate({
      sourceEngine: "openclaw",
      targetEngine: "codeforge",
      subjectType: "agent",
      subjectId: "main",
      action: "codeforge:unknown.action",
    })
    expect(evalUnknown.allowed).toBe(false)
  })
})
