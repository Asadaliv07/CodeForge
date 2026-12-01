/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Candidate Generator & Deduplicator
 */

import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import { LexicalRetrievalService } from "./lexical-retrieval.js"
import { SymbolRetrievalService } from "./symbol-retrieval.js"
import { StructuralRetrievalService } from "./structural-retrieval.js"
import type {
  ChannelExecutionStats,
  MergedCandidate,
  ParsedQuery,
  RetrievalCandidate,
  RetrievalChannel,
  RetrievalOptions,
} from "./types.js"

export interface CandidateGenerationResult {
  readonly candidates: readonly MergedCandidate[]
  readonly channelCandidates: Record<RetrievalChannel, readonly RetrievalCandidate[]>
  readonly channelStats: Record<RetrievalChannel, ChannelExecutionStats>
}

/**
 * Orchestrates multi-channel candidate generation across Lexical, Symbol,
 * and Structural retrieval services, standardizing and deduplicating results.
 */
export class CandidateGenerator {
  private readonly lexicalService: LexicalRetrievalService
  private readonly symbolService: SymbolRetrievalService
  private readonly structuralService: StructuralRetrievalService

  constructor(db: EffectDrizzleSqlite.EffectSQLiteDatabase) {
    this.lexicalService = new LexicalRetrievalService(db)
    this.symbolService = new SymbolRetrievalService(db)
    this.structuralService = new StructuralRetrievalService(db)
  }

  /**
   * Generates, aggregates, and deduplicates candidates from configured retrieval channels.
   */
  public generateCandidates(
    projectId: string,
    parsed: ParsedQuery,
    options: RetrievalOptions = {},
  ): Effect.Effect<CandidateGenerationResult, unknown> {
    const self = this
    const enabledChannels = new Set<RetrievalChannel>(options.channels ?? ["symbol", "lexical", "structural"])
    const channelLimit = options.channelLimit ?? 30

    return Effect.gen(function* () {
      const channelCandidates: Record<RetrievalChannel, RetrievalCandidate[]> = {
        lexical: [],
        symbol: [],
        structural: [],
      }
      const channelStats: Record<RetrievalChannel, ChannelExecutionStats> = {
        lexical: { candidateCount: 0, durationMs: 0 },
        symbol: { candidateCount: 0, durationMs: 0 },
        structural: { candidateCount: 0, durationMs: 0 },
      }

      // 1. Symbol Retrieval Channel
      if (enabledChannels.has("symbol")) {
        const startSym = performance.now()
        const symResults = yield* self.symbolService.search(projectId, parsed, { limit: channelLimit })
        const durSym = Math.round((performance.now() - startSym) * 100) / 100
        channelCandidates.symbol = symResults
        channelStats.symbol = { candidateCount: symResults.length, durationMs: durSym }
      }

      // 2. Lexical Retrieval Channel
      if (enabledChannels.has("lexical")) {
        const startLex = performance.now()
        const lexResults = yield* self.lexicalService.search(projectId, parsed, { limit: channelLimit })
        const durLex = Math.round((performance.now() - startLex) * 100) / 100
        channelCandidates.lexical = lexResults
        channelStats.lexical = { candidateCount: lexResults.length, durationMs: durLex }
      }

      // 3. Structural Retrieval Channel
      if (enabledChannels.has("structural")) {
        const startStr = performance.now()
        const strResults = yield* self.structuralService.search(projectId, parsed, { limit: channelLimit })
        const durStr = Math.round((performance.now() - startStr) * 100) / 100
        channelCandidates.structural = strResults
        channelStats.structural = { candidateCount: strResults.length, durationMs: durStr }
      }

      // 4. Merge and Deduplicate candidates across channels
      const candidates = self.mergeCandidates(channelCandidates)

      return {
        candidates,
        channelCandidates,
        channelStats,
      }
    })
  }

  /**
   * Deterministically merges candidates across channels, unifying symbol-level
   * and file-level results while preserving channel rank evidence.
   */
  public mergeCandidates(
    channelCandidates: Record<RetrievalChannel, readonly RetrievalCandidate[]>,
  ): MergedCandidate[] {
    const mergedMap = new Map<
      string,
      {
        candidate: MergedCandidate
        fileOnly: boolean
      }
    >()

    // Process in order of precision: symbol -> lexical -> structural
    const channelsToProcess: RetrievalChannel[] = ["symbol", "lexical", "structural"]

    for (const channel of channelsToProcess) {
      const candidates = channelCandidates[channel] ?? []
      for (const cand of candidates) {
        const isSymbolLevel = Boolean(cand.symbolName)
        const symbolKey = isSymbolLevel
          ? `${cand.filePath}#${cand.symbolName}:${cand.symbolKind ?? "any"}`
          : cand.filePath

        const fileKey = cand.filePath

        // If this is a file-level candidate but we already have a symbol candidate for this file,
        // merge the file-level channel rank into the existing symbol candidate
        let targetKey = symbolKey
        let existing = mergedMap.get(targetKey)

        if (!isSymbolLevel && !existing) {
          // Check if any symbol-level candidate exists for this file
          for (const [key, entry] of mergedMap.entries()) {
            if (entry.candidate.filePath === fileKey && !entry.fileOnly) {
              targetKey = key
              existing = entry
              break
            }
          }
        }

        if (existing) {
          // Merge channel data
          const c = existing.candidate
          const ranks = { ...c.channelRanks, [channel]: cand.originalRank }
          const scores = { ...c.channelScores, [channel]: cand.rawScore }
          const sources = Array.from(new Set([...c.sources, channel]))
          const matchedTerms = Array.from(new Set([...c.matchedTerms, ...cand.matchedTerms]))

          // If current candidate has richer symbol location info, adopt it
          const symbolId = c.symbolId ?? cand.symbolId
          const symbolName = c.symbolName ?? cand.symbolName
          const symbolKind = c.symbolKind ?? cand.symbolKind
          const sourceLocation = c.sourceLocation ?? cand.sourceLocation
          const snippet = c.snippet ?? cand.snippet

          mergedMap.set(targetKey, {
            candidate: {
              ...c,
              fileId: c.fileId ?? cand.fileId,
              symbolId,
              symbolName,
              symbolKind,
              sourceLocation,
              snippet,
              channelRanks: ranks,
              channelScores: scores,
              sources,
              matchedTerms,
            },
            fileOnly: existing.fileOnly && !isSymbolLevel,
          })
        } else {
          // New candidate
          mergedMap.set(targetKey, {
            candidate: {
              id: targetKey,
              projectId: cand.projectId,
              filePath: cand.filePath,
              fileId: cand.fileId,
              symbolId: cand.symbolId,
              symbolName: cand.symbolName,
              symbolKind: cand.symbolKind,
              sourceLocation: cand.sourceLocation,
              channelRanks: { [channel]: cand.originalRank },
              channelScores: { [channel]: cand.rawScore },
              sources: [channel],
              matchedTerms: [...cand.matchedTerms],
              snippet: cand.snippet,
              metadata: cand.metadata,
            },
            fileOnly: !isSymbolLevel,
          })
        }
      }
    }

    return Array.from(mergedMap.values()).map((e) => e.candidate)
  }
}
