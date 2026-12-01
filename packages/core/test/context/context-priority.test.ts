/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Prioritization Tests
 */

import { describe, expect, it } from "bun:test"
import {
  BASE_SOURCE_PRIORITIES,
  calculateEffectivePriority,
  sortContextItems,
} from "../../src/context/assembly/context-priority.js"
import { createProvenance } from "../../src/context/assembly/context-provenance.js"
import type { ContextItem } from "../../src/context/assembly/types.js"

describe("Phase 7.5 — Context Prioritization & Role Affinities", () => {
  it("enforces baseline priority hierarchy across source types", () => {
    expect(BASE_SOURCE_PRIORITIES.system_instruction).toBeGreaterThan(BASE_SOURCE_PRIORITIES.task_instruction)
    expect(BASE_SOURCE_PRIORITIES.task_instruction).toBeGreaterThan(BASE_SOURCE_PRIORITIES.diagnostic_error)
    expect(BASE_SOURCE_PRIORITIES.diagnostic_error).toBeGreaterThan(BASE_SOURCE_PRIORITIES.active_file)
    expect(BASE_SOURCE_PRIORITIES.active_file).toBeGreaterThan(BASE_SOURCE_PRIORITIES.retrieved_file)
    expect(BASE_SOURCE_PRIORITIES.retrieved_file).toBeGreaterThan(BASE_SOURCE_PRIORITIES.architecture_decision)
    expect(BASE_SOURCE_PRIORITIES.architecture_decision).toBeGreaterThan(BASE_SOURCE_PRIORITIES.project_topology)
  })

  it("applies role affinity boosts for Architect role (topology, ADRs, dependencies)", () => {
    const topologyItem: Omit<ContextItem, "effectivePriority"> = {
      id: "top-1",
      sourceType: "project_topology",
      title: "Topology",
      content: "Languages: TS",
      basePriority: 400,
      estimatedTokens: 20,
      isMandatory: false,
      provenance: createProvenance("project_topology", "top-1"),
      dedupKey: "top-1",
      truncationStatus: "none",
    }

    const archPriority = calculateEffectivePriority(topologyItem, "architect")
    const devPriority = calculateEffectivePriority(topologyItem, "developer")

    // Architect role boosts topology (+150), whereas developer gets +0
    expect(archPriority).toBe(550)
    expect(devPriority).toBe(400)
    expect(archPriority).toBeGreaterThan(devPriority)
  })

  it("applies role affinity boosts for Developer role (exact symbols, retrieved files)", () => {
    const symbolItem: Omit<ContextItem, "effectivePriority"> = {
      id: "sym-1",
      sourceType: "exact_symbol",
      title: "UserService",
      content: "export class UserService {}",
      basePriority: 700,
      estimatedTokens: 30,
      isMandatory: false,
      provenance: createProvenance("exact_symbol", "sym-1"),
      dedupKey: "sym-1",
      truncationStatus: "none",
    }

    const devPriority = calculateEffectivePriority(symbolItem, "developer")
    const archPriority = calculateEffectivePriority(symbolItem, "architect")

    // Developer boosts exact symbol (+120), architect gets +0
    expect(devPriority).toBe(820)
    expect(archPriority).toBe(700)
  })

  it("applies role affinity boosts for Debugger role (diagnostic errors, reproduction tests)", () => {
    const errorItem: Omit<ContextItem, "effectivePriority"> = {
      id: "err-1",
      sourceType: "diagnostic_error",
      title: "TS2322 Type Mismatch",
      content: "Type string is not assignable to type number",
      basePriority: 800,
      estimatedTokens: 40,
      isMandatory: false,
      provenance: createProvenance("diagnostic_error", "err-1"),
      dedupKey: "err-1",
      truncationStatus: "none",
    }

    const debugPriority = calculateEffectivePriority(errorItem, "debugger")
    const archPriority = calculateEffectivePriority(errorItem, "architect")

    // Debugger gets +200, architect gets -100
    expect(debugPriority).toBe(899) // Clamped at 899 for non-mandatory
    expect(archPriority).toBe(700)
  })

  it("applies role affinity boosts for Tester role (related tests)", () => {
    const testItem: Omit<ContextItem, "effectivePriority"> = {
      id: "test-1",
      sourceType: "related_test",
      title: "Auth Service Tests",
      content: "describe('auth', () => {})",
      basePriority: 650,
      estimatedTokens: 50,
      isMandatory: false,
      provenance: createProvenance("related_test", "test-1"),
      dedupKey: "test-1",
      truncationStatus: "none",
    }

    const testerPriority = calculateEffectivePriority(testItem, "tester")
    const archPriority = calculateEffectivePriority(testItem, "architect")

    // Tester gets +200, architect gets +0
    expect(testerPriority).toBe(850)
    expect(archPriority).toBe(650)
  })

  it("incorporates retrieval relevance scores into priority calculation", () => {
    const baseItem: Omit<ContextItem, "effectivePriority"> = {
      id: "ret-1",
      sourceType: "retrieved_file",
      title: "Service Implementation",
      content: "export function run() {}",
      basePriority: 600,
      estimatedTokens: 25,
      isMandatory: false,
      relevanceScore: 0.9, // 90% relevance
      provenance: createProvenance("retrieved_file", "ret-1"),
      dedupKey: "ret-1",
      truncationStatus: "none",
    }

    const priorityWithScore = calculateEffectivePriority(baseItem, "developer")
    // Base 600 + developer boost 100 + relevance score (0.90 * 100 = 90) = 790
    expect(priorityWithScore).toBe(790)
  })

  it("enforces deterministic 6-level tie-breaking", () => {
    const itemA: ContextItem = {
      id: "item-b",
      sourceType: "retrieved_file",
      sourcePath: "src/b.ts",
      title: "Item B",
      content: "export const b = 2;",
      basePriority: 600,
      effectivePriority: 600,
      relevanceScore: 0.8,
      estimatedTokens: 30, // larger token count
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/b.ts"),
      dedupKey: "src/b.ts",
      truncationStatus: "none",
    }

    const itemB: ContextItem = {
      id: "item-a",
      sourceType: "retrieved_file",
      sourcePath: "src/a.ts",
      title: "Item A",
      content: "export const a = 1;",
      basePriority: 600,
      effectivePriority: 600,
      relevanceScore: 0.8,
      estimatedTokens: 15, // smaller token count preferred on exact tie
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/a.ts"),
      dedupKey: "src/a.ts",
      truncationStatus: "none",
    }

    const sorted = sortContextItems([itemA, itemB])
    // Item B has smaller tokens (15 vs 30), so it wins the tie-break
    expect(sorted[0].id).toBe("item-a")
  })
})
