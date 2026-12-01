import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Global } from "@opencode/util/global"
import { Git } from "../src/git.js"
import { Location } from "../src/location.js"
import { AbsolutePath } from "../src/schema.js"
import { Snapshot } from "../src/snapshot.js"

describe("Snapshot safety against indefinite Working hangs", () => {
  test("skips snapshot capture when git worktree is the user home directory", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "snapshot-home-guard-"))
    let captureCalled = false

    try {
      const home = AbsolutePath.make(os.homedir())
      const mockGit = {
        repo: {
          discover: () =>
            Effect.succeed(
              new Git.Repository({
                worktree: home,
                gitDirectory: AbsolutePath.make(path.join(home, ".git")),
                commonDirectory: AbsolutePath.make(path.join(home, ".git")),
              }),
            ),
          create: () => Effect.die(new Error("should not create snapshot repo for home dir")),
        },
        tree: {
          capture: () => {
            captureCalled = true
            return Effect.succeed(Git.TreeID.make("0".repeat(40)))
          },
        },
      } as unknown as Git.Interface

      const layer = AppNodeBuilder.build(Snapshot.node, [
        Git.node.replace(Layer.succeed(Git.Service, mockGit)),
        Location.node.replace(Location.boundNode(Location.Ref.make({ directory: home }))),
        Global.node.replace(Global.layerWith({ data: tmp, config: path.join(tmp, "config") })),
      ])

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const snapshots = yield* Snapshot.Service
          return yield* snapshots.capture()
        }).pipe(Effect.scoped, Effect.provide(layer)),
      )

      expect(result).toBeUndefined()
      expect(captureCalled).toBe(false)
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})
