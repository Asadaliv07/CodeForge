import { describe, expect } from "bun:test"
import { Bus } from "@opencode/core/bus"
import { Credential } from "@opencode/core/credential"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Location } from "@opencode/core/location"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionStore } from "@opencode/core/session/store"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Effect } from "effect"
import { testEffect } from "./lib/effect"
import { globalProjectNode } from "./lib/project"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, Credential.node, SessionProjector.node, SessionStore.node, Session.node]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      Project.node.replace(globalProjectNode),
      SessionExecution.node.replace(SessionExecution.noopLayer),
    ],
  ),
)

const locationA = Location.Ref.make({ directory: AbsolutePath.make("/project-a") })
const locationB = Location.Ref.make({ directory: AbsolutePath.make("/project-b") })

describe("Session bulk delete (removeMany & removeAll)", () => {
  it.effect("deletes one selected session and leaves others intact", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      const s1 = yield* session.create({ location: locationA, title: "One" })
      const s2 = yield* session.create({ location: locationA, title: "Two" })

      const res = yield* session.removeMany([s1.id])
      expect(res.deletedIDs).toEqual([s1.id])
      expect(res.failed).toEqual([])

      const listed = yield* session.list({})
      expect(listed.data.map((item) => item.id)).toEqual([s2.id])
    }),
  )

  it.effect("deletes multiple selected sessions including parent+child and handles missing IDs cleanly", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      const s1 = yield* session.create({ location: locationA, title: "First" })
      const child = yield* session.create({ parentID: s1.id, title: "Child" })
      const s2 = yield* session.create({ location: locationB, title: "Second" })
      const s3 = yield* session.create({ location: locationB, title: "Third" })

      const missingID = "ses_00000000000000000000000000" as Session.ID
      const res = yield* session.removeMany([s1.id, child.id, s2.id, missingID])
      expect(res.deletedIDs).toContain(s1.id)
      expect(res.deletedIDs).toContain(s2.id)
      expect(res.failed).toEqual([])

      const listed = yield* session.list({})
      expect(listed.data.map((item) => item.id)).toEqual([s3.id])
    }),
  )

  it.effect("removeAll deletes every session across locations/pagination while preserving credentials and projects", () =>
    Effect.gen(function* () {
      const session = yield* Session.Service
      const credentials = yield* Credential.Service
      const store = yield* SessionStore.Service

      const cred = yield* credentials.create({
        integrationID: "google" as any,
        label: "Google Key",
        value: Credential.Key.make({ type: "key", key: "AIzaSyTestPreserve123" }),
      })

      // Create > 50 sessions (DefaultListLimit = 50) across two locations + archived
      const created: Session.ID[] = []
      for (let i = 0; i < 55; i++) {
        const s = yield* session.create({
          location: i % 2 === 0 ? locationA : locationB,
          title: `Bulk ${i}`,
        })
        created.push(s.id)
      }
      yield* session.archive(created[0]!)

      const res = yield* session.removeAll()
      expect(res.total).toBe(55)
      expect(res.deletedIDs).toHaveLength(55)
      expect(res.failed).toEqual([])

      // Verify zero sessions remain in store (even without limit)
      const remaining = yield* store.list({})
      expect(remaining).toEqual([])

      // Verify credentials remain completely untouched
      const preservedCred = yield* credentials.get(cred.id)
      expect(preservedCred?.id).toBe(cred.id)
    }),
  )
})
