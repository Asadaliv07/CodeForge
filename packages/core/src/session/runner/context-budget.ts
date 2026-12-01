export * as ContextBudget from "./context-budget.js"

export const HEADROOM = 1024
export const SAFETY_MULTIPLIER = 1.2
export const DEFAULT_OUTPUT_LIMIT = 4096

export interface BudgetAssessment {
  readonly contextLimit: number
  readonly outputLimit: number
  readonly headroom: number
  readonly availableTokens: number
  readonly estimatedTokens: number
  readonly safeEstimate: number
  readonly fits: boolean
}

/**
 * Assesses the context budget for a model request.
 *
 * Guarantees:
 * - Unknown or invalid model limits (undefined, NaN, <= 0) produce availableTokens = 0,
 *   never an unlimited context budget.
 * - The safety-adjusted estimate (base * 1.2) strictly governs whether the prompt fits.
 * - Exact boundary equality (safeEstimate === availableTokens) is treated as fitting (no off-by-one).
 */
export const assess = (input: {
  readonly contextLimit?: number
  readonly outputLimit?: number
  readonly headroom?: number
  readonly estimatedTokens: number
  readonly multiplier?: number
}): BudgetAssessment => {
  const contextLimit =
    typeof input.contextLimit === "number" && Number.isFinite(input.contextLimit) && input.contextLimit > 0
      ? input.contextLimit
      : 0
  const outputLimit =
    typeof input.outputLimit === "number" && Number.isFinite(input.outputLimit) && input.outputLimit > 0
      ? input.outputLimit
      : DEFAULT_OUTPUT_LIMIT
  const headroom = input.headroom ?? HEADROOM
  const availableTokens = Math.max(0, contextLimit - outputLimit - headroom)
  const estimatedTokens = Math.max(0, Math.round(input.estimatedTokens))
  const multiplier = input.multiplier ?? SAFETY_MULTIPLIER
  const safeEstimate = Math.ceil(estimatedTokens * multiplier)
  const fits = safeEstimate <= availableTokens

  return {
    contextLimit,
    outputLimit,
    headroom,
    availableTokens,
    estimatedTokens,
    safeEstimate,
    fits,
  }
}

export type EnforcementDecision =
  | { readonly _tag: "Allowed"; readonly assessment: BudgetAssessment }
  | { readonly _tag: "Recover"; readonly assessment: BudgetAssessment }
  | {
      readonly _tag: "Overflow"
      readonly assessment: BudgetAssessment
      readonly error: { readonly type: "context-overflow"; readonly message: string }
    }

/**
 * Evaluates the enforcement decision for a budget assessment.
 *
 * Enforcement Policy:
 * 1. If safeEstimate <= availableTokens, provider dispatch is allowed.
 * 2. If safeEstimate > availableTokens and recovery is available (canRecover: true),
 *    returns Recover to trigger bounded compaction.
 * 3. If safeEstimate > availableTokens and recovery cannot run (canRecover: false),
 *    returns Overflow with a controlled context-overflow error.
 * 4. Never allows direct provider dispatch when safeEstimate > availableTokens,
 *    even if base estimatedTokens <= availableTokens.
 */
export const decide = (input: {
  readonly assessment: BudgetAssessment
  readonly canRecover: boolean
}): EnforcementDecision => {
  if (input.assessment.fits) {
    return { _tag: "Allowed", assessment: input.assessment }
  }

  if (input.canRecover) {
    return { _tag: "Recover", assessment: input.assessment }
  }

  return {
    _tag: "Overflow",
    assessment: input.assessment,
    error: {
      type: "context-overflow",
      message: `Prompt estimated at ${input.assessment.safeEstimate} tokens (safe estimate: ${input.assessment.estimatedTokens} base * ${SAFETY_MULTIPLIER}) exceeds available context budget of ${input.assessment.availableTokens} tokens (${input.assessment.contextLimit} limit - ${input.assessment.outputLimit} output - ${input.assessment.headroom} headroom)`,
    },
  }
}

