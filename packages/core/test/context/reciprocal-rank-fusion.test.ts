/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Reciprocal Rank Fusion (RRF) Unit Tests
 */

import { describe, expect, it } from "bun:test"
import { fuseCandidatesWithRrf } from "../../src/context/retrieval/reciprocal-rank-fusion.js"
import type { MergedCandidate } from "../../src/context/retrieval/types.js"

describe("Phase 7.4 — Reciprocal Rank Fusion Unit Tests", () => {
  const createMockCandidate = (
    id: string,
    filePath: string,
    symbolName?: string,
    ranks: { lexical?: number; symbol?: number; structural?: number } = {},
  ): MergedCandidate => {
    const sources = Object.keys(ranks) as Array<"lexical" | "symbol" | "structural">
    return {
      id,
      projectId: "test-proj",
      filePath,
      symbolName,
      channelRanks: ranks,
      channelScores: {},
      sources,
      matchedTerms: ["auth"],
    }
  }

  // =========================================================================
  // 1. MATHEMATICAL CORRECTNESS
  // =========================================================================
  it("calculates exact mathematical RRF score with default k=60 and weights", () => {
    // cand1: symbol rank 1
    // weight_symbol = 1.2, k = 60 => contribution = 1.2 / (60 + 1) = 1.2 / 61 = 0.01967213...
    const cand1 = createMockCandidate("1", "src/auth.ts", "authenticate", { symbol: 1 })
    const fused = fuseCandidatesWithRrf([cand1])

    expect(fused).toHaveLength(1)
    const expected = 1.2 / 61
    expect(Math.abs(fused[0].rrfScore - expected)).toBeLessThan(1e-6)
    expect(fused[0].channelContributions.symbol).toBeCloseTo(expected, 5)
  })

  // =========================================================================
  // 2. MULTI-CHANNEL CONSENSUS BOOST
  // =========================================================================
  it("boosts candidates discovered across multiple channels above single-channel items", () => {
    // candMulti: lexical rank 3, symbol rank 4 => 1.0/(60+3) + 1.2/(60+4) = 0.01587 + 0.01875 = 0.03462
    // candSingle: symbol rank 1 => 1.2/(60+1) = 0.01967
    const candMulti = createMockCandidate("multi", "src/auth.ts", "login", { lexical: 3, symbol: 4 })
    const candSingle = createMockCandidate("single", "src/other.ts", "loginSingle", { symbol: 1 })

    const fused = fuseCandidatesWithRrf([candSingle, candMulti])

    // Multi-channel candidate should rank #1 because it has consensus evidence!
    expect(fused[0].id).toBe("multi")
    expect(fused[1].id).toBe("single")
    expect(fused[0].rrfScore).toBeGreaterThan(fused[1].rrfScore)
  })

  // =========================================================================
  // 3. CANDIDATES FOUND BY ONE CHANNEL ONLY
  // =========================================================================
  it("handles candidates found by only one channel correctly", () => {
    const candLex = createMockCandidate("lex", "src/file1.ts", undefined, { lexical: 1 })
    const candSym = createMockCandidate("sym", "src/file2.ts", "foo", { symbol: 1 })
    const candStr = createMockCandidate("str", "src/file3.ts", undefined, { structural: 1 })

    const fused = fuseCandidatesWithRrf([candLex, candSym, candStr])

    // With weights { symbol: 1.2, lexical: 1.0, structural: 0.8 }, all rank 1:
    // symbol = 1.2/61, lexical = 1.0/61, structural = 0.8/61
    expect(fused[0].id).toBe("sym")
    expect(fused[1].id).toBe("lex")
    expect(fused[2].id).toBe("str")
  })

  // =========================================================================
  // 4. CONFIGURABLE WEIGHTS AND SMOOTHING CONSTANT K
  // =========================================================================
  it("supports configurable smoothing constant k and channel weights", () => {
    const candLex = createMockCandidate("lex", "src/a.ts", undefined, { lexical: 1 })
    const candSym = createMockCandidate("sym", "src/b.ts", "bar", { symbol: 1 })

    // Override weights so lexical is heavier (lexical: 2.0, symbol: 0.5) with k=20
    const fused = fuseCandidatesWithRrf([candLex, candSym], {
      k: 20,
      weights: { lexical: 2.0, symbol: 0.5, structural: 0.5 },
    })

    // lex: 2.0 / (20 + 1) = 2/21 = 0.0952
    // sym: 0.5 / (20 + 1) = 0.5/21 = 0.0238
    expect(fused[0].id).toBe("lex")
    expect(fused[1].id).toBe("sym")
    expect(fused[0].rrfScore).toBeCloseTo(2 / 21, 5)
  })

  // =========================================================================
  // 5. DETERMINISTIC TIE-BREAKING
  // =========================================================================
  it("breaks ties deterministically using consensus, matched terms, and path depth", () => {
    // Both have identical ranks in lexical: rank 2, weight 1.0/62
    // tieA has shorter path "src/a.ts" vs tieB "src/sub/b.ts"
    const tieB = createMockCandidate("b", "src/sub/b.ts", "testFn", { lexical: 2 })
    const tieA = createMockCandidate("a", "src/a.ts", "testFn", { lexical: 2 })

    const fused1 = fuseCandidatesWithRrf([tieB, tieA])
    const fused2 = fuseCandidatesWithRrf([tieA, tieB])

    // In both permutations, shorter path "src/a.ts" must win tie-break
    expect(fused1[0].filePath).toBe("src/a.ts")
    expect(fused2[0].filePath).toBe("src/a.ts")
    expect(fused1.map((c) => c.id)).toEqual(fused2.map((c) => c.id))
  })

  // =========================================================================
  // 6. EMPTY CANDIDATE LISTS
  // =========================================================================
  it("handles empty candidate lists gracefully without error", () => {
    const fused = fuseCandidatesWithRrf([])
    expect(fused).toEqual([])
  })
})
