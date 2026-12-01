/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Safe Context Truncator
 *
 * Implements intelligent, structure-aware truncation when a high-value context item
 * exceeds the remaining token budget. Preserves headers, signatures, and provenance,
 * while transparently marking omitted content. Never destructively truncates mandatory items.
 */

import type { TokenEstimator } from "./token-estimator.ts"
import type { ContextItem, TruncatedItemRecord } from "./types.js"

export const MIN_USABLE_TRUNCATION_TOKENS = 50

export interface TruncationOutcome {
  readonly truncatedItem: ContextItem
  readonly record: TruncatedItemRecord
}

/**
 * Handles structure-aware truncation of code, prose, and metadata items.
 */
export class ContextTruncator {
  constructor(private readonly estimator: TokenEstimator) {}

  /**
   * Attempts to truncate a context item so its estimated tokens fit within maxAllowedTokens.
   * Returns null if the item cannot be meaningfully truncated within the target budget.
   */
  public truncateToFit(item: ContextItem, maxAllowedTokens: number): TruncationOutcome | null {
    // Invariant: Mandatory items must never be destructively truncated
    if (item.isMandatory) {
      return null
    }

    // Invariant: If allowable budget is too small for a meaningful snippet, reject
    if (maxAllowedTokens < MIN_USABLE_TRUNCATION_TOKENS) {
      return null
    }

    const originalTokens = item.estimatedTokens
    if (originalTokens <= maxAllowedTokens) {
      return null // No truncation needed
    }

    let truncatedContent: string
    let omittedLines = 0

    switch (item.sourceType) {
      case "retrieved_file":
      case "active_file":
      case "related_test":
        {
          const targetRange = this.resolveTargetLineRange(item)
          const codeResult = this.truncateSourceCode(item.content, item.sourcePath, maxAllowedTokens, targetRange)
          if (!codeResult) return null
          truncatedContent = codeResult.content
          omittedLines = codeResult.omittedLines
        }
        break

      case "symbol_definition":
      case "exact_symbol":
        {
          const symbolResult = this.truncateSymbolCode(item.content, maxAllowedTokens)
          if (!symbolResult) return null
          truncatedContent = symbolResult.content
          omittedLines = symbolResult.omittedLines
        }
        break

      case "architecture_decision":
      case "project_convention":
      case "project_topology":
      case "diagnostic_error":
      default:
        {
          const textResult = this.truncateProseOrMarkdown(item.content, maxAllowedTokens)
          if (!textResult) return null
          truncatedContent = textResult.content
          omittedLines = textResult.omittedLines
        }
        break
    }

    let newTokens = this.estimator.estimate(truncatedContent, "code")
    if (newTokens > maxAllowedTokens) {
      // Secondary safety check: if line-based truncation still slightly overshot,
      // focus tightly on the target lines or perform graceful fallback
      const targetRange = this.resolveTargetLineRange(item)
      if (
        targetRange &&
        (item.sourceType === "retrieved_file" ||
          item.sourceType === "active_file" ||
          item.sourceType === "related_test")
      ) {
        const lines = item.content.split("\n")
        const focusedSnippet = lines.slice(Math.max(0, targetRange.start - 1), targetRange.end).join("\n")
        const fallbackNotice = `// ... [lines 1-${Math.max(1, targetRange.start - 1)} omitted] ...\n${focusedSnippet}\n// ... [subsequent lines omitted; see full file at ${item.sourcePath ?? "source"}] ...`
        const fallbackTokens = this.estimator.estimate(fallbackNotice, "code")
        if (fallbackTokens <= maxAllowedTokens) {
          truncatedContent = fallbackNotice
          newTokens = fallbackTokens
          omittedLines = lines.length - (targetRange.end - targetRange.start + 1)
        } else {
          return null
        }
      } else {
        return null
      }
    }

    const truncatedItem: ContextItem = {
      ...item,
      content: truncatedContent,
      estimatedTokens: newTokens,
      truncationStatus: "partial",
      metadata: {
        ...item.metadata,
        isTruncated: true,
        originalTokens,
        omittedLines,
      },
    }

    const record: TruncatedItemRecord = {
      itemId: item.id,
      sourcePath: item.sourcePath,
      originalTokens,
      truncatedTokens: newTokens,
      omittedLines,
      reason: `Truncated from ${originalTokens} to ${newTokens} tokens to fit remaining budget (${maxAllowedTokens})`,
    }

    return { truncatedItem, record }
  }

