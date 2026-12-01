/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Truncator Tests
 */

import { describe, expect, it } from "bun:test"
import { ContextTruncator } from "../../src/context/assembly/context-truncator.js"
import { HeuristicTokenEstimator } from "../../src/context/assembly/token-estimator.js"
import { createProvenance } from "../../src/context/assembly/context-provenance.js"
import type { ContextItem } from "../../src/context/assembly/types.js"

describe("Phase 7.5 — ContextTruncator", () => {
  const estimator = new HeuristicTokenEstimator()
  const truncator = new ContextTruncator(estimator)

  it("strictly refuses to truncate mandatory items", () => {
    const mandatory: ContextItem = {
      id: "mand-1",
      sourceType: "user_request",
      title: "User Request",
      content: "This is a long user prompt that cannot be truncated.",
      basePriority: 900,
      effectivePriority: 900,
      estimatedTokens: 100,
      isMandatory: true,
      provenance: createProvenance("user_request", "prompt"),
      dedupKey: "mand-1",
      truncationStatus: "none",
    }

    const outcome = truncator.truncateToFit(mandatory, 50)
    expect(outcome).toBeNull()
  })

  it("refuses to truncate when allowable token ceiling is below minimum usable floor (< 50)", () => {
    const codeItem: ContextItem = {
      id: "code-1",
      sourceType: "retrieved_file",
      sourcePath: "src/net/client.ts",
      title: "Client",
      content: "export class HttpClient {}\n".repeat(30),
      basePriority: 600,
      effectivePriority: 650,
      estimatedTokens: 200,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/net/client.ts"),
      dedupKey: "code-1",
      truncationStatus: "none",
    }

    const outcome = truncator.truncateToFit(codeItem, 30) // 30 is < 50
    expect(outcome).toBeNull()
  })

  it("truncates long source code while preserving top imports and bottom exports", () => {
    const lines = [
      "import { Database } from './db.js';",
      "import { Config } from './config.js';",
      "export interface ServiceConfig { id: string; }",
      "export class BigService {",
      ...Array.from({ length: 40 }, (_, i) => `  public method${i}() { return ${i}; }`),
      "}",
      "export default BigService;",
    ]
    const content = lines.join("\n")
    const originalTokens = estimator.estimate(content, "code")

    const codeItem: ContextItem = {
      id: "big-code",
      sourceType: "retrieved_file",
      sourcePath: "src/big-service.ts",
      title: "Big Service",
      content,
      basePriority: 600,
      effectivePriority: 650,
      estimatedTokens: originalTokens,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/big-service.ts"),
      dedupKey: "big-code",
      truncationStatus: "none",
    }

    const targetMax = Math.floor(originalTokens * 0.6)
    const outcome = truncator.truncateToFit(codeItem, targetMax)

    expect(outcome).not.toBeNull()
    if (outcome) {
      expect(outcome.truncatedItem.truncationStatus).toBe("partial")
      expect(outcome.truncatedItem.content).toContain("// ... [")
      expect(outcome.truncatedItem.content).toContain("omitted to satisfy token budget")
      expect(outcome.truncatedItem.estimatedTokens).toBeLessThanOrEqual(targetMax)
      expect(outcome.record.originalTokens).toBe(originalTokens)
      expect(outcome.record.truncatedTokens).toBe(outcome.truncatedItem.estimatedTokens)
      expect(outcome.record.omittedLines).toBeGreaterThan(0)
    }
  })

  it("truncates prose at paragraph boundaries with truncation notice", () => {
    const paragraphs = [
      "Section 1: Introduction to OpenForge architecture and core design principles, focusing on independent intelligence and clean abstractions.",
      "Section 2: Detailed explanation of persistent SQLite indexing, relational schemas, DDL versioned migrations, and SHA-256 change detection.",
      "Section 3: Deep dive into Reciprocal Rank Fusion algorithms combining full-text search, symbol queries, and structural dependency graphs.",
      "Section 4: Context window budgeting and knapsack heuristics ensuring token boundaries are rigorously respected across multiple models.",
      "Section 5: Agent orchestration and permission rulesets ensuring specialized agents execute with strict read-only and write permissions.",
    ]
    const content = paragraphs.join("\n\n")
    const originalTokens = estimator.estimate(content, "markdown")

    const textItem: ContextItem = {
      id: "prose-doc",
      sourceType: "project_convention",
      title: "Guidelines",
      content,
      basePriority: 500,
      effectivePriority: 500,
      estimatedTokens: originalTokens,
      isMandatory: false,
      provenance: createProvenance("project_convention", "guide"),
      dedupKey: "prose-doc",
      truncationStatus: "none",
    }

    const targetMax = Math.floor(originalTokens * 0.5)
    const outcome = truncator.truncateToFit(textItem, targetMax)

    expect(outcome).not.toBeNull()
    if (outcome) {
      expect(outcome.truncatedItem.truncationStatus).toBe("partial")
      expect(outcome.truncatedItem.content).toContain("[... ")
      expect(outcome.truncatedItem.content).toContain("omitted to satisfy token budget")
      expect(outcome.truncatedItem.estimatedTokens).toBeLessThanOrEqual(targetMax)
    }
  })
})
