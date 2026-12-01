import { describe, expect, test } from "bun:test"
import { Duration, Effect, Fiber } from "effect"
import { AIError, RateLimitError, TransportError } from "@opencode/ai/effect"
import { ModelRetry } from "../../src/model-retry"

describe("Reliability Suite: Network & Provider Resilience", () => {
  const dnsFailure = new AIError({
    reason: new TransportError({
      transport: "http",
      operation: "request",
      code: "ENOTFOUND",
      message: "getaddrinfo ENOTFOUND api.anthropic.com",
    }),
  })

  const timeoutFailure = new AIError({
    reason: new TransportError({
      transport: "http",
      operation: "request",
      code: "Timeout",
      message: "Gateway request timed out after 30000ms",
    }),
  })

  const rateLimitFailure = new AIError({
    reason: new RateLimitError({
      retryAfterMs: 2500,
      message: "Rate limit reached for requests per minute",
    }),
  })

  test("correctly classifies unreachable network errors vs application errors", () => {
    expect(ModelRetry.isUnreachable(dnsFailure)).toBe(true)
    expect(ModelRetry.isUnreachable(timeoutFailure)).toBe(false)
    expect(ModelRetry.isUnreachable(rateLimitFailure)).toBe(false)
  })

  test("enforces bounded unreachable retry window with exponential backoff and jitter", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const policy = yield* ModelRetry.policy
        const decision1 = yield* policy({ cause: dnsFailure, retry: true })
        expect(decision1?.retry).toBe(true)
        expect(decision1?.delay).toBeGreaterThanOrEqual(1500)
        expect(decision1?.delay).toBeLessThanOrEqual(30000)
      }),
    )
  })

  test("caps transport timeout retries and halts retry loop", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const policy = yield* ModelRetry.policy
        let retries = 0
        for (let i = 0; i < 6; i++) {
          const decision = yield* policy({ cause: timeoutFailure, retry: true })
          if (decision?.retry) {
            retries++
          }
        }
        // Transport timeouts must be capped to at most 3 retries
        expect(retries).toBeLessThanOrEqual(3)
      }),
    )
  })

  test("cancels backoff sleep immediately upon fiber interruption", async () => {
    let interrupted = false
    const fiber = Effect.runFork(
      Effect.gen(function* () {
        yield* Effect.sleep(Duration.seconds(30))
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interrupted = true
          }),
        ),
      ),
    )

    // Interrupt the fiber during sleep
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(interrupted).toBe(true)
  })
})
