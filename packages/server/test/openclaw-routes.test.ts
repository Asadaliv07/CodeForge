import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("serves OpenClaw dual-engine routes, permission sync, and unified delegation", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-openclaw-routes-")))
    const server = yield* serveRoutes({
      database: { path: ":memory:" },
      config: { directory: tmp.path },
      fs: { filewatcher: false },
      models: { fetch: false },
    })

    // 1. GET /api/openclaw/status
    const statusRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/status"))
    expect(statusRes.status).toBe(200)
    const statusBody: any = yield* Effect.promise(() => statusRes.json())
    expect(statusBody.protocolVersion).toBe(4)

    // 2. GET /api/openclaw/skills & /api/openclaw/plugins
    const skillsRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/skills"))
    expect(skillsRes.status).toBe(200)
    const skillsBody: any = yield* Effect.promise(() => skillsRes.json())
    expect(skillsBody.skills.length).toBeGreaterThan(10)

    const pluginsRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/plugins"))
    expect(pluginsRes.status).toBe(200)
    const pluginsBody: any = yield* Effect.promise(() => pluginsRes.json())
    expect(pluginsBody.plugins.length).toBeGreaterThan(50)

    // 3. Permission Center sync + grant + revoke
    const grantRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subjectType: "agent",
          subjectId: "main",
          action: "codeforge:delegate_coding",
          decision: "allow",
          reason: "Integration test grant",
        }),
      }),
    )
    expect(grantRes.status).toBe(200)
    const grantBody: any = yield* Effect.promise(() => grantRes.json())
    expect(grantBody.grant.decision).toBe("allow")

    // 4. Unified Mode coding delegation creates a real CodeForge Session in SQLite
    const delegateRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/unified/delegate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          openclawSessionKey: "telegram:555:main",
          openclawAgentId: "main",
          workspaceDir: tmp.path,
          prompt: "Create health check endpoint",
        }),
      }),
    )
    expect(delegateRes.status).toBe(200)
    const delegateBody: any = yield* Effect.promise(() => delegateRes.json())
    expect(delegateBody.status).toBe("completed")
    expect(delegateBody.codeforgeSessionId).toMatch(/^ses_/)

    // Verify the created CodeForge session actually exists in CodeForge's Session API
    const cfSessionRes = yield* Effect.promise(() =>
      server.fetch(`http://openforge.local/api/session/${delegateBody.codeforgeSessionId}?directory=${encodeURIComponent(tmp.path)}`),
    )
    expect(cfSessionRes.status).toBe(200)

    // 5. Memory search endpoint explicitly reports workspace-fallback when Gateway is offline
    const memRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/memory/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "test", agentId: "main" }),
      }),
    )
    expect(memRes.status).toBe(200)
    const memBody: any = yield* Effect.promise(() => memRes.json())
    expect(memBody.mode).toBe("workspace-fallback")

    // 6. Denied delegation under lockdown must NOT create an orphaned CodeForge session
    const lockdownRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lockdown: true }),
      }),
    )
    expect(lockdownRes.status).toBe(200)

    const deniedDelRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/unified/delegate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          openclawSessionKey: "telegram:denied:999",
          openclawAgentId: "main",
          workspaceDir: tmp.path,
          prompt: "Should be denied before session creation",
        }),
      }),
    )
    expect(deniedDelRes.status).toBe(200)
    const deniedDelBody: any = yield* Effect.promise(() => deniedDelRes.json())
    expect(deniedDelBody.status).toBe("denied")
    expect(deniedDelBody.codeforgeSessionId).toBe("")

    // Verify only the 1 earlier authorized session exists in tmp.path (no orphaned session created)
    const listSessionsRes = yield* Effect.promise(() =>
      server.fetch(`http://openforge.local/api/session?directory=${encodeURIComponent(tmp.path)}`),
    )
    expect(listSessionsRes.status).toBe(200)
    const listSessionsBody: any = yield* Effect.promise(() => listSessionsRes.json())
    expect(listSessionsBody.data.length).toBe(1)

    // Clear lockdown and revoke grant
    yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lockdown: false }),
      }),
    )
    const revokeRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: grantBody.grant.id }),
      }),
    )
    expect(revokeRes.status).toBe(200)
    const revokeBody: any = yield* Effect.promise(() => revokeRes.json())
    expect(revokeBody.revoked).toBe(true)

    // 7. Phase 5: Runtime detection, diagnostics, upstream status, and expiring grant persistence
    const detectRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/runtime/detect"))
    expect(detectRes.status).toBe(200)
    const detectBody: any = yield* Effect.promise(() => detectRes.json())
    expect(detectBody.upstreamPresent).toBe(true)

    const diagRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/diagnostics"))
    expect(diagRes.status).toBe(200)

    const upRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/upstream"))
    expect(upRes.status).toBe(200)
    const upBody: any = yield* Effect.promise(() => upRes.json())
    expect(upBody.workingTreeClean).toBe(true)

    const expGrantRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/grant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subjectType: "tool",
          subjectId: "browser",
          action: "openclaw:browser.use",
          decision: "allow",
          expiresAt: Date.now() + 60_000,
          reason: "Persisted expiry test",
        }),
      }),
    )
    expect(expGrantRes.status).toBe(200)
    const expGrantBody: any = yield* Effect.promise(() => expGrantRes.json())
    expect(typeof expGrantBody.grant.expiresAt).toBe("number")

    // 8. Phase 6: Install status, pending permissions create+resolve, and provider validation
    const instRes = yield* Effect.promise(() => server.fetch("http://openforge.local/api/openclaw/install/status"))
    expect(instRes.status).toBe(200)

    const pendCreateRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceEngine: "openclaw",
          targetEngine: "codeforge",
          subjectType: "agent",
          subjectId: "main",
          action: "codeforge:terminal.exec",
          reason: "Phase 6 route test",
        }),
      }),
    )
    expect(pendCreateRes.status).toBe(200)
    const pendCreateBody: any = yield* Effect.promise(() => pendCreateRes.json())

    const pendResolveRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/permissions/pending/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pendCreateBody.request.id, decision: "allow", scope: "once" }),
      }),
    )
    expect(pendResolveRes.status).toBe(200)

    const provTestRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "openai", apiKey: "" }),
      }),
    )
    expect(provTestRes.status).toBe(200)
    const provTestBody: any = yield* Effect.promise(() => provTestRes.json())
    expect(provTestBody.state).toBe("not_configured")

    // 9. Phase 7: SSRF check on provider/test + session-scoped grant persistence
    const ssrfRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/providers/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "openai-compatible",
          apiKey: "sk-test",
          baseUrl: "http://169.254.169.254/latest/meta-data",
        }),
      }),
    )
    expect(ssrfRes.status).toBe(200)
    const ssrfBody: any = yield* Effect.promise(() => ssrfRes.json())
    expect(ssrfBody.state).toBe("unsupported")

    // 10. Phase 8: Verify backup create -> preview -> restore -> delete cycle over HTTP
    const bkCreateRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/backup/create", { method: "POST" }),
    )
    expect(bkCreateRes.status).toBe(200)
    const bkCreateBody: any = yield* Effect.promise(() => bkCreateRes.json())
    const bkId = bkCreateBody.backup.id

    const bkPrevRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/backup/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bkId }),
      }),
    )
    expect(bkPrevRes.status).toBe(200)

    const bkRestRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/backup/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bkId }),
      }),
    )
    expect(bkRestRes.status).toBe(200)
    const bkRestBody: any = yield* Effect.promise(() => bkRestRes.json())
    expect(bkRestBody.restored).toBe(true)

    const bkDelRes = yield* Effect.promise(() =>
      server.fetch("http://openforge.local/api/openclaw/backup/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bkId }),
      }),
    )
    expect(bkDelRes.status).toBe(200)
  }),
)

