/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Core Engine Service
 */

import { Context, Effect, Layer } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import { isSensitiveFile } from "../directory-scanner.js"
import { CandidateGenerator } from "./candidate-generator.js"
import { parseQuery } from "./query-parser.js"
import { rankCandidatesWithContext } from "./ranker.js"
import { fuseCandidatesWithRrf } from "./reciprocal-rank-fusion.js"
import { buildRelevanceExplanation } from "./relevance-explanation.js"
import type { RankedRetrievalItem, RetrievalInput, RetrievalResult } from "./types.js"

/**
 * Intelligent Hybrid Retrieval Engine for OpenForge Context Intelligence (OCIE).
 * Provides multi-channel (Lexical, Symbol, Structural) code and context retrieval
 * fused with Reciprocal Rank Fusion (RRF) and contextual ranking adjustments.
 */
export class RetrievalEngine {
  private readonly candidateGenerator: CandidateGenerator

  public readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase

  constructor(db: EffectDrizzleSqlite.EffectSQLiteDatabase) {
    this.db = db
    this.candidateGenerator = new CandidateGenerator(db)
  }

  /**
   * Executes deterministic hybrid retrieval across lexical, symbol, and structural channels.
   */
  public search(input: RetrievalInput): Effect.Effect<RetrievalResult, unknown> {
    const self = this
    const startTime = performance.now()

    return Effect.gen(function* () {
      const projectId = (input.projectId ?? "").trim()
      if (!projectId) {
        throw new Error("RetrievalEngine: projectId is required and cannot be empty")
      }

      // 1. Deterministic Query Parsing & Normalization
      const parsed = parseQuery(input.query)

      // 2. Candidate Generation across configured channels
      const { candidates: mergedCandidates, channelStats } = yield* self.candidateGenerator.generateCandidates(
        projectId,
        parsed,
        input.options,
      )

      // 3. Reciprocal Rank Fusion
      const rrfConfig = {
        k: input.options?.rrfK,
        weights: input.options?.channelWeights as any,
      }
      const fusedCandidates = fuseCandidatesWithRrf(mergedCandidates, rrfConfig)

      // 4. Contextual Ranking with Bounded Boosts
      const rankedWithContext = rankCandidatesWithContext(
        fusedCandidates,
        parsed,
        input.context,
        input.options?.boostConfig,
      )

      // 5. Security Filtering: Filter out sensitive files (e.g. .env, id_rsa, credentials.json)
      const safeRanked = rankedWithContext.filter((item) => {
        const filePath = item.candidate.filePath
        return !isSensitiveFile(filePath)
      })

      // 6. Build Structured Explainability and Final Ranking
      const limit = Math.max(1, input.limit ?? 10)
      const finalItems = safeRanked.slice(0, limit)

      const results: RankedRetrievalItem[] = finalItems.map((item, idx) => {
        const explanation = buildRelevanceExplanation(item, parsed)
        return {
          candidate: {
            projectId: item.candidate.projectId,
            filePath: item.candidate.filePath,
            fileId: item.candidate.fileId,
            symbolId: item.candidate.symbolId,
            symbolName: item.candidate.symbolName,
            symbolKind: item.candidate.symbolKind,
            sourceLocation: item.candidate.sourceLocation,
            source: item.candidate.sources[0] ?? "symbol",
            originalRank: item.candidate.channelRanks[item.candidate.sources[0]] ?? idx + 1,
            matchedTerms: item.candidate.matchedTerms,
            snippet: item.candidate.snippet,
            metadata: item.candidate.metadata,
          },
          score: item.finalScore,
          rank: idx + 1,
          explanation,
        }
      })

      const totalDurationMs = Math.round((performance.now() - startTime) * 100) / 100

      return {
        projectId,
        query: parsed,
        results,
        channelStats,
        totalDurationMs,
      }
    })
  }
}

// ============================================================================
// EFFECT SERVICE & LAYER DEFINITIONS
// ============================================================================

export class RetrievalEngineService extends Context.Service<RetrievalEngineService, RetrievalEngine>()(
  "@openforge/context/RetrievalEngine",
) {}

export const retrievalEngineLayer = (db: EffectDrizzleSqlite.EffectSQLiteDatabase) =>
  Layer.succeed(RetrievalEngineService, new RetrievalEngine(db))
