/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Contextual Ranker Unit Tests
 */

import { describe, expect, it } from "bun:test"
import { parseQuery } from "../../src/context/retrieval/query-parser.js"
import { rankCandidatesWithContext } from "../../src/context/retrieval/ranker.js"
import type { FusedCandidate } from "../../src/context/retrieval/types.js"

describe("Phase 7.4 — Contextual Ranker Unit Tests", () => {
  const createMockFused = (
    id: string,
    filePath: string,
    symbolName?: string,
    rrfScore: number = 0.02,
  ): FusedCandidate => ({
    id,
    projectId: "test-proj",
    filePath,
    symbolName,
    channelRanks: { symbol: 1 },
    channelScores: {},
    sources: ["symbol"],
    matchedTerms: ["auth"],
    rrfScore,
    channelContributions: { symbol: rrfScore },
  })

  // =========================================================================
  // 1. EXACT IDENTIFIER BOOST
  // =========================================================================
  it("applies exact identifier boost when symbol name matches query", () => {
    const cand = createMockFused("1", "src/auth.ts", "authenticate", 0.02)
    const parsed = parseQuery("authenticate")

    const ranked = rankCandidatesWithContext([cand], parsed)

    expect(ranked).toHaveLength(1)
    expect(ranked[0].appliedBoosts.length).toBeGreaterThan(0)
    expect(ranked[0].appliedBoosts[0].reason).toContain("Exact symbol match for 'authenticate'")
    expect(ranked[0].finalScore).toBeCloseTo(0.02 * 1.25, 5)
  })

  // =========================================================================
  // 2. ACTIVE FILE & DIRECTORY BOOSTS
  // =========================================================================
  it("boosts candidate residing in the currently active open file", () => {
    const candActive = createMockFused("active", "src/auth/service.ts", "foo", 0.02)
    const candOther = createMockFused("other", "src/net/client.ts", "foo", 0.02)
    const parsed = parseQuery("foo")

    const ranked = rankCandidatesWithContext([candOther, candActive], parsed, {
      currentFilePath: "src/auth/service.ts",
    })

    expect(ranked[0].candidate.id).toBe("active")
    expect(ranked[0].appliedBoosts.some((b) => b.reason.includes("currently active file"))).toBe(true)
  })

  it("boosts candidate residing in the same module/directory as current file", () => {
    const candSameModule = createMockFused("same", "src/auth/tokens.ts", "token", 0.02)
    const candOther = createMockFused("other", "src/db/repo.ts", "token", 0.02)
    const parsed = parseQuery("token")

    const ranked = rankCandidatesWithContext([candOther, candSameModule], parsed, {
      currentFilePath: "src/auth/service.ts",
    })

    expect(ranked[0].candidate.id).toBe("same")
    expect(ranked[0].appliedBoosts.some((b) => b.reason.includes("same directory/module"))).toBe(true)
  })

  // =========================================================================
  // 3. RELATED TEST FILE BOOST
  // =========================================================================
  it("boosts corresponding test file when current file is source", () => {
    const candTest = createMockFused("test", "test/auth/service.test.ts", "testAuth", 0.02)
    const candOther = createMockFused("other", "src/utils.ts", "testAuth", 0.02)
    const parsed = parseQuery("testAuth")

    const ranked = rankCandidatesWithContext([candOther, candTest], parsed, {
      currentFilePath: "src/auth/service.ts",
    })

    expect(ranked[0].candidate.id).toBe("test")
    expect(ranked[0].appliedBoosts.some((b) => b.reason.includes("corresponding test or source file"))).toBe(true)
  })

  // =========================================================================
  // 4. EXCLUDED DIRECTORIES FILTER
  // =========================================================================
  it("completely drops candidates within excluded directories", () => {
    const candDist = createMockFused("dist", "dist/bundle.js", "foo", 0.05)
    const candSrc = createMockFused("src", "src/foo.ts", "foo", 0.02)
    const parsed = parseQuery("foo")

    const ranked = rankCandidatesWithContext([candDist, candSrc], parsed, {
      excludedDirectories: ["dist", "build"],
    })

    expect(ranked).toHaveLength(1)
    expect(ranked[0].candidate.id).toBe("src")
  })

  // =========================================================================
  // 5. MAXIMUM COMPOUND BOOST CLAMPING
  // =========================================================================
  it("clamps maximum compound boost multiplier to maxTotalBoost ceiling (1.60)", () => {
    // If a candidate matches exact identifier (1.25), current file (1.15), task related (1.15) -> 1.25 * 1.15 * 1.15 = 1.653
    // Must be clamped to max 1.60 so boosts don't distort retrieval quality
    const cand = createMockFused("1", "src/service.ts", "service", 0.02)
    const parsed = parseQuery("service")

    const ranked = rankCandidatesWithContext([cand], parsed, {
      currentFilePath: "src/service.ts",
      taskRelatedFilePaths: ["src/service.ts"],
    })

    expect(ranked[0].finalScore).toBeCloseTo(0.02 * 1.6, 5)
  })
})
