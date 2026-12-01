/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Token Budget Manager
 *
 * Implements deterministic token budget management accounting for model context windows,
 * reserved completion output tokens, safety headroom, and mandatory vs optional allocations.
 */

import type { NormalizedModelCapabilities } from "../../routing/types.js"
import type { BudgetConfig, ContextBudget } from "./types.js"

export const DEFAULT_CONTEXT_WINDOW = 8_192
export const DEFAULT_RESERVED_OUTPUT = 4_096
export const MIN_RESERVED_OUTPUT = 1_024
export const MAX_RESERVED_OUTPUT = 32_000
export const DEFAULT_SAFETY_MARGIN_PERCENT = 0.15 // 15% headroom
export const DEFAULT_MAX_CONTEXT_SHARE = 0.7 // Context should not exceed 70% of total window
export const MIN_CONTEXT_FLOOR = 512 // Minimum emergency floor for constrained models

/**
 * Manages the token budget allocation for context assembly.
 */
export class ContextBudgetManager {
  public readonly modelContextWindow: number
  public readonly reservedOutputTokens: number
  public readonly safetyMarginPercent: number
  public readonly safetyMarginTokens: number
  public readonly maxContextTokens: number

  private allocatedMandatory = 0
  private allocatedOptional = 0
  private isMandatoryOverflowState = false
  private warnings: string[] = []

  constructor(modelCapabilities?: Partial<NormalizedModelCapabilities>, config?: BudgetConfig) {
    // 1. Resolve total model context window
    const rawWindow = config?.contextWindow ?? modelCapabilities?.contextWindow ?? DEFAULT_CONTEXT_WINDOW

    // Sanitize: must be a positive finite integer, minimum physical floor is 64 tokens
    const sanitizedWindow =
      typeof rawWindow === "number" && Number.isFinite(rawWindow) && rawWindow > 0
        ? Math.floor(rawWindow)
        : DEFAULT_CONTEXT_WINDOW

    this.modelContextWindow = sanitizedWindow

    // 2. Resolve reserved output tokens
    const rawOutput = config?.reservedOutputTokens ?? modelCapabilities?.maxOutputTokens ?? DEFAULT_RESERVED_OUTPUT

    const sanitizedOutput =
      typeof rawOutput === "number" && Number.isFinite(rawOutput) && rawOutput > 0
        ? Math.floor(rawOutput)
        : DEFAULT_RESERVED_OUTPUT

    const configuredMinOutput = config?.minReservedOutputTokens ?? MIN_RESERVED_OUTPUT
    const sanitizedMinOutput =
      typeof configuredMinOutput === "number" && Number.isFinite(configuredMinOutput) && configuredMinOutput > 0
        ? Math.floor(configuredMinOutput)
        : MIN_RESERVED_OUTPUT

    // When total window is small or output > context, clamp reserved output so context space is not starved
    const maxOutputShare = Math.max(16, Math.floor(this.modelContextWindow * 0.4))
    const effectiveMinOutput = Math.min(sanitizedMinOutput, maxOutputShare)
    const effectiveOutput = Math.min(sanitizedOutput, maxOutputShare)

    this.reservedOutputTokens = Math.min(MAX_RESERVED_OUTPUT, Math.max(effectiveMinOutput, effectiveOutput))

    // 3. Resolve safety margin
    const rawMargin = config?.safetyMarginPercent ?? DEFAULT_SAFETY_MARGIN_PERCENT
    const sanitizedMargin =
      typeof rawMargin === "number" && Number.isFinite(rawMargin) && rawMargin > 0
        ? rawMargin
        : DEFAULT_SAFETY_MARGIN_PERCENT

    this.safetyMarginPercent = Math.min(0.3, Math.max(0.05, sanitizedMargin))

    // 4. Calculate maximum allowable context tokens
    const rawMaxShare = config?.maxContextShare ?? DEFAULT_MAX_CONTEXT_SHARE
    const maxShare =
      typeof rawMaxShare === "number" && Number.isFinite(rawMaxShare) && rawMaxShare > 0
        ? Math.min(0.95, Math.max(0.2, rawMaxShare))
        : DEFAULT_MAX_CONTEXT_SHARE

    const ceilingByShare = Math.floor(this.modelContextWindow * maxShare)

    const windowRemainingAfterOutput = Math.max(16, this.modelContextWindow - this.reservedOutputTokens)
    const marginTokens = Math.floor(windowRemainingAfterOutput * this.safetyMarginPercent)
    this.safetyMarginTokens = marginTokens

    const netAllowable = Math.max(16, windowRemainingAfterOutput - marginTokens)
    const calculatedLimit = Math.min(ceilingByShare, netAllowable)

    // Guarantee a safe usable floor even under constrained models,
    // but NEVER exceed the actual model capacity or available space after output
    const capacityCeiling = Math.max(16, this.modelContextWindow - this.reservedOutputTokens)
    const effectiveFloor = Math.min(MIN_CONTEXT_FLOOR, capacityCeiling)

    if (calculatedLimit < effectiveFloor) {
      this.maxContextTokens = effectiveFloor
      this.warnings.push(
        `Model context window (${this.modelContextWindow}) is critically small. Context budget bounded to constrained floor (${effectiveFloor} tokens, capped by model capacity).`,
      )
    } else {
      this.maxContextTokens = calculatedLimit
      if (this.isConstrained) {
        this.warnings.push(
          `Model context window (${this.modelContextWindow}) is constrained. Available context budget is ${calculatedLimit} tokens.`,
        )
      }
    }
  }

