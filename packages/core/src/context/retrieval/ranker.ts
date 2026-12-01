/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Contextual Ranker
 */

import path from "node:path"
import type { ContextBoostConfig, FusedCandidate, ParsedQuery, RetrievalContext } from "./types.js"

export const DEFAULT_BOOST_CONFIG: ContextBoostConfig = {
  exactIdentifierMultiplier: 1.25,
  samePackageMultiplier: 1.1,
  directDependencyMultiplier: 1.15,
  relatedTestMultiplier: 1.2,
  entryPointMultiplier: 1.1,
  currentFileMultiplier: 1.15,
  preferredFileTypeMultiplier: 1.05,
  maxTotalBoost: 1.6,
}

export interface RankedCandidateWithContext {
  readonly candidate: FusedCandidate
  readonly finalScore: number
  readonly appliedBoosts: ReadonlyArray<{
    readonly reason: string
    readonly multiplier: number
  }>
}

/**
 * Applies contextual ranking adjustments, filters excluded directories,
 * and calculates bounded boosts based on active editor/workspace state.
 */
export function rankCandidatesWithContext(
  fusedCandidates: readonly FusedCandidate[],
  parsed: ParsedQuery,
  context?: RetrievalContext,
  configOverrides?: Partial<ContextBoostConfig>,
): RankedCandidateWithContext[] {
  const config: ContextBoostConfig = {
    ...DEFAULT_BOOST_CONFIG,
    ...configOverrides,
  }

  const results: RankedCandidateWithContext[] = []

  // Normalized context properties
  const currentFile = context?.currentFilePath?.replace(/\\/g, "/")
  const currentDir =
    context?.currentDirectory?.replace(/\\/g, "/") ?? (currentFile ? path.dirname(currentFile) : undefined)
  const taskFiles = new Set((context?.taskRelatedFilePaths ?? []).map((p) => p.replace(/\\/g, "/")))
  const preferredExts = new Set(
    (context?.preferredFileTypes ?? []).map((e) => (e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`)),
  )
  const excludedDirs = (context?.excludedDirectories ?? []).map((d) => d.replace(/\\/g, "/").replace(/^\/+|\/+$/g, ""))

  for (const cand of fusedCandidates) {
    const candPath = cand.filePath.replace(/\\/g, "/")

    // 1. Exclusion filter
    if (excludedDirs.length > 0) {
      const isExcluded = excludedDirs.some(
        (dir) => candPath === dir || candPath.startsWith(`${dir}/`) || candPath.includes(`/${dir}/`),
      )
      if (isExcluded) {
        continue
      }
    }

    // 2. Compute Contextual Boosts
    const appliedBoosts: Array<{ reason: string; multiplier: number }> = []
    let totalMultiplier = 1.0

    // A. Exact Identifier Boost
    const isExactName = cand.symbolName && parsed.identifiers.includes(cand.symbolName)
    const candBasename = path.basename(candPath, path.extname(candPath))
    const isExactFile = parsed.identifiers.includes(candBasename)

    if (isExactName || isExactFile) {
      const mult = config.exactIdentifierMultiplier
      appliedBoosts.push({
        reason: isExactName ? `Exact symbol match for '${cand.symbolName}'` : `Exact file match for '${candBasename}'`,
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // B. Current File Relevance
    if (currentFile && candPath === currentFile) {
      const mult = config.currentFileMultiplier
      appliedBoosts.push({
        reason: "Candidate is in the currently active file",
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // C. Same Directory / Module
    const candDir = path.dirname(candPath)
    if (currentDir && candDir === currentDir && candPath !== currentFile) {
      const mult = config.samePackageMultiplier
      appliedBoosts.push({
        reason: "Candidate is in the same directory/module as active file",
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // D. Task-Related File
    if (taskFiles.has(candPath)) {
      const mult = config.directDependencyMultiplier
      appliedBoosts.push({
        reason: "Candidate is explicitly listed in task-related files",
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // E. Related Test File
    if (currentFile) {
      const isCurrentTest = currentFile.includes(".test.") || currentFile.includes(".spec.")
      const isCandTest = candPath.includes(".test.") || candPath.includes(".spec.")
      if ((isCurrentTest && !isCandTest) || (!isCurrentTest && isCandTest)) {
        const baseCurrent = path
          .basename(currentFile)
          .replace(/\.(test|spec)\.[^.]+$/, "")
          .replace(/\.[^.]+$/, "")
        const baseCand = path
          .basename(candPath)
          .replace(/\.(test|spec)\.[^.]+$/, "")
          .replace(/\.[^.]+$/, "")
        if (baseCurrent === baseCand) {
          const mult = config.relatedTestMultiplier
          appliedBoosts.push({
            reason: "Candidate is the corresponding test or source file",
            multiplier: mult,
          })
          totalMultiplier *= mult
        }
      }
    }

    // F. Preferred File Type
    const ext = path.extname(candPath).toLowerCase()
    if (preferredExts.has(ext)) {
      const mult = config.preferredFileTypeMultiplier
      appliedBoosts.push({
        reason: `Matches preferred file type '${ext}'`,
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // G. Entry Point Relevance (if query intent is structural/entrypoint)
    const isEntry = candPath.endsWith("index.ts") || candPath.endsWith("index.js") || candPath.endsWith("main.ts")
    if (isEntry && (parsed.intent === "structural" || parsed.keywords.includes("entrypoint"))) {
      const mult = config.entryPointMultiplier
      appliedBoosts.push({
        reason: "Candidate is an application entry point",
        multiplier: mult,
      })
      totalMultiplier *= mult
    }

    // Bound total boost to prevent distortion
    const clampedMultiplier = Math.min(totalMultiplier, config.maxTotalBoost)
    const finalScore = cand.rrfScore * clampedMultiplier

    results.push({
      candidate: cand,
      finalScore,
      appliedBoosts,
    })
  }

  // Final deterministic sort
  results.sort((a, b) => {
    const diff = b.finalScore - a.finalScore
    if (Math.abs(diff) > 1e-9) {
      return diff
    }
    // Secondary: RRF Score
    const rrfDiff = b.candidate.rrfScore - a.candidate.rrfScore
    if (Math.abs(rrfDiff) > 1e-9) {
      return rrfDiff
    }
    // Tertiary: Path length / alphabetical
    if (a.candidate.filePath.length !== b.candidate.filePath.length) {
      return a.candidate.filePath.length - b.candidate.filePath.length
    }
    return a.candidate.filePath.localeCompare(b.candidate.filePath)
  })

  return results
}
