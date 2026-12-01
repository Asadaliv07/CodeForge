import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Global } from "./global.js"
import { runDiagnostics, type HealthReport } from "./health.js"

describe("Health Diagnostics Engine", () => {
  test("runs all subsystem diagnostics and generates report", async () => {
    const report = (await Effect.runPromise(
      runDiagnostics().pipe(Effect.provide(Layer.succeed(Global.Service, Global.make()))),
    )) as HealthReport

    expect(report).toBeDefined()
    expect(report.version).toBe("2.3.0")
    expect(["PASS", "WARN", "FAIL"]).toContain(report.status)
    expect(report.checks.length).toBeGreaterThanOrEqual(5)

    const checkIds = report.checks.map((c) => c.id)
    expect(checkIds).toContain("runtime.node")
    expect(checkIds).toContain("fs.directories")
    expect(checkIds).toContain("fs.diskSpace")
    expect(checkIds).toContain("storage.database")
    expect(checkIds).toContain("observability.redaction")

    expect(report.summary.total).toBe(report.checks.length)
    expect(report.summary.passed).toBeGreaterThanOrEqual(1)
  })
})
