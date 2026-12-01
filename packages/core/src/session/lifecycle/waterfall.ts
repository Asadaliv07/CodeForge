export * as SessionWaterfall from "./waterfall.js"

import { Cause, Duration, Effect, Option } from "effect"

export type WaterfallMiddleware<Input, Output, E = never> = (
  input: Input,
  next: (input: Input) => Effect.Effect<Output, E>,
) => Effect.Effect<Output, E>

export type HookPriority = "system" | "core" | "internal" | "plugin" | "observational" | number
export type FailurePolicy = "fail-closed" | "fail-safe" | "fail-open"

export interface RegisteredHook<Input, Output, E = never> {
  readonly id: string
  readonly priority: HookPriority
  readonly timeoutMs?: number
  readonly failurePolicy?: FailurePolicy
  readonly onFailClosed?: (input: Input, error: unknown) => Output
  readonly run: WaterfallMiddleware<Input, Output, E>
}

export class WaterfallMultipleNextError extends Error {
  readonly _tag = "WaterfallMultipleNextError"
  constructor(readonly hookId: string) {
    super(`Waterfall hook '${hookId}' called next() multiple times`)
    this.name = "WaterfallMultipleNextError"
  }
}

export class WaterfallDuplicateIdError extends Error {
  readonly _tag = "WaterfallDuplicateIdError"
  constructor(readonly hookId: string) {
    super(`Waterfall hook with id '${hookId}' is already registered`)
    this.name = "WaterfallDuplicateIdError"
  }
}

export class WaterfallTimeoutError extends Error {
  readonly _tag = "WaterfallTimeoutError"
  constructor(readonly hookId: string, readonly timeoutMs: number) {
    super(`Waterfall hook '${hookId}' timed out after ${timeoutMs}ms`)
    this.name = "WaterfallTimeoutError"
  }
}

export const priorityToNumber = (priority: HookPriority): number => {
  if (typeof priority === "number") return priority
  switch (priority) {
    case "core":
    case "system":
      return 100
    case "internal":
      return 200
    case "plugin":
      return 300
    case "observational":
      return 400
    default:
      return 300
  }
}

export class WaterfallPipeline<Input, Output, E = never> {
  private hooks: Array<RegisteredHook<Input, Output, E>> = []

  register(hook: RegisteredHook<Input, Output, E>): () => void {
    if (this.hooks.some((h) => h.id === hook.id)) {
      throw new WaterfallDuplicateIdError(hook.id)
    }
    this.hooks.push(hook)
    this.hooks.sort((a, b) => priorityToNumber(a.priority) - priorityToNumber(b.priority))
    return () => {
      this.hooks = this.hooks.filter((h) => h.id !== hook.id)
    }
  }

  get length(): number {
    return this.hooks.length
  }

  execute(
    initialInput: Input,
    fallback: (input: Input) => Effect.Effect<Output, E>,
  ): Effect.Effect<Output, E> {
    const activeHooks = this.hooks.slice()
    if (activeHooks.length === 0) {
      return fallback(initialInput)
    }

    const compose = (index: number): ((input: Input) => Effect.Effect<Output, E>) => {
      if (index >= activeHooks.length) {
        return fallback
      }
      const current = activeHooks[index]!
      const priorityNum = priorityToNumber(current.priority)
      const isFailClosed =
        current.failurePolicy === "fail-closed" ||
        (current.failurePolicy === undefined && priorityNum <= 100)
      const timeoutMs = current.timeoutMs ?? (priorityNum <= 100 ? 2000 : 5000)

      return (input: Input) =>
        Effect.gen(function* () {
          let nextCalled = false
          let nextResult: Output | undefined

          const singleNext = (nextInput: Input): Effect.Effect<Output, E> => {
            if (nextCalled) {
              return Effect.fail(new WaterfallMultipleNextError(current.id) as unknown as E)
            }
            nextCalled = true
            return compose(index + 1)(nextInput).pipe(
              Effect.tap((res) =>
                Effect.sync(() => {
                  nextResult = res
                }),
              ),
            ) as Effect.Effect<Output, E>
          }

          const runEffect: Effect.Effect<Output, E> = Effect.suspend(() => {
            try {
              return current.run(input, singleNext)
            } catch (syncEx) {
              return Effect.fail(syncEx as unknown as E)
            }
          })

          // Run with timeout bound
          const timedEffect = runEffect.pipe(
            Effect.timeoutOption(Duration.millis(timeoutMs)),
          )

          const outcome = yield* Effect.exit(timedEffect)

          if (outcome._tag === "Failure") {
            const error = outcome.cause
            const isMultipleNext = Cause.squash(error) instanceof WaterfallMultipleNextError
            if (isFailClosed || isMultipleNext) {
              if (current.onFailClosed && !isMultipleNext) {
                return current.onFailClosed(input, error)
              }
              return yield* Effect.failCause(error)
            } else {
              // Fail-safe or fail-open: if next was already called and succeeded, return that
              if (nextCalled && nextResult !== undefined) {
                return nextResult
              }
              // If next was not called, bypass and continue with singleNext(input)
              if (!nextCalled) {
                return yield* singleNext(input)
              }
              return yield* Effect.failCause(error)
            }
          }

          const optionResult = outcome.value
          if (Option.isNone(optionResult)) {
            // Timed out
            const timeoutError = new WaterfallTimeoutError(current.id, timeoutMs)
            if (isFailClosed) {
              if (current.onFailClosed) {
                return current.onFailClosed(input, timeoutError)
              }
              return yield* Effect.fail(timeoutError as unknown as E)
            } else {
              // Fail-safe / fail-open: bypass if next was not called
              if (nextCalled && nextResult !== undefined) {
                return nextResult
              }
              if (!nextCalled) {
                return yield* singleNext(input)
              }
              return yield* Effect.fail(timeoutError as unknown as E)
            }
          }

          return optionResult.value
        })
    }

    return compose(0)(initialInput)
  }
}
