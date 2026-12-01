import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, beforeEach, afterEach } from "bun:test"
import {
  loadProjectKnowledge,
  saveProjectKnowledge,
  addTechnicalDecision,
  addCodingConvention,
  addKnowledgeNote,
  updateArchitectureSummary,
  queryKnowledge,
  stripSensitiveSecrets,
  createEmptyKnowledge,
} from "../../src/intelligence/project-knowledge.js"

describe("OpenForge Project Knowledge Foundation", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-knowledge-test-"))
  })

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch {}
  })

  it("returns clean empty knowledge when file does not exist", async () => {
    const knowledge = await loadProjectKnowledge(tempDir)
    expect(knowledge.version).toBe("1.0.0")
    expect(knowledge.decisions).toEqual([])
    expect(knowledge.conventions).toEqual([])
    expect(knowledge.notes).toEqual([])
  })

  it("persists and reloads project knowledge", async () => {
    const initial = createEmptyKnowledge("TestProject")
    await saveProjectKnowledge(tempDir, initial)

    const loaded = await loadProjectKnowledge(tempDir)
    expect(loaded.projectName).toBe("TestProject")
    expect(loaded.version).toBe("1.0.0")
  })

  it("records architectural decision records (ADRs)", async () => {
    const adr = await addTechnicalDecision(tempDir, {
      title: "Use Effect-TS for Core Architecture",
      status: "accepted",
      context: "Need type-safe dependency injection and robust error handling.",
      decision: "Adopt Effect-TS Layer and Service patterns across @opencode/core.",
      consequences: "Increased type safety and unified concurrency model.",
    })

    expect(adr.id).toBeDefined()
    expect(adr.title).toBe("Use Effect-TS for Core Architecture")

    const loaded = await loadProjectKnowledge(tempDir)
    expect(loaded.decisions).toHaveLength(1)
    expect(loaded.decisions[0].title).toBe("Use Effect-TS for Core Architecture")
  })

  it("records coding conventions", async () => {
    const convention = await addCodingConvention(tempDir, {
      category: "testing",
      rule: "Co-locate unit tests in test/ and use bun:test",
      description: "Keep test suites fast and isolated using native bun runner.",
      example: "import { describe, it, expect } from 'bun:test'",
    })

    expect(convention.id).toBeDefined()
    const loaded = await loadProjectKnowledge(tempDir)
    expect(loaded.conventions).toHaveLength(1)
    expect(loaded.conventions[0].rule).toContain("Co-locate unit tests")
  })

  it("records knowledge notes and queries across knowledge domains", async () => {
    await addKnowledgeNote(tempDir, {
      title: "Vite Bundling Details",
      content: "Web builds use Vite with Solid plugin.",
      tags: ["build", "vite", "solid"],
    })

    await addTechnicalDecision(tempDir, {
      title: "SolidJS for UI",
      status: "accepted",
      context: "Fine-grained reactivity without virtual DOM overhead.",
      decision: "Use SolidJS for desktop and web UI.",
      consequences: "Fast re-renders and low memory footprint.",
    })

    const loaded = await loadProjectKnowledge(tempDir)

    const solidQuery = queryKnowledge(loaded, "solid")
    expect(solidQuery.decisions).toHaveLength(1)
    expect(solidQuery.notes).toHaveLength(1)

    const viteQuery = queryKnowledge(loaded, "vite")
    expect(viteQuery.decisions).toHaveLength(0)
    expect(viteQuery.notes).toHaveLength(1)
  })

  it("updates architecture summary", async () => {
    await updateArchitectureSummary(tempDir, {
      title: "OpenForge Layered Architecture",
      overview: "Modular layered design: Core, UI, Desktop, Schema, CLI",
      components: [
        { name: "core", path: "packages/core", description: "Engine, services, and intelligence" },
        { name: "app", path: "packages/app", description: "SolidJS UI application" },
      ],
      updatedAt: Date.now(),
    })

    const loaded = await loadProjectKnowledge(tempDir)
    expect(loaded.architecture).toBeDefined()
    expect(loaded.architecture?.title).toBe("OpenForge Layered Architecture")
    expect(loaded.architecture?.components).toHaveLength(2)
  })

  describe("Security and Secret Redaction", () => {
    it("strips sensitive tokens and passwords from text", () => {
      const sensitive = "apiKey: sk-1234567890abcdef1234567890\npassword: superSecretPassword123"
      const cleaned = stripSensitiveSecrets(sensitive)

      expect(cleaned).not.toContain("sk-1234567890abcdef1234567890")
      expect(cleaned).toContain("[REDACTED")
    })

    it("automatically sanitizes knowledge before saving", async () => {
      await addKnowledgeNote(tempDir, {
        title: "Test Note with Secret",
        content: "My token is ghp_123456789012345678901234567890",
        tags: ["secret"],
      })

      const loaded = await loadProjectKnowledge(tempDir)
      expect(loaded.notes[0].content).not.toContain("ghp_123456789012345678901234567890")
      expect(loaded.notes[0].content).toContain("[REDACTED_SECRET]")
    })
  })
})
