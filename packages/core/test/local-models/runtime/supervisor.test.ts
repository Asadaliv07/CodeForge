import { describe, expect, it } from "bun:test"
import { Effect, Layer } from "effect"
import { tmpdir } from "../../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../../src/database/database.js"
import * as LocalModelRegistry from "../../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../../src/local-models/runtime/supervisor.js"
import { ModelNotReadyError, ModelLoadError, EngineNotFoundError } from "../../../src/local-models/runtime/errors.js"

function makeTestEnvironment(dataDir: string, dbPath?: string, customEnginePath?: string) {
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: dataDir }))
  const dbLayer = Database.layer(dbPath ? { path: dbPath } : undefined).pipe(Layer.provide(globalLayer))
  const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
  const supLayer = supervisorLayer({
    discovery: customEnginePath ? { customPath: customEnginePath } : undefined,
    idleTimeoutMinutes: 5,
  }).pipe(Layer.provide(regLayer))

  return { regLayer, supLayer }
}

describe("LocalInferenceSupervisor (M3)", () => {
  it("initializes and reports initial runtime status cleanly", async () => {
    await using tmp = await tmpdir()
    const { supLayer } = makeTestEnvironment(tmp.path)

    const program = Effect.gen(function* () {
      const supervisor = yield* LocalInferenceSupervisor
      const report = yield* supervisor.getStatusReport()

      expect(report.engine).toBeDefined()
      expect(report.hardware).toBeDefined()
      expect(["stopped", "unavailable"]).toContain(report.status)
      expect(report.activeModelId).toBeUndefined()
      expect(report.activeModelPath).toBeUndefined()
      expect(report.port).toBeUndefined()
      expect(report.pid).toBeUndefined()
    })

    await Effect.runPromise(program.pipe(Effect.provide(supLayer)))
  })

  it("fails inference and generation with ModelNotReadyError when no model is loaded", async () => {
    await using tmp = await tmpdir()
    const { supLayer } = makeTestEnvironment(tmp.path)

    const program = Effect.gen(function* () {
      const supervisor = yield* LocalInferenceSupervisor

      let inferFailed = false
      yield* supervisor.infer({ prompt: "Hello" }).pipe(
        Effect.catch((err) => {
          if (err instanceof ModelNotReadyError) {
            inferFailed = true
          }
          return Effect.void
        }),
      )
      expect(inferFailed).toBe(true)

      let generateFailed = false
      yield* supervisor.generate({ prompt: "Hello" }).pipe(
        Effect.catch((err) => {
          if (err instanceof ModelNotReadyError) {
            generateFailed = true
          }
          return Effect.void
        }),
      )
      expect(generateFailed).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(supLayer)))
  })

  it("handles loading an unregistered model ID with not_found ModelLoadError", async () => {
    await using tmp = await tmpdir()
    const { supLayer } = makeTestEnvironment(tmp.path)

    const program = Effect.gen(function* () {
      const supervisor = yield* LocalInferenceSupervisor

      let errorReason = ""
      yield* supervisor.loadModel("non-existent-id").pipe(
        Effect.catch((err) => {
          if (err instanceof ModelLoadError) {
            errorReason = err.reason
          }
          return Effect.void
        }),
      )

      expect(errorReason).toBe("not_found")
    })

    await Effect.runPromise(program.pipe(Effect.provide(supLayer)))
  })

  it("handles invalid binary path with EngineNotFoundError", async () => {
    await using tmp = await tmpdir()
    const { supLayer } = makeTestEnvironment(tmp.path, undefined, "/non/existent/llama-server-binary")

    const program = Effect.gen(function* () {
      const supervisor = yield* LocalInferenceSupervisor
      const report = yield* supervisor.getStatusReport()
      expect(report.status).toBe("unavailable")
      expect(report.engine.available).toBe(false)

      let engineNotFound = false
      yield* supervisor.loadModel("any-model").pipe(
        Effect.catch((err) => {
          if (err instanceof EngineNotFoundError) {
            engineNotFound = true
          }
          return Effect.void
        }),
      )

      expect(engineNotFound).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(supLayer)))
  })

  it("unloading when already stopped succeeds as a safe no-op", async () => {
    await using tmp = await tmpdir()
    const { supLayer } = makeTestEnvironment(tmp.path)

    const program = Effect.gen(function* () {
      const supervisor = yield* LocalInferenceSupervisor
      yield* supervisor.unloadModel()
      const report = yield* supervisor.getStatusReport()
      expect(["stopped", "unavailable"]).toContain(report.status)
    })

    await Effect.runPromise(program.pipe(Effect.provide(supLayer)))
  })
})
