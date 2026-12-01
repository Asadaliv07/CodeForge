import path from "node:path"
import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("persists OpenClaw grants, scope, expiration, and session links on a real file-backed SQLite DB", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-oc-filedb-")))
    const dbPath = path.join(tmp.path, "codeforge-phase9.sqlite")

    // Boot 1: write session-scoped grant + temporary grant + unified delegation
    yield* Effect.scoped(
      Effect.gen(function* () {
        const server1 = yield* serveRoutes({
          database: { path: dbPath },
          config: { directory: tmp.path },
          fs: { filewatcher: false },
          models: { fetch: false },
        })

        const gRes = yield* Effect.promise(() =>
          server1.fetch("http://openforge.local/api/openclaw/permissions/grant", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              subjectType: "agent",
              subjectId: "filedb-agent",
              action: "codeforge:file.write",
              decision: "allow",
              scope: "session",
              sessionId: "ses-filedb-1",
              expiresAt: Date.now() + 120_000,
              reason: "File DB persistence test",
            }),
          }),
        )
        expect(gRes.status).toBe(200)

        const dRes = yield* Effect.promise(() =>
          server1.fetch("http://openforge.local/api/openclaw/unified/delegate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              openclawSessionKey: "filedb:ses:1",
              openclawAgentId: "filedb-agent",
              workspaceDir: tmp.path,
              prompt: "Persist delegation to file DB",
            }),
          }),
        )
        expect(dRes.status).toBe(200)
      }),
    )

    // Boot 2: fresh server instance opening the SAME SQLite file
    yield* Effect.scoped(
      Effect.gen(function* () {
        const server2 = yield* serveRoutes({
          database: { path: dbPath },
          config: { directory: tmp.path },
          fs: { filewatcher: false },
          models: { fetch: false },
        })

        const permRes = yield* Effect.promise(() => server2.fetch("http://openforge.local/api/openclaw/permissions"))
        expect(permRes.status).toBe(200)
        const permBody: any = yield* Effect.promise(() => permRes.json())
        const hydrated = permBody.grants.find((g: any) => g.subjectId === "filedb-agent")
        expect(hydrated).toBeDefined()
        expect(hydrated.scope).toBe("session")
        expect(hydrated.sessionId).toBe("ses-filedb-1")

        const delRes = yield* Effect.promise(() =>
          server2.fetch("http://openforge.local/api/openclaw/unified/delegations"),
        )
        if (delRes.status !== 200) {
          throw new Error(`Expected 200, got ${delRes.status}: ${yield* Effect.promise(() => delRes.text())}`)
        }
        expect(delRes.status).toBe(200)
        const delBody: any = yield* Effect.promise(() => delRes.json())
        expect(delBody.sessions.some((s: any) => s.openclawSessionKey === "filedb:ses:1")).toBe(true)
      }),
    )
  }),
)
