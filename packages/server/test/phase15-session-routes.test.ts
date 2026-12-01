import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("Phase 15 session lifecycle routes validate inputs and return 503 when Gateway is stopped", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-p15-routes-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    expect((yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/sessions"))).status).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/sessions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: "agent:main:p15-route-1", agentId: "main", label: "Route Test" }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/sessions/patch", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: "agent:main:p15-route-1", label: "Patched" }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/sessions/reset", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: "agent:main:p15-route-1", reason: "reset" }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/sessions/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: "agent:main:p15-route-1" }),
          }),
        )
      ).status,
    ).toBe(503)

    expect(
      (
        yield* Effect.promise(() =>
          server.fetch("http://openforge.local/api/openclaw/sessions/reconcile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ adoptUpstream: true }),
          }),
        )
      ).status,
    ).toBe(503)
  }),
)

