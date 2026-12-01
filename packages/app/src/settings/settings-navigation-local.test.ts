import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

describe("Local-First Settings Navigation", () => {
  it("does not include servers or pairing in settings navigation groups", () => {
    const file = readFileSync(path.join(import.meta.dir, "shell.tsx"), "utf-8")
    expect(file.includes('value: "servers"')).toBe(false)
    expect(file.includes('value: "pairing"')).toBe(false)
  })

  it("preserves core local-first settings tabs", () => {
    const file = readFileSync(path.join(import.meta.dir, "shell.tsx"), "utf-8")
    expect(file.includes('value: "general"')).toBe(true)
    expect(file.includes('value: "appearance"')).toBe(true)
    expect(file.includes('value: "providers"')).toBe(true)
    expect(file.includes('value: "models"')).toBe(true)
    expect(file.includes('value: "extensions"')).toBe(true)
    expect(file.includes('value: "projects"')).toBe(true)
    expect(file.includes('value: "about"')).toBe(true)
  })
})