  /**
   * Resolves target line range or relevant focal region for relevance-aware truncation.
   */
  private resolveTargetLineRange(item: ContextItem): { start: number; end: number } | null {
    if (item.provenance.lineRange) {
      return item.provenance.lineRange
    }

    if (typeof item.metadata?.startLine === "number") {
      const start = item.metadata.startLine
      const end = typeof item.metadata?.endLine === "number" ? item.metadata.endLine : start + 15
      return { start, end }
    }

    if (typeof item.metadata?.cursorLine === "number") {
      return { start: Math.max(1, item.metadata.cursorLine - 5), end: item.metadata.cursorLine + 10 }
    }

    if (typeof item.metadata?.line === "number") {
      return { start: Math.max(1, item.metadata.line - 5), end: item.metadata.line + 10 }
    }

    // Try finding matched query terms in lines
    if (item.provenance.matchedTerms && item.provenance.matchedTerms.length > 0) {
      const lines = item.content.split("\n")
      const lowerTerms = item.provenance.matchedTerms.map((t) => t.toLowerCase())
      for (let i = 0; i < lines.length; i++) {
        const lineLower = lines[i].toLowerCase()
        if (lowerTerms.some((t) => lineLower.includes(t))) {
          return { start: Math.max(1, i - 4), end: Math.min(lines.length, i + 15) }
        }
      }
    }

    return null
  }

  /**
   * Truncates source code while preserving top imports/declarations, relevant middle focal regions,
   * and bottom exports.
   */
  private truncateSourceCode(
    source: string,
    filePath?: string,
    maxTokens?: number,
    targetRange?: { start: number; end: number } | null,
  ): { content: string; omittedLines: number } | null {
    const lines = source.split("\n")

    // Handle single-line / no-newline edge cases
    if (lines.length <= 1) {
      if (source.length <= 100) return null
      const maxChars = Math.floor((maxTokens ?? 50) * 2.0)
      const keepChars = Math.min(source.length - 10, Math.max(40, maxChars - 40))
      const candidate = `${source.slice(0, keepChars)}\n// ... [truncated content to fit budget] ...`
      return { content: candidate, omittedLines: 0 }
    }

    if (lines.length <= 15) {
      return null // File is already short; line truncation not suitable
    }

    // If a specific target line range is identified, anchor the truncation around it
    if (targetRange && targetRange.start > 0) {
      const totalLines = lines.length
      const { start: targetStart, end: targetEnd } = targetRange

      // Case 1: Target is near top
      if (targetStart <= 25) {
        const keepCount = Math.min(totalLines - 5, Math.max(targetEnd + 5, 25))
        const bottomCount = Math.min(5, Math.floor(totalLines * 0.05))
        const omittedCount = totalLines - (keepCount + bottomCount)
        if (omittedCount > 5) {
          const topPart = lines.slice(0, keepCount).join("\n")
          const notice = `\n// ... [${omittedCount} lines omitted to satisfy token budget; see full file at ${filePath ?? "source"}] ...\n`
          const bottomPart = lines.slice(totalLines - bottomCount).join("\n")
          return { content: topPart + notice + bottomPart, omittedLines: omittedCount }
        }
      }

      // Case 2: Target is in the middle of the file
      if (targetStart > 25 && targetEnd < totalLines - 15) {
        const topHeaderCount = Math.min(6, Math.floor(totalLines * 0.05))
        const targetMargin = Math.min(3, Math.max(1, Math.floor((maxTokens ?? 100) / 40)))
        const windowStart = Math.max(topHeaderCount + 1, targetStart - targetMargin)
        const windowEnd = Math.min(totalLines - 4, targetEnd + targetMargin)
        const bottomFooterCount = 3

        const omittedBefore = windowStart - topHeaderCount
        const omittedAfter = totalLines - bottomFooterCount - windowEnd

        if (omittedBefore > 2 && omittedAfter > 2) {
          const topPart = lines.slice(0, topHeaderCount).join("\n")
          const notice1 = `\n// ... [${omittedBefore} lines omitted] ...\n`
          const middlePart = lines.slice(windowStart, windowEnd).join("\n")
          const notice2 = `\n// ... [${omittedAfter} lines omitted; see full file at ${filePath ?? "source"}] ...\n`
          const bottomPart = lines.slice(totalLines - bottomFooterCount).join("\n")
          return {
            content: topPart + notice1 + middlePart + notice2 + bottomPart,
            omittedLines: omittedBefore + omittedAfter,
          }
        }
      }

      // Case 3: Target is near bottom
      if (targetEnd >= totalLines - 15) {
        const topHeaderCount = 10
        const windowStart = Math.max(topHeaderCount + 1, targetStart - 6)
        const omittedCount = windowStart - topHeaderCount
        if (omittedCount > 5) {
          const topPart = lines.slice(0, topHeaderCount).join("\n")
          const notice = `\n// ... [${omittedCount} lines omitted to satisfy token budget] ...\n`
          const bottomPart = lines.slice(windowStart).join("\n")
          return { content: topPart + notice + bottomPart, omittedLines: omittedCount }
        }
      }
    }

    // Default: balanced top + bottom truncation
    const topCount = Math.min(25, Math.floor(lines.length * 0.3))
    const bottomCount = Math.min(5, Math.floor(lines.length * 0.1))

    const omittedCount = lines.length - (topCount + bottomCount)
    if (omittedCount <= 5) return null

    const topLines = lines.slice(0, topCount)
    const bottomLines = lines.slice(lines.length - bottomCount)

    const notice = `\n// ... [${omittedCount} lines omitted to satisfy token budget; see full file at ${filePath ?? "source"}] ...\n`
    const candidate = topLines.join("\n") + notice + bottomLines.join("\n")

    return {
      content: candidate,
      omittedLines: omittedCount,
    }
  }

