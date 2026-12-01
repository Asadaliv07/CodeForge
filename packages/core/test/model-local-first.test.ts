import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { decodeSnapshot } from "../src/models-dev.js"
import snapshotText from "../src/models-dev/snapshot.txt" with { type: "text" }

describe("Restored OpenCode & Direct Provider Catalog Integrity (Rule 8)", () => {
  it("normalizes catalog with restored opencode and opencode-go providers", async () => {
    const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
    const providerIDs = snapshots.map((s) => s.info.id as string)
    expect(providerIDs.includes("opencode")).toBe(true)
    expect(providerIDs.includes("opencode-go")).toBe(true)
  })

  it("retains opencode catalog models alongside direct providers", async () => {
    const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
    const opencodeProvider = snapshots.find((s) => (s.info.id as string) === "opencode")
    expect(opencodeProvider).toBeDefined()
    expect(opencodeProvider!.models.length).toBeGreaterThan(0)
  })

  it("retains major independent providers (openai, anthropic, google, openrouter)", async () => {
    const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
    const providerIDs = new Set(snapshots.map((s) => s.info.id as string))
    expect(providerIDs.has("openai")).toBe(true)
    expect(providerIDs.has("anthropic")).toBe(true)
    expect(providerIDs.has("google")).toBe(true)
    expect(providerIDs.has("openrouter")).toBe(true)
  })
})
