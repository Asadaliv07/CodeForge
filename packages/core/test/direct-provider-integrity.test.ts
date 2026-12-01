import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { decodeSnapshot } from "../src/models-dev.js"
import snapshotText from "../src/models-dev/snapshot.txt" with { type: "text" }

describe("Direct Provider Integrity", () => {
  const DIRECT_PROVIDERS = [
    "openai",
    "anthropic",
    "google",
    "openrouter",
    "deepseek",
    "groq",
    "cerebras",
    "togetherai",
    "fireworks-ai",
    "mistral",
    "nvidia",
  ]

  it("retains all standard direct cloud and local provider definitions", async () => {
    const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
    const providerIDs = new Set(snapshots.map((s) => s.info.id as string))
    for (const provider of DIRECT_PROVIDERS) {
      expect(providerIDs.has(provider)).toBe(true)
    }
  })

  it("verifies direct providers have text input and output capabilities", async () => {
    const snapshots = await Effect.runPromise(decodeSnapshot(snapshotText))
    for (const provider of DIRECT_PROVIDERS) {
      const entry = snapshots.find((s) => s.info.id === provider)
      expect(entry).toBeDefined()
      expect(entry!.models.length).toBeGreaterThan(0)
      const textModel = entry!.models.find(
        (m) => m.capabilities.input.includes("text") && m.capabilities.output.includes("text"),
      )
      expect(textModel).toBeDefined()
    }
  })
})
