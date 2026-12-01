import { describe, expect, it } from "bun:test"
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { migrateUserDataIfMissing } from "./user-data-migration"

describe("User Data Migration", () => {
  it("migrates existing data from legacy app directory if new directory is empty or missing", () => {
    const testRoot = path.join(tmpdir(), `migration-test-${Date.now()}`)
    const legacyDir = path.join(testRoot, "ai.openforge.desktop.dev")
    const newDir = path.join(testRoot, "ai.codeforge.desktop.dev")

    mkdirSync(legacyDir, { recursive: true })
    writeFileSync(path.join(legacyDir, "drafts.sqlite"), "sqlite-data-content")
    writeFileSync(path.join(legacyDir, "settings.json"), '{"theme":"dark"}')

    const migrated = migrateUserDataIfMissing(newDir, [legacyDir])
    expect(migrated).toBe(true)
    expect(existsSync(path.join(newDir, "drafts.sqlite"))).toBe(true)
    expect(readFileSync(path.join(newDir, "drafts.sqlite"), "utf-8")).toBe("sqlite-data-content")
    expect(existsSync(path.join(legacyDir, "drafts.sqlite"))).toBe(true) // Non-destructive!

    rmSync(testRoot, { recursive: true, force: true })
  })

  it("does not overwrite target if target already has user databases", () => {
    const testRoot = path.join(tmpdir(), `migration-existing-${Date.now()}`)
    const legacyDir = path.join(testRoot, "ai.openforge.desktop.dev")
    const newDir = path.join(testRoot, "ai.codeforge.desktop.dev")

    mkdirSync(legacyDir, { recursive: true })
    writeFileSync(path.join(legacyDir, "drafts.sqlite"), "old-content")

    mkdirSync(newDir, { recursive: true })
    writeFileSync(path.join(newDir, "drafts.sqlite"), "new-content")

    const migrated = migrateUserDataIfMissing(newDir, [legacyDir])
    expect(migrated).toBe(false)
    expect(readFileSync(path.join(newDir, "drafts.sqlite"), "utf-8")).toBe("new-content")

    rmSync(testRoot, { recursive: true, force: true })
  })
})
