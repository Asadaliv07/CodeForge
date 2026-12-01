import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import os from "node:os"
import path from "node:path"
import fs from "node:fs/promises"
import { randomUUID } from "node:crypto"
import { WorkspaceTopology, layer as WorkspaceTopologyLayer } from "../../src/context/workspace-topology.js"
import { collectEnrichedProjectMetadata } from "../../src/intelligence/project-metadata.js"

describe("Phase 7.1 — WorkspaceTopology Effect Service & Intelligence Integration", () => {
  it("provides WorkspaceTopology.Service through Effect layer", async () => {
    const fixtureDir = path.join(os.tmpdir(), `openforge-svc-test-${randomUUID()}`)
    await fs.mkdir(path.join(fixtureDir, "src"), { recursive: true })
    await fs.writeFile(
      path.join(fixtureDir, "package.json"),
      JSON.stringify({ name: "effect-svc-test", version: "1.0.0" }),
    )
    await fs.writeFile(path.join(fixtureDir, "src/index.ts"), "export const a = 1;")

    try {
      const program = Effect.gen(function* () {
        const service = yield* WorkspaceTopology.Service
        const topology = yield* service.getTopology(fixtureDir)
        return topology
      }).pipe(Effect.provide(WorkspaceTopologyLayer))

      const result = await Effect.runPromise(program)

      expect(result.stats.primaryLanguage).toBe("TypeScript")
      expect(result.packages[0].name).toBe("effect-svc-test")
      expect(result.entryPoints.some((e) => e.path === "src/index.ts")).toBe(true)
    } finally {
      await fs.rm(fixtureDir, { recursive: true, force: true })
    }
  })

  it("enriches ProjectMetadata with full workspace topology via collectEnrichedProjectMetadata", async () => {
    const fixtureDir = path.join(os.tmpdir(), `openforge-meta-test-${randomUUID()}`)
    await fs.mkdir(path.join(fixtureDir, "src"), { recursive: true })
    await fs.writeFile(
      path.join(fixtureDir, "package.json"),
      JSON.stringify({
        name: "meta-enriched-test",
        version: "2.0.0",
        dependencies: { react: "^18.0.0" },
      }),
    )
    await fs.writeFile(path.join(fixtureDir, "src/index.ts"), "export const b = 2;")
    await fs.writeFile(path.join(fixtureDir, "tsconfig.json"), "{}")

    try {
      const enriched = await collectEnrichedProjectMetadata(fixtureDir)

      // Base ProjectMetadata properties
      expect(enriched.name).toBe("meta-enriched-test")
      expect(enriched.frameworks).toContain("React")
      expect(enriched.languages.some((l) => l.name === "TypeScript")).toBe(true)

      // Enriched topology property
      expect(enriched.topology).toBeDefined()
      expect(enriched.topology.root.isMonorepo).toBe(false)
      expect(enriched.topology.stats.totalFilesScanned).toBeGreaterThanOrEqual(3)
      expect(enriched.topology.entryPoints.some((e) => e.path === "src/index.ts")).toBe(true)
    } finally {
      await fs.rm(fixtureDir, { recursive: true, force: true })
    }
  })
})
