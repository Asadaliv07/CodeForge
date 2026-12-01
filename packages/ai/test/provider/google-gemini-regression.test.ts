import { describe, expect, test } from "bun:test"
import { Effect, Option } from "effect"
import { Headers } from "effect/http"
import { ai, Message } from "../../src/effect.js"
import { Auth } from "../../src/route/auth.js"
import { apiKey as authApiKey } from "../../src/route/auth-options.js"
import { compileRequest } from "../../src/route/client.js"
import * as Google from "../../src/providers/google.js"
import { classifyProviderFailure } from "../../src/provider-error.js"

describe("Google Gemini provider regression", () => {
  /**
   * Verifies that Google.configure() trims whitespace/newlines from the apiKey
   * before it reaches the x-goog-api-key auth header.
   *
   * Tests both the exported normalizeGoogleApiKey helper (pure trimming) and
   * the full AuthOptions.apiKey → Auth.header pipeline that google.ts wires.
   */
  test("normalizes and trims apiKey before sending x-goog-api-key header", async () => {
    const rawKey = "  AIzaSyTestTrimmedKey1234567890  \n"
    const trimmedKey = "AIzaSyTestTrimmedKey1234567890"

    // 1. Verify that normalizeGoogleApiKey trims surrounding whitespace.
    const normalized = Google.normalizeGoogleApiKey({ apiKey: rawKey })
    expect("apiKey" in normalized && normalized.apiKey).toBe(trimmedKey)

    // 2. Verify the resulting auth definition sends the trimmed value as the
    //    x-goog-api-key header (mirrors the google.ts auth() pipeline).
    const authDef = authApiKey(normalized, ["GOOGLE_GENERATIVE_AI_API_KEY"], Auth.header("x-goog-api-key"))
    const headers = await Effect.runPromise(
      authDef.apply({ headers: Headers.empty, url: "https://generativelanguage.googleapis.com/test" }),
    )
    expect(Option.getOrUndefined(Headers.get(headers, "x-goog-api-key"))).toBe(trimmedKey)
  })

  /**
   * Verifies that Google.configure().model() uses the exact model ID in the
   * compiled request and that the multi-turn conversation history is preserved
   * with correct roles (user / model / user).
   */
  test("compiles multi-turn conversation with exact selected model ID and correct roles", async () => {
    const model = Google.configure({ apiKey: "AIzaSyTestKey1234567890" }).model("gemini-2.5-flash")

    const compiled = await Effect.runPromise(
      compileRequest(
        ai.request({
          model,
          messages: [
            Message.user("My favorite number is 4."),
            Message.assistant("Got it, 4."),
            Message.user("What is my favorite number?"),
          ],
        }),
      ),
    )

    // Model ID must be used verbatim — not silently remapped.
    expect(compiled.model.id).toBe("gemini-2.5-flash")
    // Three-turn history must be preserved with correct roles.
    expect(compiled.body.contents).toHaveLength(3)
    expect(compiled.body.contents[0].role).toBe("user")
    expect(compiled.body.contents[1].role).toBe("model")
    expect(compiled.body.contents[2].role).toBe("user")
  })

  test("classifies Google invalid API key (400 API_KEY_INVALID) as non-retryable AuthenticationError", () => {
    const rawBody = JSON.stringify({
      error: {
        code: 400,
        message: "API key not valid. Please pass a valid API key.",
        status: "INVALID_ARGUMENT",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "API_KEY_INVALID",
            domain: "googleapis.com",
          },
        ],
      },
    })
    const reason = classifyProviderFailure({
      message: "API key not valid. Please pass a valid API key.",
      status: 400,
      rawBody,
    })
    expect(reason._tag).toBe("Authentication")
  })

  test("classifies Google free-tier limit: 0 (429 RESOURCE_EXHAUSTED) as non-retryable QuotaExceeded", () => {
    const rawBody = JSON.stringify({
      error: {
        code: 429,
        message:
          "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_input_token_count, limit: 0, model: gemini-4-neon",
        status: "RESOURCE_EXHAUSTED",
      },
    })
    const reason = classifyProviderFailure({
      message: "You exceeded your current quota, please check your plan and billing details.",
      status: 429,
      rawBody,
    })
    expect(reason._tag).toBe("QuotaExceeded")
  })

  test("classifies Google 404 model not found as InvalidRequest", () => {
    const rawBody = JSON.stringify({
      error: {
        code: 404,
        message: "models/gemini-unknown-model is not found for API version v1beta",
        status: "NOT_FOUND",
      },
    })
    const reason = classifyProviderFailure({
      message: "models/gemini-unknown-model is not found for API version v1beta",
      status: 404,
      rawBody,
    })
    expect(reason._tag).toBe("InvalidRequest")
  })
})
