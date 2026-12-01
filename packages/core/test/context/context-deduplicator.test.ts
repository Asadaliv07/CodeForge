/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Deduplication Tests
 */

import { describe, expect, it } from "bun:test"
import { ContextDeduplicator } from "../../src/context/assembly/context-deduplicator.js"
import { createProvenance } from "../../src/context/assembly/context-provenance.js"
import type { ContextItem } from "../../src/context/assembly/types.js"

describe("Phase 7.5 — ContextDeduplicator", () => {
  const deduplicator = new ContextDeduplicator()

  it("deduplicates items with identical dedupKey, keeping the first occurrence", () => {
    const item1: ContextItem = {
      id: "item-1",
      sourceType: "retrieved_file",
      sourcePath: "src/auth/service.ts",
      title: "Service File (Rank #1)",
      content: "export class UserService {}",
      basePriority: 700,
      effectivePriority: 750,
      estimatedTokens: 30,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/auth/service.ts"),
      dedupKey: "file:src/auth/service.ts",
      truncationStatus: "none",
    }

    const item2: ContextItem = {
      id: "item-2",
      sourceType: "retrieved_file",
      sourcePath: "src/auth/service.ts",
      title: "Service File (Rank #3 duplicate)",
      content: "export class UserService {}",
      basePriority: 600,
      effectivePriority: 620,
      estimatedTokens: 30,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/auth/service.ts"),
      dedupKey: "file:src/auth/service.ts",
      truncationStatus: "none",
    }

    const result = deduplicator.deduplicate([item1, item2])
    expect(result.uniqueItems.length).toBe(1)
    expect(result.uniqueItems[0].id).toBe("item-1")
    expect(result.excludedDuplicates.length).toBe(1)
    expect(result.excludedDuplicates[0].item.id).toBe("item-2")
    expect(result.excludedDuplicates[0].reason).toBe("duplicate")
  })

  it("drops sub-symbol items if the full source file is already included", () => {
    const fullFile: ContextItem = {
      id: "file-full",
      sourceType: "retrieved_file",
      sourcePath: "src/net/retry.ts",
      title: "Full Retry File",
      content: "export function retry() {}\nexport const MAX = 3;",
      basePriority: 700,
      effectivePriority: 750,
      estimatedTokens: 100,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/net/retry.ts"),
      dedupKey: "file:src/net/retry.ts",
      truncationStatus: "none",
      metadata: { isFullFile: true },
    }

    const subSymbol: ContextItem = {
      id: "symbol-retry",
      sourceType: "symbol_definition",
      sourcePath: "src/net/retry.ts",
      title: "Symbol: retry",
      content: "export function retry() {}",
      basePriority: 400,
      effectivePriority: 450,
      estimatedTokens: 25,
      isMandatory: false,
      provenance: createProvenance("symbol_definition", "retry"),
      dedupKey: "symbol:src/net/retry.ts#retry:function",
      truncationStatus: "none",
    }

    const result = deduplicator.deduplicate([fullFile, subSymbol])
    expect(result.uniqueItems.length).toBe(1)
    expect(result.uniqueItems[0].id).toBe("file-full")
    expect(result.excludedDuplicates.length).toBe(1)
    expect(result.excludedDuplicates[0].details).toContain("already included")
  })

  it("preserves distinct information from the same file when not a full file", () => {
    const symbolA: ContextItem = {
      id: "sym-a",
      sourceType: "symbol_definition",
      sourcePath: "src/db/utils.ts",
      title: "connectDb",
      content: "export function connectDb() {}",
      basePriority: 400,
      effectivePriority: 450,
      estimatedTokens: 20,
      isMandatory: false,
      provenance: createProvenance("symbol_definition", "connectDb"),
      dedupKey: "symbol:connectDb",
      truncationStatus: "none",
    }

    const symbolB: ContextItem = {
      id: "sym-b",
      sourceType: "symbol_definition",
      sourcePath: "src/db/utils.ts",
      title: "disconnectDb",
      content: "export function disconnectDb() {}",
      basePriority: 400,
      effectivePriority: 450,
      estimatedTokens: 20,
      isMandatory: false,
      provenance: createProvenance("symbol_definition", "disconnectDb"),
      dedupKey: "symbol:disconnectDb",
      truncationStatus: "none",
    }

    const result = deduplicator.deduplicate([symbolA, symbolB])
    expect(result.uniqueItems.length).toBe(2)
    expect(result.excludedDuplicates.length).toBe(0)
  })

  it("never excludes mandatory items", () => {
    const mandatory1: ContextItem = {
      id: "inst-1",
      sourceType: "system_instruction",
      title: "System Prompt",
      content: "You are an assistant",
      basePriority: 1000,
      effectivePriority: 1000,
      estimatedTokens: 15,
      isMandatory: true,
      provenance: createProvenance("system_instruction", "sys"),
      dedupKey: "instruction:system",
      truncationStatus: "none",
    }

    const result = deduplicator.deduplicate([mandatory1])
    expect(result.uniqueItems.length).toBe(1)
  })
})
