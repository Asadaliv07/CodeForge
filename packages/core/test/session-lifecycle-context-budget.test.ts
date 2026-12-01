import { describe, expect, test } from "bun:test"
import { ContextBudget } from "../src/session/runner/context-budget.js"

describe("FEAT-DSH-003: Context Budget Enforcement & Invariant Tests", () => {
  const HEADROOM = ContextBudget.HEADROOM // 1024
  const DEFAULT_OUTPUT = ContextBudget.DEFAULT_OUTPUT_LIMIT // 4096

  // Helper to construct contextLimit that yields exact availableTokens
  const contextLimitFor = (availableTokens: number, output = DEFAULT_OUTPUT, headroom = HEADROOM) =>
    availableTokens + output + headroom

  test("Case A — Base estimate fits, safe estimate exceeds", () => {
    // Available: 10,000, Base: 9,500, Safe: 11,400 (9,500 * 1.2)
    const contextLimit = contextLimitFor(10_000)
    const assessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 9_500,
    })

    expect(assessment.availableTokens).toBe(10_000)
    expect(assessment.estimatedTokens).toBe(9_500)
    expect(assessment.safeEstimate).toBe(11_400)
    expect(assessment.fits).toBe(false) // Safe estimate governs!

    // When recovery is available, must trigger recovery; never direct provider dispatch
    const decisionRecover = ContextBudget.decide({
      assessment,
      canRecover: true,
    })
    expect(decisionRecover._tag).toBe("Recover")

    // When recovery is not available, must produce controlled overflow error; never direct provider dispatch
    const decisionOverflow = ContextBudget.decide({
      assessment,
      canRecover: false,
    })
    expect(decisionOverflow._tag).toBe("Overflow")
    if (decisionOverflow._tag === "Overflow") {
      expect(decisionOverflow.error.type).toBe("context-overflow")
      expect(decisionOverflow.error.message).toContain("11400")
      expect(decisionOverflow.error.message).toContain("10000")
    }
  })

  test("Case B — Both estimates fit", () => {
    // Available: 10,000, Base: 7,000, Safe: 8,400 (7,000 * 1.2)
    const contextLimit = contextLimitFor(10_000)
    const assessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 7_000,
    })

    expect(assessment.availableTokens).toBe(10_000)
    expect(assessment.estimatedTokens).toBe(7_000)
    expect(assessment.safeEstimate).toBe(8_400)
    expect(assessment.fits).toBe(true)

    const decision = ContextBudget.decide({
      assessment,
      canRecover: true,
    })
    expect(decision._tag).toBe("Allowed")
  })

  test("Case C — Recovery succeeds (initial exceeds, post-recovery fits)", () => {
    // Initial: Available 10,000, Base: 9,500, Safe: 11,400
    const contextLimit = contextLimitFor(10_000)
    const initialAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 9_500,
    })
    expect(initialAssessment.fits).toBe(false)

    // Initial decision initiates recovery
    let canRecover = true
    const initialDecision = ContextBudget.decide({
      assessment: initialAssessment,
      canRecover,
    })
    expect(initialDecision._tag).toBe("Recover")

    // Recovery runs: bounded so canRecover becomes false
    canRecover = false
    const postRecoveryEstimatedTokens = 6_000

    // Recalculate estimate after recovery
    const recalculatedAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: postRecoveryEstimatedTokens,
    })
    expect(recalculatedAssessment.estimatedTokens).toBe(6_000)
    expect(recalculatedAssessment.safeEstimate).toBe(7_200) // 6,000 * 1.2
    expect(recalculatedAssessment.fits).toBe(true)

    // Dispatch allowed after recalculation
    const recalculatedDecision = ContextBudget.decide({
      assessment: recalculatedAssessment,
      canRecover,
    })
    expect(recalculatedDecision._tag).toBe("Allowed")
  })

  test("Case D — Recovery fails (safe estimate remains above budget)", () => {
    // Initial: Available 10,000, Base: 12,000, Safe: 14,400
    const contextLimit = contextLimitFor(10_000)
    const initialAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 12_000,
    })
    expect(initialAssessment.fits).toBe(false)

    // Initial decision triggers recovery
    let canRecover = true
    const initialDecision = ContextBudget.decide({
      assessment: initialAssessment,
      canRecover,
    })
    expect(initialDecision._tag).toBe("Recover")

    // Recovery runs but only reduces base to 9,000 (Safe = 10,800 > 10,000)
    canRecover = false // Bounded: cannot recover again
    const postRecoveryEstimatedTokens = 9_000

    // Recalculate after recovery
    const recalculatedAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: postRecoveryEstimatedTokens,
    })
    expect(recalculatedAssessment.safeEstimate).toBe(10_800)
    expect(recalculatedAssessment.fits).toBe(false)

    // Recovery exhausted: controlled context-overflow error, provider NOT called
    const recalculatedDecision = ContextBudget.decide({
      assessment: recalculatedAssessment,
      canRecover,
    })
    expect(recalculatedDecision._tag).toBe("Overflow")
    if (recalculatedDecision._tag === "Overflow") {
      expect(recalculatedDecision.error.type).toBe("context-overflow")
      expect(recalculatedDecision.error.message).toContain("10800")
    }
  })

  test("Case E — Recovery cannot run (initial safe estimate exceeds budget)", () => {
    // Initial: Available 10,000, Base: 9,500, Safe: 11,400, canRecover: false
    const contextLimit = contextLimitFor(10_000)
    const assessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 9_500,
    })
    expect(assessment.fits).toBe(false)

    // Recovery unavailable: controlled context-overflow error immediately
    const decision = ContextBudget.decide({
      assessment,
      canRecover: false,
    })
    expect(decision._tag).toBe("Overflow")
    if (decision._tag === "Overflow") {
      expect(decision.error.type).toBe("context-overflow")
    }
  })

  test("Boundary equality and off-by-one verification", () => {
    const contextLimit = contextLimitFor(10_000)

    // Exact equality: safeEstimate === availableTokens (10,000 tokens)
    // 8333.33 * 1.2 = 9999.996 -> ceil = 10,000
    const exactAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 8333.33,
    })
    expect(exactAssessment.safeEstimate).toBe(10_000)
    expect(exactAssessment.availableTokens).toBe(10_000)
    expect(exactAssessment.fits).toBe(true) // Exact equality fits

    const exactDecision = ContextBudget.decide({
      assessment: exactAssessment,
      canRecover: false,
    })
    expect(exactDecision._tag).toBe("Allowed")

    // Off-by-one: safeEstimate = 10,001 (exceeds by 1 token)
    // 8334 * 1.2 = 10000.8 -> ceil = 10001
    const exceedAssessment = ContextBudget.assess({
      contextLimit,
      outputLimit: DEFAULT_OUTPUT,
      headroom: HEADROOM,
      estimatedTokens: 8334,
    })
    expect(exceedAssessment.safeEstimate).toBe(10_001)
    expect(exceedAssessment.availableTokens).toBe(10_000)
    expect(exceedAssessment.fits).toBe(false) // Exceeds by 1 token

    const exceedDecision = ContextBudget.decide({
      assessment: exceedAssessment,
      canRecover: false,
    })
    expect(exceedDecision._tag).toBe("Overflow")
  })

  test("Unknown-model handling cannot produce an unlimited context budget", () => {
    // Missing/undefined contextLimit
    const undefinedLimit = ContextBudget.assess({
      contextLimit: undefined,
      estimatedTokens: 100,
    })
    expect(undefinedLimit.contextLimit).toBe(0)
    expect(undefinedLimit.availableTokens).toBe(0)
    expect(undefinedLimit.fits).toBe(false)

    // Zero contextLimit
    const zeroLimit = ContextBudget.assess({
      contextLimit: 0,
      estimatedTokens: 100,
    })
    expect(zeroLimit.availableTokens).toBe(0)
    expect(zeroLimit.fits).toBe(false)

    // Negative contextLimit
    const negativeLimit = ContextBudget.assess({
      contextLimit: -5000,
      estimatedTokens: 100,
    })
    expect(negativeLimit.availableTokens).toBe(0)
    expect(negativeLimit.fits).toBe(false)

    // NaN contextLimit
    const nanLimit = ContextBudget.assess({
      contextLimit: Number.NaN,
      estimatedTokens: 100,
    })
    expect(nanLimit.availableTokens).toBe(0)
    expect(nanLimit.fits).toBe(false)

    // Infinite contextLimit (must not allow Infinity)
    const infLimit = ContextBudget.assess({
      contextLimit: Number.POSITIVE_INFINITY,
      estimatedTokens: 100,
    })
    expect(infLimit.availableTokens).toBe(0)
    expect(infLimit.fits).toBe(false)
  })
})

