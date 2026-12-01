/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Type Definitions
 */

import type { NormalizedModelCapabilities } from "../../routing/types.js"
import type { RetrievalResult } from "../retrieval/types.js"
import type { ProjectMetadata } from "../../intelligence/project-metadata.js"
import type { ProjectKnowledge } from "../../intelligence/project-knowledge.js"

// ============================================================================
// 1. CONTEXT SOURCES & ROLES
// ============================================================================

/**
 * Supported provenance types for context items ingested into the assembly pipeline.
 */
export type ContextSourceType =
  | "system_instruction" // Top-level system/agent identity instructions
  | "agent_instruction" // Specialized role-specific instructions
  | "user_request" // Explicit user request / initial prompt
  | "task_instruction" // Specific delegated task description / plan
  | "project_topology" // Workspace structure, languages, frameworks
  | "project_convention" // Coding conventions, linter rules, naming patterns
  | "architecture_decision" // Architectural decision records (ADRs)
  | "retrieved_file" // Source code retrieved via OCIE hybrid retrieval
  | "symbol_definition" // AST-extracted symbol declarations
  | "exact_symbol" // Specific requested symbol
  | "import_export_relation" // Module import/export graph edges
  | "dependency_graph" // Reverse dependencies, workspace package edges
  | "related_test" // Associated unit/integration test files
  | "active_file" // Currently focused / active editor file
  | "diagnostic_error" // Compiler error, stack trace, or test failure

/**
 * Standardized OpenForge agent roles.
 */
export type AgentRole = "architect" | "developer" | "debugger" | "reviewer" | "tester"

/**
 * Truncation state of a context item.
 */
export type TruncationStatus =
  | "none" // Full item content preserved intact
  | "partial" // Content line-truncated with notice
  | "summarized" // Content collapsed to signature / high-level summary

// ============================================================================
// 2. CONTEXT ITEM & PROVENANCE
// ============================================================================

/**
 * Detailed provenance information identifying where a context item originated.
 */
export interface ContextProvenance {
  /** Source classification */
  readonly sourceType: ContextSourceType
  /** Specific identifier (e.g. file path, symbol ID, ADR ID, error code) */
  readonly sourceIdentifier: string
  /** Origin channel if sourced from retrieval */
  readonly originChannel?: "lexical" | "symbol" | "structural" | "system" | "workspace" | "knowledge" | "direct"
  /** Retrieval relevance score if applicable (0.0 to 1.0+) */
  readonly relevanceScore?: number
  /** Specific query terms that matched */
  readonly matchedTerms?: readonly string[]
  /** Source line range if applicable */
  readonly lineRange?: { readonly start: number; readonly end: number }
  /** Epoch timestamp when provenance was recorded */
  readonly timestamp: number
}

/**
 * Strongly typed context item evaluated and budgeted by the assembly pipeline.
 */
export interface ContextItem {
  /** Stable unique identifier */
  readonly id: string
  /** Source classification */
  readonly sourceType: ContextSourceType
  /** Source file path relative to workspace root (if applicable) */
  readonly sourcePath?: string
  /** Descriptive human-readable title */
  readonly title: string
  /** Sanitized text or code content */
  readonly content: string
  /** Base priority score based on source type (0 to 1000) */
  readonly basePriority: number
  /** Dynamic effective priority after role adjustments and retrieval boosts */
  readonly effectivePriority: number
  /** Relevance score (0.0 to 1.0+) if available */
  readonly relevanceScore?: number
  /** Estimated token count */
  readonly estimatedTokens: number
  /** Invariant flag: mandatory items cannot be omitted */
  readonly isMandatory: boolean
  /** Target agent roles that have affinity for this item */
  readonly targetRoles?: readonly AgentRole[]
  /** Provenance record */
  readonly provenance: ContextProvenance
  /** Deduplication key */
  readonly dedupKey: string
  /** Truncation state */
  readonly truncationStatus: TruncationStatus
  /** Optional metadata dictionary */
  readonly metadata?: Record<string, unknown>
}

// ============================================================================
// 3. TOKEN BUDGETING
// ============================================================================

/**
 * Configuration options for the Context Budget Manager.
 */
export interface BudgetConfig {
  /** Model total context window (defaults to model capability or 8,192) */
  readonly contextWindow?: number
  /** Output tokens reserved for model completion (default: 4,096) */
  readonly reservedOutputTokens?: number
  /** Safety headroom percentage to absorb estimation variance (default: 0.15 = 15%) */
  readonly safetyMarginPercent?: number
  /** Maximum fraction of context window allocatable to context (default: 0.70 = 70%) */
  readonly maxContextShare?: number
  /** Minimum output reservation floor (default: 1,024) */
  readonly minReservedOutputTokens?: number
}

/**
 * Realized token budget breakdown for an assembly run.
 */
export interface ContextBudget {
  /** Model total context window */
  readonly modelContextWindow: number
  /** Output tokens reserved for model response */
  readonly reservedOutputTokens: number
  /** Safety margin tokens reserved for estimation buffer */
  readonly safetyMarginTokens: number
  /** Safety headroom percentage */
  readonly safetyMarginPercent: number
  /** Net allowable token budget for assembled context */
  readonly maxContextTokens: number
  /** Tokens allocated to mandatory context items */
  readonly allocatedMandatoryTokens: number
  /** Tokens allocated to optional context items */
  readonly allocatedOptionalTokens: number
  /** Total tokens utilized by included items */
  readonly usedTokens: number
  /** Tokens remaining in context budget */
  readonly remainingTokens: number
  /** Whether the budget is critically constrained (< 2048 tokens net) */
  readonly isConstrained: boolean
  /** Whether mandatory items alone exceeded the total context budget */
  readonly isMandatoryOverflow: boolean
}

