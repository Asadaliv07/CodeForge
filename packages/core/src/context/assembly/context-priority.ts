/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Context Prioritization
 *
 * Implements deterministic context item prioritization combining source taxonomy,
 * retrieval relevance scores, agent role affinities, and strict 6-level tie-breaking.
 */

import type { AgentRole, ContextItem, ContextSourceType } from "./types.js"

/**
 * Baseline priority scores for each context source type (0 - 1000).
 */
export const BASE_SOURCE_PRIORITIES: Record<ContextSourceType, number> = {
  system_instruction: 1000,
  agent_instruction: 950,
  user_request: 900,
  task_instruction: 850,
  diagnostic_error: 800,
  active_file: 750,
  exact_symbol: 700,
  related_test: 650,
  retrieved_file: 600,
  architecture_decision: 550,
  project_convention: 500,
  dependency_graph: 450,
  project_topology: 400,
  symbol_definition: 350,
  import_export_relation: 300,
}

/**
 * Role-specific priority adjustments based on agent responsibilities.
 */
export const ROLE_AFFINITY_ADJUSTMENTS: Record<AgentRole, Partial<Record<ContextSourceType, number>>> = {
  architect: {
    project_topology: 150,
    architecture_decision: 150,
    dependency_graph: 120,
    project_convention: 80,
    diagnostic_error: -100,
  },
  developer: {
    exact_symbol: 120,
    active_file: 100,
    retrieved_file: 100,
    related_test: 80,
    import_export_relation: 40,
  },
  debugger: {
    diagnostic_error: 200,
    related_test: 120,
    active_file: 100,
    exact_symbol: 80,
    project_topology: -50,
  },
  reviewer: {
    active_file: 120,
    related_test: 100,
    architecture_decision: 80,
    project_convention: 80,
    diagnostic_error: 50,
  },
  tester: {
    related_test: 200,
    exact_symbol: 100,
    active_file: 80,
    project_convention: 60,
  },
}

/**
 * Evaluates and assigns the effective priority for a context item.
 */
export function calculateEffectivePriority(item: Omit<ContextItem, "effectivePriority">, role: AgentRole): number {
  // 1. Mandatory items maintain the highest possible priority invariant
  if (item.isMandatory) {
    return Math.max(900, item.basePriority)
  }

  let priority = item.basePriority

  // 2. Role-specific affinity adjustment
  const roleAdjustments = ROLE_AFFINITY_ADJUSTMENTS[role]
  const adjustment = roleAdjustments?.[item.sourceType] ?? 0
  priority += adjustment

  // 3. Retrieval relevance score contribution (up to +100 points)
  if (typeof item.relevanceScore === "number" && !isNaN(item.relevanceScore)) {
    // Normalise retrieval score into a bounded 0-100 boost
    const scoreBoost = Math.round(Math.min(1.0, Math.max(0.0, item.relevanceScore)) * 100)
    priority += scoreBoost
  }

  // 4. Exact symbol / identifier boost (+50 points)
  if (item.metadata?.isExactMatch === true) {
    priority += 50
  }

  // 5. Active task target file boost (+60 points)
  if (item.metadata?.isTaskTargetFile === true) {
    priority += 60
  }

  // 6. Clamp priority to valid range [1, 999] for non-mandatory items
  return Math.min(899, Math.max(1, priority))
}

/**
 * Deterministically sorts context items using a strict 6-level cascade.
 */
export function sortContextItems(items: readonly ContextItem[]): ContextItem[] {
  return [...items].sort((a, b) => {
    // Level 1: Mandatory items precede all non-mandatory items
    if (a.isMandatory !== b.isMandatory) {
      return a.isMandatory ? -1 : 1
    }

    // Level 2: Effective priority score (descending)
    if (b.effectivePriority !== a.effectivePriority) {
      return b.effectivePriority - a.effectivePriority
    }

    // Level 3: Retrieval relevance score (descending)
    const aScore = a.relevanceScore ?? 0
    const bScore = b.relevanceScore ?? 0
    if (bScore !== aScore) {
      return bScore - aScore
    }

    // Level 4: Estimated token count (ascending)
    // Smaller items are preferred on an exact priority tie to maximize context diversity
    if (a.estimatedTokens !== b.estimatedTokens) {
      return a.estimatedTokens - b.estimatedTokens
    }

    // Level 5: Source path lexicographical order (ascending)
    const aPath = a.sourcePath ?? ""
    const bPath = b.sourcePath ?? ""
    const pathCompare = aPath.localeCompare(bPath)
    if (pathCompare !== 0) {
      return pathCompare
    }

    // Level 6: Item ID lexicographical order (ascending)
    return a.id.localeCompare(b.id)
  })
}
