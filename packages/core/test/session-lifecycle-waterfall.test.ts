import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import {
  WaterfallPipeline,
  WaterfallMultipleNextError,
  WaterfallDuplicateIdError,
} from "../src/session/lifecycle/waterfall.js"

describe("WaterfallPipeline", () => {
  test("1. Pass-through execution with 0 hooks executes fallback correctly", async () => {
    const pipeline = new WaterfallPipeline<string, string>()
    const result = await Effect.runPromise(
      pipeline.execute("hello", (input) => Effect.succeed(`${input}-fallback`)),
    )
    expect(result).toBe("hello-fallback")
  })

  test("2. Deterministic priority ordering: system -> internal -> plugin -> fallback", async () => {
    const pipeline = new WaterfallPipeline<string, string>()
    const order: string[] = []

    pipeline.register({
      id: "plugin-hook",
      priority: "plugin",
      run: (input, next) => {
        order.push("plugin")
        return next(input)
      },
    })

    pipeline.register({
      id: "system-hook",
      priority: "system",
      run: (input, next) => {
        order.push("system")
        return next(input)
      },
    })

    pipeline.register({
      id: "internal-hook",
      priority: "internal",
      run: (input, next) => {
        order.push("internal")
        return next(input)
      },
    })

    const result = await Effect.runPromise(
      pipeline.execute("input", (input) => {
        order.push("fallback")
        return Effect.succeed(`${input}-done`)
      }),
    )

    expect(result).toBe("input-done")
    expect(order).toEqual(["system", "internal", "plugin", "fallback"])
  })

  test("3. Payload transformation chains through hooks and reaches fallback", async () => {
    const pipeline = new WaterfallPipeline<number, number>()

    pipeline.register({
      id: "h1",
      priority: 100,
      run: (input, next) => next(input + 10),
    })

    pipeline.register({
      id: "h2",
      priority: 200,
      run: (input, next) => next(input * 2),
    })

    const result = await Effect.runPromise(
      pipeline.execute(5, (input) => Effect.succeed(input + 3)),
    )

    // (5 + 10) = 15 -> 15 * 2 = 30 -> 30 + 3 = 33
    expect(result).toBe(33)
  })

  test("4. Early short-circuiting: Hook returns without next(), downstream hooks & fallback never run", async () => {
    const pipeline = new WaterfallPipeline<string, string>()
    let hook3Ran = false
    let fallbackRan = false

    pipeline.register({
      id: "h1",
      priority: 100,
      run: (input, next) => next(`${input}-h1`),
    })

    pipeline.register({
      id: "h2",
      priority: 200,
      run: (input) => Effect.succeed("short-circuit-exit"),
    })

    pipeline.register({
      id: "h3",
      priority: 300,
      run: (input, next) => {
        hook3Ran = true
        return next(input)
      },
    })

    const result = await Effect.runPromise(
      pipeline.execute("start", (input) => {
        fallbackRan = true
        return Effect.succeed("fallback")
      }),
    )

    expect(result).toBe("short-circuit-exit")
    expect(hook3Ran).toBe(false)
    expect(fallbackRan).toBe(false)
  })

  test("5. Multiple next() calls are rejected with WaterfallMultipleNextError", async () => {
    const pipeline = new WaterfallPipeline<string, string>()

    pipeline.register({
      id: "bad-hook",
      priority: "plugin",
      run: (input, next) =>
        Effect.gen(function* () {
          yield* next(input)
          return yield* next(input) // Second call
        }),
    })

    const run = Effect.runPromise(
      pipeline.execute("test", (input) => Effect.succeed("ok")),
    )

    await expect(run).rejects.toThrow(WaterfallMultipleNextError)
  })

  test("6. Synchronous exceptions are safely caught and propagated", async () => {
    const pipeline = new WaterfallPipeline<string, string>()

    pipeline.register({
      id: "throw-hook",
      priority: "system",
      failurePolicy: "fail-closed",
      run: () => {
        throw new Error("Synchronous boom!")
      },
    })

    const run = Effect.runPromise(
      pipeline.execute("test", (input) => Effect.succeed("ok")),
    )

    await expect(run).rejects.toThrow("Synchronous boom!")
  })

  test("7. Plugin hook failure with fail-safe policy is bypassed and pipeline proceeds", async () => {
    const pipeline = new WaterfallPipeline<string, string, Error>()

    pipeline.register({
      id: "failing-plugin",
      priority: "plugin",
      failurePolicy: "fail-safe",
      run: () => Effect.fail(new Error("Plugin failed")),
    })

    const result = await Effect.runPromise(
      pipeline.execute("safe-input", (input) => Effect.succeed(`${input}-fallback`)),
    )

    expect(result).toBe("safe-input-fallback")
  })

  test("8. Timeout enforcement: Fail-closed hook times out and triggers onFailClosed", async () => {
    const pipeline = new WaterfallPipeline<string, string>()

    pipeline.register({
      id: "hanging-security-hook",
      priority: "core",
      timeoutMs: 25,
      failurePolicy: "fail-closed",
      onFailClosed: (input, err) => `blocked-due-to-timeout:${input}`,
      run: () => Effect.sleep("100 millis").pipe(Effect.andThen(Effect.succeed("late"))),
    })

    const result = await Effect.runPromise(
      pipeline.execute("operation", (input) => Effect.succeed(`executed:${input}`)),
    )

    expect(result).toBe("blocked-due-to-timeout:operation")
  })

  test("9. Mid-flight unregistration does not corrupt iteration of active pipeline", async () => {
    const pipeline = new WaterfallPipeline<string, string>()
    let unregisterH2: (() => void) | undefined

    pipeline.register({
      id: "h1",
      priority: 100,
      run: (input, next) => {
        // Unregister h2 while h1 is executing
        unregisterH2?.()
        return next(`${input}-h1`)
      },
    })

    unregisterH2 = pipeline.register({
      id: "h2",
      priority: 200,
      run: (input, next) => next(`${input}-h2`),
    })

    pipeline.register({
      id: "h3",
      priority: 300,
      run: (input, next) => next(`${input}-h3`),
    })

    // Active execution snapshot includes all registered hooks at start of execute
    const result1 = await Effect.runPromise(
      pipeline.execute("run1", (input) => Effect.succeed(`${input}-end`)),
    )
    expect(result1).toBe("run1-h1-h2-h3-end")

    // Subsequent execution reflects unregistration
    const result2 = await Effect.runPromise(
      pipeline.execute("run2", (input) => Effect.succeed(`${input}-end`)),
    )
    expect(result2).toBe("run2-h1-h3-end")
  })

  test("10. Duplicate ID registration throws WaterfallDuplicateIdError", () => {
    const pipeline = new WaterfallPipeline<string, string>()

    pipeline.register({
      id: "unique-hook",
      priority: "plugin",
      run: (input, next) => next(input),
    })

    expect(() => {
      pipeline.register({
        id: "unique-hook",
        priority: "internal",
        run: (input, next) => next(input),
      })
    }).toThrow(WaterfallDuplicateIdError)
  })
})
