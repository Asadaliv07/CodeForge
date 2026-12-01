import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

describe("Models Zero-State and Polish", () => {
  it("provides helpful zero-state action to connect providers when no models are available", () => {
    const file = readFileSync(path.join(import.meta.dir, "models.tsx"), "utf-8")
    expect(file.includes("settings-models-empty") || file.includes("connect-provider")).toBe(true)
  })

  it("does not prioritize Console or OpenCode hosted models", () => {
    const file = readFileSync(path.join(import.meta.dir, "models.tsx"), "utf-8")
    expect(file.includes("CONSOLE_GROUP_KEY")).toBe(false)
  })
})
