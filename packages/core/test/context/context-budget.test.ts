/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Token Budget Manager Tests
 */

import { describe, expect, it } from "bun:test"
import { ContextBudgetManager } from "../../src/context/assembly/context-budget.js"
import type { NormalizedModelCapabilities } from "../../src/routing/types.js"

describe("Phase 7.5 — ContextBudgetManager", () => {
  it("initializes with safe defaults when no model capabilities or config are supplied", () => {
    const manager = new ContextBudgetManager()
    expect(manager.modelContextWindow).toBe(8_192)
    // Clamped to 40% of context window (8192 * 0.4 = 3276) to protect context space
    expect(manager.reservedOutputTokens).toBe(3_276)
    expect(manager.safetyMarginPercent).toBe(0.15)
    // Window after output: 8192 - 3276 = 4916. Margin = 737. Net = 4179. 70% ceiling = 5734.
    expect(manager.maxContextTokens).toBe(4_179)
    expect(manager.remainingTokens).toBe(4_179)
    expect(manager.usedTokens).toBe(0)
    expect(manager.isConstrained).toBe(false)
  })

  it("calculates budget correctly for large context models (e.g. Claude 200k, GPT-4o 128k)", () => {
    const claudeCaps: Partial<NormalizedModelCapabilities> = {
      providerID: "anthropic" as any,
      modelID: "claude-3-5-sonnet" as any,
      name: "Claude 3.5 Sonnet",
      contextWindow: 200_000,
      maxOutputTokens: 8_192,
    }

    const manager = new ContextBudgetManager(claudeCaps)
    expect(manager.modelContextWindow).toBe(200_000)
    expect(manager.reservedOutputTokens).toBe(8_192)
    // 200000 - 8192 = 191808. 15% margin = 28771. Net allowable = 163037.
    // 70% maxContextShare ceiling = 140000.
    // Result is min(140000, 163037) = 140000
    expect(manager.maxContextTokens).toBe(140_000)
    expect(manager.remainingTokens).toBe(140_000)
  })

  it("handles constrained models by enforcing minimum usable floor with warnings", () => {
    const tinyCaps: Partial<NormalizedModelCapabilities> = {
      providerID: "ollama" as any,
      modelID: "tiny-llama" as any,
      name: "Tiny Llama",
      contextWindow: 1_200,
      maxOutputTokens: 1_000,
    }

    const manager = new ContextBudgetManager(tinyCaps)
    expect(manager.isConstrained).toBe(true)
    expect(manager.maxContextTokens).toBeGreaterThanOrEqual(512)
    expect(manager.budgetWarnings.length).toBeGreaterThan(0)
  })

  it("tracks mandatory allocations and permits them even under pressure with warning", () => {
    const manager = new ContextBudgetManager(undefined, { contextWindow: 4_000 })
    expect(manager.allocateMandatory(500)).toBe(true)
    expect(manager.mandatoryTokens).toBe(500)
    expect(manager.remainingTokens).toBe(manager.maxContextTokens - 500)

    // Attempt an enormous mandatory allocation that exceeds the budget
    const excessive = manager.maxContextTokens + 1_000
    const fits = manager.allocateMandatory(excessive)
    expect(fits).toBe(false)
    expect(manager.budgetWarnings.some((w) => w.includes("exceeded total context budget"))).toBe(true)
  })

  it("manages optional allocations and enforces strict budget boundaries", () => {
    const manager = new ContextBudgetManager(undefined, { contextWindow: 8_192 })
    const initialRemaining = manager.remainingTokens

    expect(manager.canFit(1_000)).toBe(true)
    expect(manager.allocateOptional(1_000)).toBe(true)
    expect(manager.optionalTokens).toBe(1_000)
    expect(manager.remainingTokens).toBe(initialRemaining - 1_000)

    // Try allocating more than remaining
    const huge = manager.remainingTokens + 500
    expect(manager.canFit(huge)).toBe(false)
    expect(manager.allocateOptional(huge)).toBe(false)

    // Release optional tokens
    manager.releaseOptional(500)
    expect(manager.optionalTokens).toBe(500)
    expect(manager.remainingTokens).toBe(initialRemaining - 500)
  })

  it("produces an accurate snapshot summary", () => {
    const manager = new ContextBudgetManager()
    manager.allocateMandatory(200)
    manager.allocateOptional(300)

    const snapshot = manager.toSnapshot()
    expect(snapshot.allocatedMandatoryTokens).toBe(200)
    expect(snapshot.allocatedOptionalTokens).toBe(300)
    expect(snapshot.usedTokens).toBe(500)
    expect(snapshot.remainingTokens).toBe(manager.maxContextTokens - 500)
    expect(snapshot.modelContextWindow).toBe(manager.modelContextWindow)
  })
})
