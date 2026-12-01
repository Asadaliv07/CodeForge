import { describe, expect, it } from "bun:test"
import { readFileSync, existsSync } from "node:fs"
import path from "node:path"

describe("CodeForge Legal Attribution & Notices", () => {
  const repoRoot = path.resolve(import.meta.dir, "../../..")

  it("contains compliant NOTICE.md acknowledging OpenCode origin", () => {
    expect(existsSync(path.join(repoRoot, "NOTICE.md"))).toBe(true)
    const notice = readFileSync(path.join(repoRoot, "NOTICE.md"), "utf-8")
    expect(notice).toContain("# CodeForge Attribution Notice")
    expect(notice).toContain(
      "CodeForge is an independent derivative work developed from the open-source **OpenCode** project",
    )
    expect(notice).toContain("https://github.com/anomalyco/opencode")
    expect(notice).toContain("MIT License")
  })

  it("presents CodeForge in README.md with link to NOTICE.md", () => {
    const readme = readFileSync(path.join(repoRoot, "README.md"), "utf-8")
    expect(readme).toContain("# CodeForge")
    expect(readme).toContain("Build. Understand. Ship.")
    expect(readme).toContain("NOTICE.md")
  })
})
