/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Core Types
 */

import type { SymbolKind, SourceLocation } from "../symbols/types.js"

// ============================================================================
// 1. RETRIEVAL CHANNELS
// ============================================================================

/**
 * Independent retrieval channels contributing to candidate generation.
 */
export type RetrievalChannel = "lexical" | "symbol" | "structural"

// ============================================================================
// 2. QUERY PARSING TYPES
// ============================================================================

/**
 * Inferred intent of the query based on syntax, keywords, and patterns.
 */
export type QueryIntent =
  | "exact_symbol" // Query is an exact programming identifier (e.g. "UserService")
  | "path" // Query is a file path or directory (e.g. "src/auth/service.ts")
  | "error_message" // Query is a runtime error or diagnostic (e.g. "ENOENT", "TypeError")
  | "structural" // Query seeks tests, dependencies, or callers (e.g. "tests for auth")
  | "conceptual" // Natural language query (e.g. "Where is authentication handled?")
  | "general" // Generic code / keyword query

/**
 * Structured representation of a normalized, parsed code query.
 */
export interface ParsedQuery {
  /** Original raw query text, preserved untouched for exact matching */
  readonly rawQuery: string
  /** Normalized and sanitized query string */
  readonly normalizedQuery: string
  /** Extracted code identifiers (camelCase, PascalCase, snake_case, etc.) */
  readonly identifiers: readonly string[]
  /** Subword tokens derived from identifier splitting (e.g. "UserService" -> ["user", "service"]) */
  readonly subwords: readonly string[]
  /** Recognized relative file paths or path segments */
  readonly paths: readonly string[]
  /** Recognized file extensions (e.g. [".ts", ".json"]) */
  readonly extensions: readonly string[]
  /** Quoted phrases extracted from query */
  readonly phrases: readonly string[]
  /** Recognized code keywords (e.g. "function", "class", "interface", "test") */
  readonly keywords: readonly string[]
  /** Target symbol kinds explicitly mentioned in query */
  readonly targetKinds: readonly SymbolKind[]
  /** Inferred query intent */
  readonly intent: QueryIntent
  /** Whether the query represents an exact, single programming identifier */
  readonly isExactIdentifier: boolean
}

// ============================================================================
// 3. RETRIEVAL CANDIDATE TYPES
// ============================================================================

/**
 * A raw retrieval candidate produced independently by a single retrieval channel.
 */
export interface RetrievalCandidate {
  /** Project identifier */
  readonly projectId: string
  /** Workspace-relative file path */
  readonly filePath: string
  /** Optional file database ID */
  readonly fileId?: string
  /** Optional symbol ID if candidate is a specific symbol */
  readonly symbolId?: string
  /** Optional unqualified symbol name */
  readonly symbolName?: string
  /** Optional symbol kind */
  readonly symbolKind?: SymbolKind
  /** Coordinates of symbol or match in file */
  readonly sourceLocation?: SourceLocation
  /** Channel that produced this candidate */
  readonly source: RetrievalChannel
  /** 1-based original rank in the channel's output */
  readonly originalRank: number
  /** Raw channel score (e.g. BM25 rank, symbol match tier) */
  readonly rawScore?: number
  /** Terms that matched in this candidate */
  readonly matchedTerms: readonly string[]
  /** Short code snippet or signature preview */
  readonly snippet?: string
  /** Additional channel metadata */
  readonly metadata?: Record<string, unknown>
}

/**
 * Merged candidate across one or more retrieval channels before fusion.
 */
export interface MergedCandidate {
  /** Unique composite key: `${filePath}#${symbolName ?? ""}:${symbolKind ?? ""}` */
  readonly id: string
  readonly projectId: string
  readonly filePath: string
  readonly fileId?: string
  readonly symbolId?: string
  readonly symbolName?: string
  readonly symbolKind?: SymbolKind
  readonly sourceLocation?: SourceLocation
  /** 1-based ranks achieved in each channel */
  readonly channelRanks: Partial<Record<RetrievalChannel, number>>
  /** Raw scores in each channel */
  readonly channelScores: Partial<Record<RetrievalChannel, number>>
  /** Channels that discovered this candidate */
  readonly sources: readonly RetrievalChannel[]
  /** Union of all matched terms across channels */
  readonly matchedTerms: readonly string[]
  readonly snippet?: string
  readonly metadata?: Record<string, unknown>
}

// ============================================================================
// 4. RECIPROCAL RANK FUSION (RRF) TYPES
// ============================================================================

/**
 * Configuration parameters for Reciprocal Rank Fusion.
 */
export interface RrfConfig {
  /** Smoothing constant (default: 60) */
  readonly k: number
  /** Weight multipliers per channel */
  readonly weights: Record<RetrievalChannel, number>
}

/**
 * Candidate scored via Reciprocal Rank Fusion.
 */
export interface FusedCandidate extends MergedCandidate {
  /** Combined Reciprocal Rank Fusion score */
  readonly rrfScore: number
  /** Breakdown of score contributions from each channel */
  readonly channelContributions: Partial<Record<RetrievalChannel, number>>
}

// ============================================================================
// 5. CONTEXTUAL RANKING & BOOSTING TYPES
// ============================================================================