// ============================================================================
// 4. ASSEMBLY EXCLUSIONS & TRUNCATIONS
// ============================================================================

/**
 * Reason a candidate context item was excluded from final assembly.
 */
export type ExclusionReason =
  | "budget_exhausted" // Remaining tokens were insufficient
  | "duplicate" // Redundant duplicate of an already included item
  | "role_unrelated" // Below relevance threshold for the current agent role
  | "secret_redacted" // Excluded because it contained critical sensitive data
  | "file_excluded" // Located in an excluded or build directory
  | "oversized" // Single item exceeded allowable individual size limit

/**
 * Record of an item that was excluded from final assembly.
 */
export interface ExcludedContextItem {
  readonly item: ContextItem
  readonly reason: ExclusionReason
  readonly details?: string
}

/**
 * Record of an item that underwent partial truncation to satisfy budget constraints.
 */
export interface TruncatedItemRecord {
  readonly itemId: string
  readonly sourcePath?: string
  readonly originalTokens: number
  readonly truncatedTokens: number
  readonly omittedLines?: number
  readonly reason: string
}

// ============================================================================
// 5. ASSEMBLED PACKAGE & DIAGNOSTICS
// ============================================================================

/**
 * Runtime execution diagnostics for an assembly pipeline run.
 */
export interface AssemblyDiagnostics {
  readonly totalCandidates: number
  readonly deduplicatedCandidates: number
  readonly includedCount: number
  readonly excludedCount: number
  readonly truncatedCount: number
  readonly durationMs: number
  readonly warnings: readonly string[]
}

/**
 * Complete, inspectable context package generated by the assembly pipeline.
 */
export interface AssembledContextPackage {
  /** Final formatted context markdown ready for prompt injection */
  readonly formattedContext: string
  /** Total estimated tokens of the assembled context */
  readonly totalEstimatedTokens: number
  /** Realized token budget */
  readonly budget: ContextBudget
  /** Ordered list of items included in the final package */
  readonly itemsIncluded: readonly ContextItem[]
  /** Items that were considered but excluded */
  readonly itemsExcluded: readonly ExcludedContextItem[]
  /** Items that underwent partial truncation */
  readonly itemsTruncated: readonly TruncatedItemRecord[]
  /** Provenance trails for all included content */
  readonly provenanceTrail: readonly ContextProvenance[]
  /** Agent role for which context was tailored */
  readonly role: AgentRole
  /** Assembly diagnostics */
  readonly diagnostics: AssemblyDiagnostics
  /** Timestamp when package was created */
  readonly generatedAt: number
}

// ============================================================================
// 6. PIPELINE INPUT
// ============================================================================

/**
 * Delegated workflow task metadata (compatible with Phase 4/4.1 workflows).
 */
export interface AssemblyTaskInfo {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly assignedAgent: string
  readonly affectedFiles?: readonly string[]
  readonly dependencies?: readonly string[]
}

/**
 * Diagnostic error information for debugging tasks.
 */
export interface DiagnosticErrorInfo {
  readonly code?: string
  readonly message: string
  readonly file?: string
  readonly line?: number
  readonly stackTrace?: string
}

/**
 * Active focused file metadata.
 */
export interface ActiveFileInfo {
  readonly path: string
  readonly content?: string
  readonly cursorLine?: number
}

/**
 * Options controlling assembly behavior.
 */
export interface AssemblyOptions {
  /** Maximum number of optional items to include (default: 25) */
  readonly maxItems?: number
  /** Whether to permit graceful truncation of large items (default: true) */
  readonly allowTruncation?: boolean
  /** Whether to append machine-readable provenance footer to markdown (default: false) */
  readonly includeProvenanceFooter?: boolean
  /** Minimum priority score required for inclusion (default: 0) */
  readonly minPriorityThreshold?: number
  /** Source types strictly excluded from inclusion (hard exclusion) */
  readonly excludedSourceTypes?: readonly ContextSourceType[]
}

/**
 * Comprehensive input specification passed into the Context Assembly Pipeline.
 */
export interface AssemblyInput {
  /** Target OpenForge agent role */
  readonly role: AgentRole
  /** Explicit user prompt or goal */
  readonly userRequest: string
  /** Optional task specification if executing within a workflow */
  readonly task?: AssemblyTaskInfo
  /** Top-level system instructions */
  readonly systemInstructions?: string
  /** Model capabilities (from Phase 6 routing or catalog) */
  readonly modelCapabilities?: Partial<NormalizedModelCapabilities>
  /** Hybrid retrieval results from Phase 7.4 */
  readonly retrievalResult?: RetrievalResult
  /** Project metadata from Phase 7.1 topology */
  readonly projectMetadata?: Partial<ProjectMetadata>
  /** Project knowledge (ADRs, conventions) from Phase 3 */
  readonly projectKnowledge?: ProjectKnowledge
  /** Active / focused editor file */
  readonly activeFile?: ActiveFileInfo
  /** Compiler or runtime errors if executing diagnostic / debugging tasks */
  readonly diagnosticErrors?: readonly DiagnosticErrorInfo[]
  /** Direct custom context items to inject */
  readonly customItems?: readonly ContextItem[]
  /** Custom token budget configuration */
  readonly budgetConfig?: BudgetConfig
  /** Pipeline behavioral options */
  readonly options?: AssemblyOptions
}
