import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("Phase 16 automation routes validate schemas and return safe 503 when Gateway is stopped", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-p16-routes-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    expect((yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/automation"))).status).toBe(503)
    expect((yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/automation/job-1"))).status).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/automation", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name: "Daily Audit",
              scheduleKind: "cron",
              schedule: "0 9 * * *",
              tz: "UTC",
              prompt: "Check status",
              agentId: "main",
            }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/automation/update", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: "job-1", name: "Daily Audit 2", enabled: false }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/automation/runs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: "job-1", limit: 25 }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/automation/ack-failure", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jobId: "job-1", failedAtMs: Date.now() }),
          }),
        )
      ).status,
    ).toBe(503)
  }),
)