/**
 * Active editing / workspace context provided to bias retrieval.
 */
export interface RetrievalContext {
  /** Currently active / open file in editor */
  readonly currentFilePath?: string
  /** Currently active directory */
  readonly currentDirectory?: string
  /** Current symbol under cursor or focus */
  readonly currentSymbolName?: string
  /** Files explicitly related to current task / prompt */
  readonly taskRelatedFilePaths?: readonly string[]
  /** Preferred file extensions (e.g. [".ts", ".tsx"]) */
  readonly preferredFileTypes?: readonly string[]
  /** Directories to exclude from results (e.g. ["dist", "build"]) */
  readonly excludedDirectories?: readonly string[]
  /** Explicit query intent override */
  readonly queryIntent?: QueryIntent
}

/**
 * Configuration for contextual ranking multipliers.
 */
export interface ContextBoostConfig {
  /** Multiplier when symbol name or path matches an exact query identifier (default: 1.30) */
  readonly exactIdentifierMultiplier: number
  /** Multiplier when candidate resides in the same package as current file (default: 1.10) */
  readonly samePackageMultiplier: number
  /** Multiplier when candidate has a direct import relationship with current file (default: 1.20) */
  readonly directDependencyMultiplier: number
  /** Multiplier when candidate is the corresponding test file (default: 1.25) */
  readonly relatedTestMultiplier: number
  /** Multiplier when candidate is an application entrypoint (default: 1.10) */
  readonly entryPointMultiplier: number
  /** Multiplier when candidate is within current active file (default: 1.15) */
  readonly currentFileMultiplier: number
  /** Multiplier when candidate matches preferred file extension (default: 1.05) */
  readonly preferredFileTypeMultiplier: number
  /** Maximum allowable compound boost to prevent distortion (default: 1.60) */
  readonly maxTotalBoost: number
}

// ============================================================================
// 6. RELEVANCE EXPLANATION TYPES
// ============================================================================

/**
 * Structured, transparent explanation of why a result ranked highly.
 */
export interface RelevanceExplanation {
  /** Specific query terms that matched in this item */
  readonly matchedQueryTerms: readonly string[]
  /** Whether the symbol name matched an exact query identifier */
  readonly exactSymbolMatch: boolean
  /** Whether the file path or identifier matched */
  readonly exactIdentifierMatch: boolean
  /** 1-based rank achieved in Lexical retrieval */
  readonly lexicalRank?: number
  /** 1-based rank achieved in Symbol retrieval */
  readonly symbolRank?: number
  /** 1-based rank achieved in Structural retrieval */
  readonly structuralRank?: number
  /** Base Reciprocal Rank Fusion score before boosts */
  readonly rrfScore: number
  /** Channel contribution breakdown */
  readonly channelContributions: Partial<Record<RetrievalChannel, number>>
  /** Applied contextual boosts with transparent rationale */
  readonly contextBoosts: ReadonlyArray<{
    readonly reason: string
    readonly multiplier: number
  }>
  /** Final score after RRF and contextual boosts */
  readonly finalScore: number
  /** Human-readable explanation summary */
  readonly summary: string
}

// ============================================================================
// 7. PUBLIC RETRIEVAL ENGINE API TYPES
// ============================================================================

/**
 * User options passed to the retrieval engine.
 */
export interface RetrievalOptions {
  /** Active retrieval channels (defaults to all: ["symbol", "lexical", "structural"]) */
  readonly channels?: readonly RetrievalChannel[]
  /** RRF smoothing constant k (default: 60) */
  readonly rrfK?: number
  /** Custom channel weight overrides */
  readonly channelWeights?: Partial<Record<RetrievalChannel, number>>
  /** Custom boost configuration overrides */
  readonly boostConfig?: Partial<ContextBoostConfig>
  /** Maximum candidate results fetched per individual channel (default: 30) */
  readonly channelLimit?: number
}

/**
 * Input request for code retrieval.
 */
export interface RetrievalInput {
  /** Target project identifier */
  readonly projectId: string
  /** Query string (natural language or code identifier) */
  readonly query: string
  /** Optional active editor / workspace context */
  readonly context?: RetrievalContext
  /** Maximum final ranked items to return (default: 10) */
  readonly limit?: number
  /** Advanced retrieval options */
  readonly options?: RetrievalOptions
}

/**
 * An individual ranked result item returned by the retrieval engine.
 */
export interface RankedRetrievalItem {
  /** Normalized candidate metadata */
  readonly candidate: RetrievalCandidate
  /** Final combined relevance score */
  readonly score: number
  /** 1-based final rank */
  readonly rank: number
  /** Detailed explainability report */
  readonly explanation: RelevanceExplanation
}

/**
 * Statistics for an individual channel execution.
 */
export interface ChannelExecutionStats {
  readonly candidateCount: number
  readonly durationMs: number
}

/**
 * Complete result output returned by the retrieval engine.
 */
export interface RetrievalResult {
  readonly projectId: string
  readonly query: ParsedQuery
  readonly results: readonly RankedRetrievalItem[]
  readonly channelStats: Record<RetrievalChannel, ChannelExecutionStats>
  readonly totalDurationMs: number
}
