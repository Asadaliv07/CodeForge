/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Provenance Tracker
 *
 * Implements provenance tracking, transparent metadata recording, and formatters
 * that guarantee every context block can be traced back to its origin.
 */

import type { ContextItem, ContextProvenance, ContextSourceType } from "./types.js"

/**
 * Creates a normalized provenance record.
 */
export function createProvenance(
  sourceType: ContextSourceType,
  sourceIdentifier: string,
  options?: {
    readonly originChannel?: "lexical" | "symbol" | "structural" | "system" | "workspace" | "knowledge" | "direct"
    readonly relevanceScore?: number
    readonly matchedTerms?: readonly string[]
    readonly lineRange?: { readonly start: number; readonly end: number }
  },
): ContextProvenance {
  return {
    sourceType,
    sourceIdentifier,
    originChannel: options?.originChannel ?? "direct",
    relevanceScore: options?.relevanceScore,
    matchedTerms: options?.matchedTerms ? [...options.matchedTerms] : undefined,
    lineRange: options?.lineRange,
    timestamp: Date.now(),
  }
}

/**
 * Formats a clean human-readable provenance badge for context item headers.
 */
export function formatProvenanceBadge(item: ContextItem): string {
  const parts: string[] = []

  // Source Type badge
  switch (item.sourceType) {
    case "system_instruction":
    case "agent_instruction":
      parts.push("INSTRUCTION")
      break
    case "user_request":
    case "task_instruction":
      parts.push("TASK")
      break
    case "active_file":
      parts.push("ACTIVE FILE")
      break
    case "retrieved_file":
      parts.push("RETRIEVED SOURCE")
      break
    case "related_test":
      parts.push("TEST SUITE")
      break
    case "exact_symbol":
    case "symbol_definition":
      parts.push("SYMBOL")
      break
    case "architecture_decision":
      parts.push("ADR")
      break
    case "project_convention":
      parts.push("CONVENTION")
      break
    case "project_topology":
      parts.push("TOPOLOGY")
      break
    case "diagnostic_error":
      parts.push("DIAGNOSTIC")
      break
    default:
      parts.push("CONTEXT")
      break
  }

  // Tokens badge
  parts.push(`~${item.estimatedTokens} tokens`)

  // Relevance score badge if present
  if (typeof item.relevanceScore === "number" && item.relevanceScore > 0) {
    parts.push(`relevance: ${(item.relevanceScore * 100).toFixed(0)}%`)
  }

  // Truncation badge if partial
  if (item.truncationStatus === "partial") {
    parts.push("TRUNCATED")
  }

  return `[${parts.join(" | ")}]`
}

/**
 * Formats a comprehensive provenance audit trail table for debugging / inspection.
 */
export function formatProvenanceAuditTable(items: readonly ContextItem[]): string {
  const lines: string[] = []
  lines.push("| # | Type | Identifier / Path | Tokens | Priority | Relevance | Truncated |")
  lines.push("| :---: | :--- | :--- | :---: | :---: | :---: | :---: |")

  items.forEach((item, idx) => {
    const truncated = item.truncationStatus === "partial" ? "YES" : "NO"
    const rel = item.relevanceScore !== undefined ? `${(item.relevanceScore * 100).toFixed(0)}%` : "N/A"
    const pathOrId = item.sourcePath ?? item.provenance.sourceIdentifier
    lines.push(
      `| ${idx + 1} | ${item.sourceType} | \`${pathOrId}\` | ${item.estimatedTokens} | ${item.effectivePriority} | ${rel} | ${truncated} |`,
    )
  })

  return lines.join("\n")
}
