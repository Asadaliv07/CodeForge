/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Relevance Explanation
 */

import path from "node:path"
import type { RankedCandidateWithContext } from "./ranker.js"
import type { ParsedQuery, RelevanceExplanation } from "./types.js"

/**
 * Builds a structured, transparent explainability record for a ranked retrieval candidate.
 */
export function buildRelevanceExplanation(item: RankedCandidateWithContext, parsed: ParsedQuery): RelevanceExplanation {
  const { candidate, finalScore, appliedBoosts } = item

  const isExactSymbol = Boolean(candidate.symbolName && parsed.identifiers.includes(candidate.symbolName))

  const candBasename = path.basename(candidate.filePath, path.extname(candidate.filePath))
  const isExactFile = parsed.identifiers.includes(candBasename)
  const isExactIdentifier = isExactSymbol || isExactFile

  // Sanitize matched terms to prevent any inadvertent leak of sensitive substrings
  const safeMatchedTerms = candidate.matchedTerms.filter((t) => !isPotentiallySensitive(t))

  // Construct readable explanation summary
  const summaryParts: string[] = []

  if (isExactSymbol) {
    summaryParts.push(`Exact symbol match for '${candidate.symbolName}'`)
  } else if (isExactFile) {
    summaryParts.push(`Exact filename match for '${candBasename}'`)
  } else if (safeMatchedTerms.length > 0) {
    summaryParts.push(`Matched query terms: ${safeMatchedTerms.slice(0, 4).join(", ")}`)
  }

  // Channel rank evidence
  const channelEvidence: string[] = []
  if (candidate.channelRanks.symbol) {
    channelEvidence.push(`Symbol #${candidate.channelRanks.symbol}`)
  }
  if (candidate.channelRanks.lexical) {
    channelEvidence.push(`Lexical #${candidate.channelRanks.lexical}`)
  }
  if (candidate.channelRanks.structural) {
    channelEvidence.push(`Structural #${candidate.channelRanks.structural}`)
  }

  if (channelEvidence.length > 0) {
    summaryParts.push(`(${channelEvidence.join(", ")})`)
  }

  // Boost highlights
  if (appliedBoosts.length > 0) {
    const boostReasons = appliedBoosts.map((b) => b.reason).join("; ")
    summaryParts.push(`[Boosts: ${boostReasons}]`)
  }

  const summary = summaryParts.join(" ") || "Matched via multi-channel reciprocal rank fusion"

  return {
    matchedQueryTerms: safeMatchedTerms,
    exactSymbolMatch: isExactSymbol,
    exactIdentifierMatch: isExactIdentifier,
    lexicalRank: candidate.channelRanks.lexical,
    symbolRank: candidate.channelRanks.symbol,
    structuralRank: candidate.channelRanks.structural,
    rrfScore: Math.round(candidate.rrfScore * 1_000_000) / 1_000_000,
    channelContributions: candidate.channelContributions,
    contextBoosts: appliedBoosts,
    finalScore: Math.round(finalScore * 1_000_000) / 1_000_000,
    summary,
  }
}

function isPotentiallySensitive(term: string): boolean {
  const lower = term.toLowerCase()
  return (
    lower.includes("secret") ||
    lower.includes("password") ||
    lower.includes("passwd") ||
    lower.includes("apikey") ||
    lower.includes("api_key") ||
    lower.includes("token_val") ||
    lower.includes("private_key") ||
    lower.includes("access_token") ||
    lower.includes("auth_token") ||
    lower.includes("client_secret") ||
    lower.includes("credential") ||
    lower.includes("authorization") ||
    lower.startsWith("bearer ") ||
    lower.startsWith("akia") ||
    lower.startsWith("ghp_") ||
    lower.startsWith("gho_") ||
    lower.startsWith("xoxb-") ||
    lower.startsWith("eyj") ||
    /https?:\/\/[^:]+:[^@]+@/.test(term)
  )
}
