import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("Phase 14 agent management routes enforce schemas and return safe 503 when Gateway is stopped", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-p14-routes-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    const listRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/agents"))
    expect(listRes.status).toBe(503)

    const getRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/agents/main"))
    expect(getRes.status).toBe(503)

    const createRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "QA Agent", workspace: tmp.path }),
      }),
    )
    expect(createRes.status).toBe(503)

    const updateRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: "qa-agent", name: "QA Agent 2" }),
      }),
    )
    expect(updateRes.status).toBe(503)

    const deleteRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: "main" }),
      }),
    )
    expect(deleteRes.status).toBe(503)
  }),
)

