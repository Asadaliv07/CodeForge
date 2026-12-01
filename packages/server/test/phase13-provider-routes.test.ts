import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("Phase 13 provider auth & agent chat/model routes validate input and fail safely when Gateway is stopped", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-p13-routes-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    // Gateway is stopped by default in route tests -> must return 503 ServiceUnavailable, not 500
    const authRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/providers/auth"))
    expect(authRes.status).toBe(503)

    const setKeyRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/providers/auth/key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai", apiKey: "sk-test-never-leak-1234567890" }),
      }),
    )
    expect(setKeyRes.status).toBe(503)
    const setKeyText = yield* Effect.promise(() => setKeyRes.text())
    expect(setKeyText).not.toContain("sk-test-never-leak-1234567890")

    const logoutRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/providers/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai" }),
      }),
    )
    expect(logoutRes.status).toBe(503)

    const abortRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents/chat/abort", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionKey: "ses-1" }),
      }),
    )
    expect(abortRes.status).toBe(503)

    const historyRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents/chat/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionKey: "ses-1", limit: 20 }),
      }),
    )
    expect(historyRes.status).toBe(503)

    const modelRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/agents/model", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agentId: "main", model: "openai/gpt-4o" }),
      }),
    )
    expect(modelRes.status).toBe(503)

    // Existing /api/openclaw/providers/test SSRF guard still works
    const ssrfRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai",
          apiKey: "sk-test-1234567890abcdef",
          baseUrl: "http://169.254.169.254/latest/meta-data",
        }),
      }),
    )
    expect(ssrfRes.status).toBe(200)
    const ssrfBody: any = yield* Effect.promise(() => ssrfRes.json())
    expect(ssrfBody.ok).toBe(false)
    expect(ssrfBody.state).toBe("unsupported")
  }),
)

