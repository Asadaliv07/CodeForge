import { describe, expect, it } from "bun:test"
import { readFileSync, existsSync } from "node:fs"
import path from "node:path"

describe("Composer Local Dock Independence", () => {
  it("does not embed Go limit tray or free limit panel in composer dock", () => {
    const regionFile = path.resolve(import.meta.dir, "../../app/src/session/composer/region.tsx")
    if (existsSync(regionFile)) {
      const content = readFileSync(regionFile, "utf-8")
      expect(content.includes("<SessionGoLimitTray")).toBe(false)
      expect(content.includes("<SessionFreeLimitPanel")).toBe(false)
    }
  })
})
