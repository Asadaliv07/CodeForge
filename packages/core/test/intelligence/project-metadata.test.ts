import path from "node:path"
import { describe, expect, it, beforeEach } from "bun:test"
import { collectProjectMetadata, clearProjectMetadataCache } from "../../src/intelligence/project-metadata.js"

describe("OpenForge Project Metadata Collector", () => {
  const productRoot = path.resolve(__dirname, "../../../../")
  const coreRoot = path.resolve(__dirname, "../../")

  beforeEach(() => {
    clearProjectMetadataCache()
  })

  it("collects metadata for our-product workspace root", async () => {
    const meta = await collectProjectMetadata(productRoot)

    expect(meta.name).toBe("opencode")
    expect(meta.rootPath).toBe(productRoot)
    expect(meta.packageManagers).toContain("bun")
    expect(meta.configFiles).toContain("package.json")
    expect(meta.configFiles).toContain("tsconfig.json")
    expect(meta.configFiles).toContain("turbo.json")
    expect(meta.documentationFiles).toContain("README.md")

    const tsLang = meta.languages.find((l) => l.name === "TypeScript")
    expect(tsLang).toBeDefined()
  })

  it("collects metadata for packages/core", async () => {
    const meta = await collectProjectMetadata(coreRoot)

    expect(meta.name).toBe("@opencode/core")
    expect(meta.configFiles).toContain("package.json")
    expect(meta.configFiles).toContain("tsconfig.json")
    expect(meta.dependencies["effect"]).toBeDefined()
  })

  it("serves repeated requests from in-memory cache", async () => {
    const first = await collectProjectMetadata(productRoot)
    const second = await collectProjectMetadata(productRoot)

    expect(first.collectedAt).toBe(second.collectedAt)
    expect(first).toBe(second)
  })

  it("refreshes metadata when cache is explicitly cleared", async () => {
    const first = await collectProjectMetadata(productRoot)
    clearProjectMetadataCache(productRoot)
    const second = await collectProjectMetadata(productRoot)

    expect(second.collectedAt).toBeGreaterThanOrEqual(first.collectedAt)
  })
})