  /**
   * Truncates symbols by collapsing function/method bodies.
   */
  private truncateSymbolCode(source: string, maxTokens: number): { content: string; omittedLines: number } | null {
    const lines = source.split("\n")
    if (lines.length <= 6) return null

    // Keep the signature line(s) and replace body with placeholder
    const firstLine = lines[0]
    const candidate = `${firstLine}\n  // ... [implementation details omitted to fit token budget] ...\n}`

    return {
      content: candidate,
      omittedLines: lines.length - 2,
    }
  }

  /**
   * Truncates prose or markdown at paragraph boundaries.
   */
  private truncateProseOrMarkdown(text: string, maxTokens: number): { content: string; omittedLines: number } | null {
    const paragraphs = text.split("\n\n")
    if (paragraphs.length <= 1) {
      // Single long paragraph: truncate at sentence or line boundary
      const lines = text.split("\n")
      if (lines.length <= 4) return null
      const keepLines = lines.slice(0, Math.max(3, Math.floor(lines.length / 2)))
      const omitted = lines.length - keepLines.length
      const candidate = `${keepLines.join("\n")}\n\n[... ${omitted} lines omitted to fit token budget ...]`
      return { content: candidate, omittedLines: omitted }
    }

    const kept: string[] = []
    let currentTokens = 0

    for (const p of paragraphs) {
      const pTokens = this.estimator.estimate(p, "markdown")
      if (currentTokens + pTokens + 20 > maxTokens) break
      kept.push(p)
      currentTokens += pTokens
    }

    if (kept.length === 0) return null

    const omitted = paragraphs.length - kept.length
    const candidate = `${kept.join("\n\n")}\n\n[... ${omitted} sections omitted to satisfy token budget ...]`

    return {
      content: candidate,
      omittedLines: omitted,
    }
  }
}
