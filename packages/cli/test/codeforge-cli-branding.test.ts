import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

describe("CodeForge CLI Branding", () => {
  const root = path.resolve(import.meta.dir, "..")

  it("declares codeforge binary in package.json", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf-8"))
    expect(pkg.bin.codeforge).toBeDefined()
  })

  it("uses CodeForge in CLI description and command help", () => {
    const commandsSrc = readFileSync(path.join(root, "src/commands/commands.ts"), "utf-8")
    expect(commandsSrc).toContain('description: "CodeForge command line interface"')
    expect(commandsSrc).toContain("Directory to start CodeForge in")
    expect(commandsSrc).not.toContain('description: "OpenForge command line interface"')
  })
})
