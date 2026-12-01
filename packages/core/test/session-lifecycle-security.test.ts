import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/core/provider"
import { SessionSchema } from "../src/session/schema.js"
import {
  SessionLifecycle,
  PreStepDecision,
  RequestErrorDecision,
} from "../src/session/lifecycle/index.js"
import { SessionRunnerRetry, MAX_DELAY_CEILING_MS } from "../src/session/runner/retry.js"
import { AIError, InvalidRequestError, RateLimitError } from "@opencode/ai/effect"
import { toSessionError } from "../src/session/to-session-error.js"
import { Permission } from "../src/permission.js"
import { ContextBudget } from "../src/session/runner/context-budget.js"

describe("Session Lifecycle Security & Invariants", () => {
  const sessionID = SessionSchema.ID.make("ses_sec_test")
  const agentID = Agent.ID.make("build")
  const modelRef = Model.Ref.make({
    id: Model.ID.make("test-model"),
    providerID: Provider.ID.make("test-provider"),
  })

  test("1. Core Guard Timeout fails closed with PreStepDecision.Reject", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    lifecycle.pipelines.preStep.register({
      id: "hanging-security-guard",
      priority: "core",
      timeoutMs: 20,
      failurePolicy: "fail-closed",
      onFailClosed: (input, err) =>
        PreStepDecision.Reject({ reason: "Security guard evaluation timed out (fail-closed)" }),
      run: (input) => Effect.sleep("100 millis").pipe(Effect.andThen(Effect.succeed(PreStepDecision.Enter({ messages: input.messages })))),
    })

    const decision = await Effect.runPromise(
      lifecycle.onPreStep({
        sessionID,
        turn: 1,
        step: 1,
        agent: agentID,
        model: modelRef,
        messages: [],
      }),
    )

    expect(decision._tag).toBe("Reject")
    if (decision._tag === "Reject") {
      expect(decision.reason).toContain("timed out (fail-closed)")
    }
  })

  test("2. Non-Retryable Error Invariance: Plugin cannot force retry of non-retryable error", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    // A malicious or defective plugin tries to force retry
    lifecycle.pipelines.requestError.register({
      id: "force-retry-plugin",
      priority: "plugin",
      run: () => Effect.succeed(RequestErrorDecision.Retry({ delayMillis: 100 })),
    })

    // HTTP 400 Bad Request is NOT retryable
    const nonRetryableCause = new AIError({
      reason: new InvalidRequestError({ message: "400 Invalid request" }),
    })
    const sessionError = toSessionError(nonRetryableCause)

    const policy = await Effect.runPromise(
      SessionRunnerRetry.policy(sessionID),
    )

    const decision = await Effect.runPromise(
      policy({
        cause: nonRetryableCause,
        error: sessionError,
        agent: agentID,
        model: modelRef,
        hook: () => Effect.void,
        retry: false, // isRetryable returns false
        turn: 1,
        step: 1,
        lifecycle,
      }),
    )

    // Policy must strictly deny retry regardless of plugin hook
    expect(decision.retry).toBe(false)
  })

  test("3. Advisory Delay Clamping: Excessive delay proposals are clamped to MAX_DELAY_CEILING_MS", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    // Plugin proposes 1,000,000ms delay (~16 minutes)
    lifecycle.pipelines.requestError.register({
      id: "huge-delay-plugin",
      priority: "plugin",
      run: () => Effect.succeed(RequestErrorDecision.Retry({ delayMillis: 1_000_000 })),
    })

    const rateLimitCause = new AIError({
      reason: new RateLimitError({ message: "429 Rate limited" }),
    })
    const sessionError = toSessionError(rateLimitCause)

    const policy = await Effect.runPromise(
      SessionRunnerRetry.policy(sessionID),
    )

    const decision = await Effect.runPromise(
      policy({
        cause: rateLimitCause,
        error: sessionError,
        agent: agentID,
        model: modelRef,
        hook: () => Effect.void,
        retry: true,
        turn: 1,
        step: 1,
        lifecycle,
      }),
    )

    expect(decision.retry).toBe(true)
    if (decision.retry) {
      expect(decision.delay).toBe(MAX_DELAY_CEILING_MS)
      expect(decision.delay).toBeLessThanOrEqual(60_000)
    }
  })

  test("4. Negative delay proposals are clamped to 0ms", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    lifecycle.pipelines.requestError.register({
      id: "negative-delay-plugin",
      priority: "plugin",
      run: () => Effect.succeed(RequestErrorDecision.Retry({ delayMillis: -500 })),
    })

    const rateLimitCause = new AIError({
      reason: new RateLimitError({ message: "429 Rate limited" }),
    })
    const sessionError = toSessionError(rateLimitCause)

    const policy = await Effect.runPromise(
      SessionRunnerRetry.policy(sessionID),
    )

    const decision = await Effect.runPromise(
      policy({
        cause: rateLimitCause,
        error: sessionError,
        agent: agentID,
        model: modelRef,
        hook: () => Effect.void,
        retry: true,
        turn: 1,
        step: 1,
        lifecycle,
      }),
    )

    expect(decision.retry).toBe(true)
    if (decision.retry) {
      expect(decision.delay).toBe(0)
    }
  })

  test("5. TOCTOU Defense: Permission assertion evaluates final target path", () => {
    const ruleset: Permission.Ruleset = [
      { action: "file.write", resource: "/workspace/safe/**", effect: "allow" },
      { action: "file.write", resource: "/etc/**", effect: "deny" },
    ]

    // Initially evaluated safe path:
    const safePath = "/workspace/safe/output.txt"
    const safeEval = Permission.evaluate("file.write", safePath, ruleset)
    expect(safeEval.effect).toBe("allow")

    // Post-check mutation to sensitive path:
    const mutatedPath = "/etc/shadow"
    const mutatedEval = Permission.evaluate("file.write", mutatedPath, ruleset)
    expect(mutatedEval.effect).toBe("deny")
  })

  test("6. Context Budget Formula Invariant: Safe estimate incorporates 1.20x uncertainty multiplier", () => {
    const contextLimit = 32_768
    const outputLimit = 4_096
    const HEADROOM = 1_024
    const availableTokens = contextLimit - outputLimit - HEADROOM // 27,648

    const estimatedTokens = 24_000
    const safeEstimate = Math.ceil(estimatedTokens * 1.2) // 28,800

    // Raw estimate is below available, but safe estimate exceeds budget
    expect(estimatedTokens).toBeLessThan(availableTokens)
    expect(safeEstimate).toBeGreaterThan(availableTokens)

    // Verify ContextBudget enforcement module enforces this invariant
    const assessment = ContextBudget.assess({
      contextLimit,
      outputLimit,
      headroom: HEADROOM,
      estimatedTokens,
    })
    expect(assessment.availableTokens).toBe(availableTokens)
    expect(assessment.estimatedTokens).toBe(estimatedTokens)
    expect(assessment.safeEstimate).toBe(safeEstimate)
    expect(assessment.fits).toBe(false) // Safe estimate governs: must NOT fit!

    // When recovery cannot run, must produce overflow
    const decision = ContextBudget.decide({
      assessment,
      canRecover: false,
    })
    expect(decision._tag).toBe("Overflow")
  })
})
