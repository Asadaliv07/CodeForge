import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { AIError, AuthenticationError, InvalidRequestError, QuotaExceededError, HttpContext } from "@opencode/ai/effect"
import { Integration } from "../src/integration.js"
import { Credential } from "../src/credential.js"
import { Provider } from "../src/provider.js"
import { testProviderConnection } from "../src/provider-diagnostics.js"
import { toSessionError } from "../src/session/to-session-error.js"

describe("Gemini integration, diagnostics, and error sanitization", () => {
  test("toSessionError summarizes Google quota limit 0 and redacts secrets", () => {
    const err = new AIError({
      reason: new QuotaExceededError({
        message:
          "You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: gemini-4-neon",
        body: JSON.stringify({
          error: {
            code: 429,
            message: "Quota exceeded, key=AIzaSySuperSecretKeyValue1234567890",
            status: "RESOURCE_EXHAUSTED",
          },
        }),
        http: new HttpContext({
          url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse",
          status: 429,
          headers: {},
        }),
      }),
    })

    const sessionErr = toSessionError(err)
    expect(sessionErr.type).toBe("provider.quota")
    expect(sessionErr.message).toContain("gemini-4-neon")
    expect(sessionErr.message).toContain("free-tier limit is 0")
    expect(sessionErr.message).not.toContain("Quota exceeded for metric")
    expect(sessionErr.response?.body).not.toContain("AIzaSySuperSecretKeyValue1234567890")
    expect(sessionErr.response?.body).toContain("AIza[REDACTED]")
  })

  test("toSessionError summarizes Google invalid API key and model not found cleanly", () => {
    const authErr = new AIError({
      reason: new AuthenticationError({
        message: "API key not valid. Please pass a valid API key.",
        body: '{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}',
        http: new HttpContext({
          url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
          status: 400,
          headers: {},
        }),
      }),
    })
    expect(toSessionError(authErr)).toMatchObject({
      type: "provider.auth",
      status: 400,
    })
    expect(toSessionError(authErr).message).toContain("Gemini API authentication failed")

    const modelErr = new AIError({
      reason: new InvalidRequestError({
        message: "models/gemini-bad-id is not found for API version v1beta",
        http: new HttpContext({
          url: "https://generativelanguage.googleapis.com/v1beta/models/gemini-bad-id:streamGenerateContent?alt=sse",
          status: 404,
          headers: {},
        }),
      }),
    })
    expect(toSessionError(modelErr).type).toBe("provider.invalid-request")
    expect(toSessionError(modelErr).message).toContain("not available")

    const freeTierErr = new AIError({
      reason: new InvalidRequestError({
        message: "OpenCode 1.18.0 or newer is required to use the free tier",
      }),
    })
    const freeTierSessionErr = toSessionError(freeTierErr)
    expect(freeTierSessionErr.message).not.toContain("OpenCode")
    expect(freeTierSessionErr.message).toContain("Settings → Providers")
  })

  test("testProviderConnection verifies Google API key, model availability, and failure modes without leaking keys", async () => {
    const secretKey = "AIzaSySecretKeyForDiagnosticsTest12345"
    const mockIntegration = {
      get: (id: Integration.ID) =>
        Effect.succeed(
          id === "google"
            ? Integration.Info.make({
                id: Integration.ID.make("google"),
                name: "Google",
                methods: [{ type: "key" }],
                connections: [{ type: "credential", id: Credential.ID.make("cred_1"), label: "Google", method: "key" }],
              })
            : undefined,
        ),
      connection: {
        active: () =>
          Effect.succeed({
            type: "credential" as const,
            id: Credential.ID.make("cred_1"),
            label: "Google",
            method: "key" as const,
          }),
        resolve: () => Effect.succeed(Credential.Key.make({ type: "key", key: secretKey })),
        status: () => Effect.void,
      },
    } as unknown as Integration.Interface

    const mockProvider = {
      get: () => Effect.succeed({ id: Provider.ID.make("google"), name: "Google" } as any),
    } as unknown as Provider.Interface

    const run = (input: Parameters<typeof testProviderConnection>[0]) =>
      Effect.runPromise(
        testProviderConnection(input).pipe(
          Effect.provideService(Integration.Service, mockIntegration),
          Effect.provideService(Provider.Service, mockProvider),
        ),
      )

    // 1. Success with available model
    const okRes = await run({
      integrationID: Integration.ID.make("google"),
      modelID: "gemini-2.5-flash",
      fetchFn: (async (_url: string | URL | Request, init?: RequestInit) => {
        expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(secretKey)
        return new Response(
          JSON.stringify({
            models: [
              { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
              { name: "models/gemini-2.5-pro", supportedGenerationMethods: ["generateContent"] },
            ],
          }),
          { status: 200 },
        )
      }) as unknown as typeof fetch,
    })
    expect(okRes.ok).toBe(true)
    expect(okRes.status).toBe("connected")
    expect(okRes.steps.authentication.ok).toBe(true)
    expect(okRes.steps.modelAvailability.ok).toBe(true)
    expect(okRes.availableModels).toEqual(["gemini-2.5-flash", "gemini-2.5-pro"])

    // 2. Selected model unavailable (e.g. gemini-4-neon not returned by key)
    const unavailableRes = await run({
      integrationID: Integration.ID.make("google"),
      modelID: "gemini-4-neon",
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            models: [{ name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] }],
          }),
          { status: 200 },
        )) as unknown as typeof fetch,
    })
    expect(unavailableRes.ok).toBe(false)
    expect(unavailableRes.status).toBe("model_unavailable")
    expect(unavailableRes.steps.authentication.ok).toBe(true)
    expect(unavailableRes.steps.modelAvailability.ok).toBe(false)

    // 3. Invalid API key (400 API_KEY_INVALID) and secret redaction
    const authFailRes = await run({
      integrationID: Integration.ID.make("google"),
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: `API key not valid: ${secretKey}`,
              details: [{ reason: "API_KEY_INVALID" }],
            },
          }),
          { status: 400 },
        )) as unknown as typeof fetch,
    })
    expect(authFailRes.ok).toBe(false)
    expect(authFailRes.status).toBe("auth_failed")
    expect(JSON.stringify(authFailRes)).not.toContain(secretKey)

    // 4. Quota exhausted (429)
    const quotaRes = await run({
      integrationID: Integration.ID.make("google"),
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" },
          }),
          { status: 429 },
        )) as unknown as typeof fetch,
    })
    expect(quotaRes.ok).toBe(false)
    expect(quotaRes.status).toBe("quota_exhausted")

    // 5. Network failure
    const netRes = await run({
      integrationID: Integration.ID.make("google"),
      fetchFn: (async () => {
        throw new Error(`getaddrinfo ENOTFOUND generativelanguage.googleapis.com key=${secretKey}`)
      }) as unknown as typeof fetch,
    })
    expect(netRes.ok).toBe(false)
    expect(netRes.status).toBe("network_error")
    expect(JSON.stringify(netRes)).not.toContain(secretKey)
  })
})
