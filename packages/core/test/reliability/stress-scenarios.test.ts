import { describe, expect, test } from "bun:test"
import { Duration, Effect, Fiber, Layer } from "effect"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database"
import { sql } from "drizzle-orm"
import { redactObject } from "@opencode/util/redact"

describe("Reliability Suite: System Stress & Concurrent Storms", () => {
  test("handles cancellation storm: 100 concurrent tasks interrupted simultaneously", async () => {
    let completedCount = 0
    let interruptedCount = 0

    const tasks = Array.from({ length: 100 }, (_, index) =>
      Effect.gen(function* () {
        yield* Effect.sleep(Duration.millis(50 + (index % 50)))
        completedCount++
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            interruptedCount++
          }),
        ),
      ),
    )

    // Launch all 100 fibers concurrently and interrupt them
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fibers = yield* Effect.forEach(tasks, (task) => Effect.forkScoped(task), {
            concurrency: "unbounded",
          })
          // Allow fibers to start their sleep schedules
          yield* Effect.sleep(Duration.millis(5))
          yield* Effect.forEach(fibers, (fiber) => Fiber.interrupt(fiber), {
            concurrency: "unbounded",
          })
        }),
      ),
    )

    expect(interruptedCount).toBeGreaterThanOrEqual(95)
    expect(completedCount + interruptedCount).toBe(100)
  })

  test("sustains rapid sequential SQLite transaction cycles without deadlocks", async () => {
    const totalTransactions = 200

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Database.Service

        for (let i = 0; i < totalTransactions; i++) {
          yield* db.run(sql`SELECT 1`)
        }
      }).pipe(
        Effect.provide(Database.layer({ path: ":memory:" })),
        Effect.provide(Layer.succeed(Global.Service, Global.make())),
      ),
    )
  })

  test("maintains heap stability under 10,000 secret redaction calls", () => {
    const initialHeap = process.memoryUsage().heapUsed

    const testPayload = {
      model: "gpt-4o",
      apiKey: "sk-proj-1234567890abcdef1234567890",
      auth: "Bearer eyJhbGciOi...",
      prompt: "Fix bug in authentication module with token github_pat_11ABCD_12345",
      nested: {
        pass: "password123",
        url: "https://user:pass@openforge.ai/api?key=AIzaSyA1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q",
      },
    }

    for (let i = 0; i < 10000; i++) {
      redactObject(testPayload)
    }

    const finalHeap = process.memoryUsage().heapUsed
    const growthMB = (finalHeap - initialHeap) / (1024 * 1024)

    // Heap growth should remain bounded under 20MB after 10,000 cycles
    expect(growthMB).toBeLessThan(20)
  })
})
