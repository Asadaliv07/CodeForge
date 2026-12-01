/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Reciprocal Rank Fusion (RRF)
 */

import type { FusedCandidate, MergedCandidate, RetrievalChannel, RrfConfig } from "./types.js"

export const DEFAULT_RRF_CONFIG: RrfConfig = {
  k: 60,
  weights: {
    symbol: 1.2,
    lexical: 1.0,
    structural: 0.8,
  },
}

/**
 * Fuses multi-channel candidate lists using deterministic weighted Reciprocal Rank Fusion.
 *
 * Formula:
 *   RRF(d) = Σ [ w_c / (k + rank_c(d)) ] for each channel c where candidate d appeared
 */
export function fuseCandidatesWithRrf(
  candidates: readonly MergedCandidate[],
  config: Partial<RrfConfig> = {},
): FusedCandidate[] {
  const k = config.k ?? DEFAULT_RRF_CONFIG.k
  const weights: Record<RetrievalChannel, number> = {
    symbol: config.weights?.symbol ?? DEFAULT_RRF_CONFIG.weights.symbol,
    lexical: config.weights?.lexical ?? DEFAULT_RRF_CONFIG.weights.lexical,
    structural: config.weights?.structural ?? DEFAULT_RRF_CONFIG.weights.structural,
  }

  const fused: FusedCandidate[] = []

  for (const cand of candidates) {
    let rrfScore = 0
    const contributions: Partial<Record<RetrievalChannel, number>> = {}

    for (const [ch, rank] of Object.entries(cand.channelRanks) as Array<[RetrievalChannel, number]>) {
      if (typeof rank === "number" && rank > 0) {
        const weight = weights[ch] ?? 1.0
        const contribution = weight / (k + rank)
        contributions[ch] = contribution
        rrfScore += contribution
      }
    }

    fused.push({
      ...cand,
      rrfScore,
      channelContributions: contributions,
    })
  }

  // Deterministic sorting with rigorous tie-breaking
  fused.sort((a, b) => {
    // Primary: RRF Score descending (higher is better)
    const diff = b.rrfScore - a.rrfScore
    if (Math.abs(diff) > 1e-9) {
      return diff
    }

    // Secondary: Multi-channel consensus (more channels is better)
    if (b.sources.length !== a.sources.length) {
      return b.sources.length - a.sources.length
    }

    // Tertiary: Number of matched query terms descending
    if (b.matchedTerms.length !== a.matchedTerms.length) {
      return b.matchedTerms.length - a.matchedTerms.length
    }

    // Quaternary: Path depth / length ascending (shorter canonical path is favored)
    if (a.filePath.length !== b.filePath.length) {
      return a.filePath.length - b.filePath.length
    }

    // Quinary: Deterministic alphabetical tie-break on file path
    const pathCompare = a.filePath.localeCompare(b.filePath)
    if (pathCompare !== 0) {
      return pathCompare
    }

    // Senary: Alphabetical tie-break on symbol name
    return (a.symbolName ?? "").localeCompare(b.symbolName ?? "")
  })

  return fused
}
