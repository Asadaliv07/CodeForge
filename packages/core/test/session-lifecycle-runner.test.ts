import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { Message } from "@opencode/ai/effect"
import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/core/provider"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionSchema } from "../src/session/schema.js"
import {
  SessionLifecycle,
  PreStepDecision,
  RequestErrorDecision,
} from "../src/session/lifecycle/index.js"
import { SessionRunnerRetry } from "../src/session/runner/retry.js"
import { AIError, RateLimitError } from "@opencode/ai/effect"
import { toSessionError } from "../src/session/to-session-error.js"

describe("Session Lifecycle & Turn Integration", () => {
  const sessionID = SessionSchema.ID.make("ses_lifecycle_test")
  const agentID = Agent.ID.make("build")
  const modelRef = Model.Ref.make({ id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") })

  test("1. PreStepPipeline runs and enters by default with unmodified messages", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    const initialMessages = [Message.user("Hello world")]
    const decision = await Effect.runPromise(
      lifecycle.onPreStep({
        sessionID,
        turn: 1,
        step: 1,
        agent: agentID,
        model: modelRef,
        messages: initialMessages,
      }),
    )

    expect(decision._tag).toBe("Enter")
    if (decision._tag === "Enter") {
      expect(decision.messages).toEqual(initialMessages)
    }
  })

  test("2. PreStepPipeline hook can reject step, producing PreStepDecision.Reject", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    lifecycle.pipelines.preStep.register({
      id: "security-gate",
      priority: "system",
      run: (input) =>
        Effect.succeed(
          PreStepDecision.Reject({ reason: "Restricted command policy violation" }),
        ),
    })

    const decision = await Effect.runPromise(
      lifecycle.onPreStep({
        sessionID,
        turn: 1,
        step: 1,
        agent: agentID,
        model: modelRef,
        messages: [Message.user("rm -rf /")],
      }),
    )

    expect(decision._tag).toBe("Reject")
    if (decision._tag === "Reject") {
      expect(decision.reason).toBe("Restricted command policy violation")
    }
  })

  test("3. PreStepPipeline hook can enrich messages with synthetic instructions", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    lifecycle.pipelines.preStep.register({
      id: "instruction-enricher",
      priority: "internal",
      run: (input, next) => {
        const enriched = [
          ...input.messages,
          Message.user("[System Guard: Ensure all files are linted]"),
        ]
        return next({ ...input, messages: enriched })
      },
    })

    const decision = await Effect.runPromise(
      lifecycle.onPreStep({
        sessionID,
        turn: 1,
        step: 1,
        agent: agentID,
        model: modelRef,
        messages: [Message.user("Implement feature X")],
      }),
    )

    expect(decision._tag).toBe("Enter")
    if (decision._tag === "Enter") {
      expect(decision.messages.length).toBe(2)
      expect(decision.messages[1].content[0]).toMatchObject({ text: "[System Guard: Ensure all files are linted]" })
    }
  })

  test("4. RequestErrorPipeline intercepts retryable failure and advises delay", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    lifecycle.pipelines.requestError.register({
      id: "rate-limit-advisor",
      priority: "plugin",
      run: (input) =>
        Effect.succeed(
          RequestErrorDecision.Retry({ delayMillis: 5000 }),
        ),
    })

    const rateLimitCause = new AIError({
      reason: new RateLimitError({ message: "429 Too Many Requests" }),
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
      expect(decision.delay).toBe(5000)
    }
  })

  test("5. TurnStoppingPipeline runs before going idle", async () => {
    const lifecycle = Effect.runSync(
      Effect.gen(function* () {
        return yield* SessionLifecycle.Service
      }).pipe(Effect.provide(SessionLifecycle.layer)),
    )

    let stoppingHookRan = false
    lifecycle.pipelines.turnStopping.register({
      id: "autonomous-evaluator",
      priority: "internal",
      run: (input, next) => {
        stoppingHookRan = true
        return next(input)
      },
    })

    await Effect.runPromise(
      lifecycle.onTurnStopping({ sessionID, turn: 1 }),
    )

    expect(stoppingHookRan).toBe(true)
  })

  test("6. Turn.Started and Turn.Ended schema contracts validate payload invariants", () => {
    const startedData = SessionEvent.Turn.Started.data.make({
      sessionID,
      turn: 1,
      started: 1700000000000,
      agent: agentID,
    })
    expect(SessionEvent.Turn.Started.type).toBe("session.turn.started")
    expect(startedData.turn).toBe(1)
    expect(startedData.started).toBe(1700000000000)

    const endedData = SessionEvent.Turn.Ended.data.make({
      sessionID,
      turn: 1,
      steps: 3,
      reason: "completed",
      durationMs: 4500,
    })
    expect(SessionEvent.Turn.Ended.type).toBe("session.turn.ended")
    expect(endedData.turn).toBe(1)
    expect(endedData.steps).toBe(3)
    expect(endedData.reason).toBe("completed")
    expect(endedData.durationMs).toBe(4500)
  })
})