  /**
   * Remaining tokens available in the context budget.
   */
  public get remainingTokens(): number {
    return Math.max(0, this.maxContextTokens - (this.allocatedMandatory + this.allocatedOptional))
  }

  /**
   * Total tokens consumed so far.
   */
  public get usedTokens(): number {
    return this.allocatedMandatory + this.allocatedOptional
  }

  /**
   * Tokens allocated to mandatory items.
   */
  public get mandatoryTokens(): number {
    return this.allocatedMandatory
  }

  /**
   * Tokens allocated to optional items.
   */
  public get optionalTokens(): number {
    return this.allocatedOptional
  }

  /**
   * Diagnostics warnings accumulated during budgeting.
   */
  public get budgetWarnings(): readonly string[] {
    return this.warnings
  }

  /**
   * Whether the budget is critically constrained (< 2048 net tokens).
   */
  public get isConstrained(): boolean {
    return this.maxContextTokens < 2_048
  }

  /**
   * Whether mandatory context items alone exceeded the total context budget.
   */
  public get isMandatoryOverflow(): boolean {
    return this.isMandatoryOverflowState
  }

  /**
   * Checks whether a specific token amount fits within the remaining context budget.
   */
  public canFit(tokens: number): boolean {
    if (tokens <= 0) return true
    return this.remainingTokens >= tokens
  }

  /**
   * Allocates tokens for a mandatory context item.
   * Mandatory items are strictly recorded even if they exceed remaining budget,
   * though warnings and explicit overflow state are flagged if overflow occurs.
   */
  public allocateMandatory(tokens: number): boolean {
    if (tokens <= 0) return true
    this.allocatedMandatory += tokens

    if (this.allocatedMandatory > this.maxContextTokens) {
      this.isMandatoryOverflowState = true
      this.warnings.push(
        `Mandatory context items (${this.allocatedMandatory} tokens) exceeded total context budget (${this.maxContextTokens} tokens). Mandatory items are preserved without destructive truncation.`,
      )
      return false
    }
    return true
  }

  /**
   * Allocates tokens for an optional context item.
   * Fails and returns false if remaining budget is insufficient.
   */
  public allocateOptional(tokens: number): boolean {
    if (tokens <= 0) return true
    if (!this.canFit(tokens)) {
      return false
    }
    this.allocatedOptional += tokens
    return true
  }

  /**
   * Deallocates previously allocated optional tokens (e.g. when replacing with a truncated version).
   */
  public releaseOptional(tokens: number): void {
    if (tokens <= 0) return
    this.allocatedOptional = Math.max(0, this.allocatedOptional - tokens)
  }

  /**
   * Generates a snapshot of the current budget state.
   */
  public toSnapshot(): ContextBudget {
    return {
      modelContextWindow: this.modelContextWindow,
      reservedOutputTokens: this.reservedOutputTokens,
      safetyMarginTokens: this.safetyMarginTokens,
      safetyMarginPercent: this.safetyMarginPercent,
      maxContextTokens: this.maxContextTokens,
      allocatedMandatoryTokens: this.allocatedMandatory,
      allocatedOptionalTokens: this.allocatedOptional,
      usedTokens: this.usedTokens,
      remainingTokens: this.remainingTokens,
      isConstrained: this.isConstrained,
      isMandatoryOverflow: this.isMandatoryOverflowState,
    }
  }
}
