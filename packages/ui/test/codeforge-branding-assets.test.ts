import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

describe("CodeForge UI Branding Assets", () => {
  const root = path.resolve(import.meta.dir, "..")

  it("defines 9-letter CodeForge vector paths in Wordmark", () => {
    const wordmarkSrc = readFileSync(path.join(root, "src/typography/wordmark/wordmark.tsx"), "utf-8")
    expect(wordmarkSrc).toContain("/* C */")
    expect(wordmarkSrc).toContain("/* O */")
    expect(wordmarkSrc).toContain("/* D */")
    expect(wordmarkSrc).toContain("/* E */")
    expect(wordmarkSrc).toContain("/* F */")
    expect(wordmarkSrc).not.toContain("/* P */")
    expect(wordmarkSrc).not.toContain("/* N */")
  })

  it("defines CodeForge logo mark and splash", () => {
    const logoSrc = readFileSync(path.join(root, "src/components/logo.tsx"), "utf-8")
    expect(logoSrc).toContain('data-slot="logo-logo-mark-c"')
    expect(logoSrc).not.toContain('data-slot="logo-logo-mark-o"')
  })
})
