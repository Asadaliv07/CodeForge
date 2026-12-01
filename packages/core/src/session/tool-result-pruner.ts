/**
 * OpenForge Local LLM & Agent Subsystem
 * FEAT-DSH-001: Deterministic Tool Result Pruner
 *
 * Provides a pure, deterministic, model-free transcript pruner for tool results.
 * Prevents context-window bloat and token exhaustion during multi-turn agent sessions
 * by pruning oversized past tool outputs into head + marker + tail while preserving
 * full original fidelity in the SQLite database and UI.
 *
 * Unicode-safe: Slices strictly by Unicode code points to prevent broken surrogate pairs.
 * Non-destructive: Operates solely on the in-memory transcript during model request assembly.
 */

import {
  AssistantMessage,
  type LLMRequest,
  ToolMessage,
  type ToolResultPart,
} from "@opencode/ai/effect"
import type { Content as ToolContent } from "@opencode/schema/tool"

/** Configuration for deterministic tool-result pruning. */
export interface ToolResultPrunerConfig {
  /**
   * Prune when total text in a tool result exceeds this many Unicode code points.
   * Defaults to 8,192 (~2,000 tokens).
   */
  readonly thresholdChars?: number

  /**
   * Maximum leading Unicode code points retained.
   * Defaults to 3,072 (~750 tokens). Preserves command invocation, imports, headers, and start of file.
   */
  readonly headChars?: number

  /**
   * Maximum trailing Unicode code points retained.
   * Defaults to 1,024 (~250 tokens). Preserves exit codes, summary stats, stack traces, and end of output.
   */
  readonly tailChars?: number

  /**
   * Number of most recent tool results to protect from normal pruning.
   * Defaults to 1 (preserves the most recent tool output in full fidelity).
   */
  readonly recentProtectionCount?: number

  /**
   * Emergency threshold above which even recently protected tool results are pruned.
   * Defaults to 65,536 (~16,000 tokens) to prevent catastrophic context exhaustion on local models.
   */
  readonly emergencyThresholdChars?: number

  /**
   * Optional context window token limit of the target model.
   * When provided for small-context models (<16k tokens), thresholds scale down proportionally.
   */
  readonly contextWindowTokens?: number

  /**
   * Whether pruning is active. Defaults to true.
   */
  readonly enabled?: boolean
}

/** Fully resolved, immutable pruning configuration. */
export interface ResolvedPrunerConfig {
  readonly thresholdChars: number
  readonly headChars: number
  readonly tailChars: number
  readonly recentProtectionCount: number
  readonly emergencyThresholdChars: number
  readonly contextWindowTokens?: number
  readonly enabled: boolean
}

/** Default configuration parameters for coding agent tool outputs. */
export const DEFAULTS: ResolvedPrunerConfig = Object.freeze({
  thresholdChars: 8_192,
  headChars: 3_072,
  tailChars: 1_024,
  recentProtectionCount: 1,
  emergencyThresholdChars: 65_536,
  enabled: true,
})

/**
 * Counts Unicode code points without splitting surrogate pairs.
 * @param text - Input string to measure.
 * @returns Total count of Unicode code points.
 */
export function codePointLength(text: string): number {
  return Array.from(text).length
}

/**
 * Validates and resolves pruning configuration with deep immutability.
 * @param config - Optional user or caller configuration.
 * @returns Validated, detached, deeply immutable configuration.
 */
export function resolveConfig(config?: ToolResultPrunerConfig): ResolvedPrunerConfig {
  if (!config) return DEFAULTS

  let thresholdChars = config.thresholdChars ?? DEFAULTS.thresholdChars
  let headChars = config.headChars ?? DEFAULTS.headChars
  let tailChars = config.tailChars ?? DEFAULTS.tailChars
  const recentProtectionCount = config.recentProtectionCount ?? DEFAULTS.recentProtectionCount
  let emergencyThresholdChars = config.emergencyThresholdChars ?? DEFAULTS.emergencyThresholdChars
  const enabled = config.enabled ?? DEFAULTS.enabled

  // Adaptive threshold scaling for constrained context models (< 16k tokens)
  if (config.contextWindowTokens && config.contextWindowTokens < 16_384) {
    const maxCharsForWindow = Math.floor(config.contextWindowTokens * 0.6)
    if (thresholdChars > maxCharsForWindow) {
      thresholdChars = Math.max(1_024, maxCharsForWindow)
      headChars = Math.floor(thresholdChars * 0.4)
      tailChars = Math.floor(thresholdChars * 0.2)
      emergencyThresholdChars = Math.max(thresholdChars, Math.floor(config.contextWindowTokens * 1.5))
    }
  }

  if (!Number.isInteger(thresholdChars) || thresholdChars <= 0) {
    throw new Error(`ToolResultPruner: thresholdChars (${thresholdChars}) must be a positive integer`)
  }
  if (!Number.isInteger(headChars) || headChars < 0) {
    throw new Error(`ToolResultPruner: headChars (${headChars}) must be a non-negative integer`)
  }
  if (!Number.isInteger(tailChars) || tailChars < 0) {
    throw new Error(`ToolResultPruner: tailChars (${tailChars}) must be a non-negative integer`)
  }
  if (!Number.isInteger(recentProtectionCount) || recentProtectionCount < 0) {
    throw new Error(`ToolResultPruner: recentProtectionCount (${recentProtectionCount}) must be a non-negative integer`)
  }
  if (!Number.isInteger(emergencyThresholdChars) || emergencyThresholdChars < thresholdChars) {
    throw new Error(
      `ToolResultPruner: emergencyThresholdChars (${emergencyThresholdChars}) must be >= thresholdChars (${thresholdChars})`,
    )
  }

  const minEmitted = headChars + tailChars
  if (minEmitted >= thresholdChars) {
    throw new Error(
      `ToolResultPruner: headChars (${headChars}) + tailChars (${tailChars}) must be strictly less than thresholdChars (${thresholdChars})`,
    )
  }

  return Object.freeze({
    thresholdChars,
    headChars,
    tailChars,
    recentProtectionCount,
    emergencyThresholdChars,
    contextWindowTokens: config.contextWindowTokens,
    enabled,
  })
}

/**
 * Generates an informative, transparent pruning marker.
 * Informs the agent of how many characters were omitted and how to retrieve full content if needed.
 */
export function formatPruneMarker(omittedChars: number, toolName?: string): string {
  const toolDescriptor = toolName ? ` from tool "${toolName}"` : ""
  return `\n\n[... tool result middle pruned (${omittedChars.toLocaleString()} characters omitted)${toolDescriptor}. Full output preserved in session log ...]\n\n`
}

export interface PruneTextOutcome {
  readonly text: string
  readonly pruned: boolean
  readonly charsRemoved: number
}

/**
 * Slices a single text string by Unicode code points into head + marker + tail.
 * Guaranteed not to split surrogate pairs.
 */
export function pruneText(text: string, config: ResolvedPrunerConfig, toolName?: string): PruneTextOutcome {
  // Idempotency: if already pruned, do not prune again
  if (text.includes("[... tool result middle pruned")) {
    return { text, pruned: false, charsRemoved: 0 }
  }

  const points = Array.from(text)
  const totalChars = points.length

  if (totalChars <= config.thresholdChars) {
    return { text, pruned: false, charsRemoved: 0 }
  }

  const headPoints = points.slice(0, config.headChars)
  const tailPoints = points.slice(totalChars - config.tailChars)
  const omittedCount = totalChars - config.headChars - config.tailChars
  const marker = formatPruneMarker(omittedCount, toolName)

  const prunedText = headPoints.join("") + marker + tailPoints.join("")
  const charsAfter = codePointLength(prunedText)

  // Invariant: replacement must be strictly smaller than original
  if (charsAfter >= totalChars) {
    return { text, pruned: false, charsRemoved: 0 }
  }

  const charsRemoved = totalChars - charsAfter

  return {
    text: prunedText,
    pruned: true,
    charsRemoved: Math.max(0, charsRemoved),
  }
}

export interface PruneBlocksOutcome {
  readonly content: ToolContent[]
  readonly pruned: boolean
  readonly charsRemoved: number
}

/**
 * Prunes an array of Tool.Content blocks (text and file parts).
 * Preserves non-text blocks (e.g. FileContent) in their exact relative positions.
 */
export function pruneContentBlocks(
  blocks: ReadonlyArray<ToolContent>,
  config: ResolvedPrunerConfig,
  toolName?: string,
): PruneBlocksOutcome {
  // 1. Measure total text code points across text blocks
  let totalTextChars = 0
  for (const block of blocks) {
    if (block.type === "text") {
      totalTextChars += codePointLength(block.text)
    }
  }

  if (totalTextChars <= config.thresholdChars) {
    return { content: [...blocks], pruned: false, charsRemoved: 0 }
  }

  const removedStart = config.headChars
  const removedEnd = totalTextChars - config.tailChars
  const prunedBlocks: ToolContent[] = []
  let consumed = 0
  let markerInserted = false
  const marker = formatPruneMarker(totalTextChars - config.headChars - config.tailChars, toolName)

  for (const block of blocks) {
    if (block.type !== "text") {
      prunedBlocks.push(block)
      continue
    }

    const points = Array.from(block.text)
    const blockStart = consumed
    const blockEnd = blockStart + points.length

    const headEnd = Math.min(points.length, Math.max(0, removedStart - blockStart))
    const tailStart = Math.min(points.length, Math.max(0, removedEnd - blockStart))
    const intersectsRemoved = blockStart < removedEnd && blockEnd > removedStart

    const blockMarker = intersectsRemoved && !markerInserted ? marker : ""
    if (blockMarker.length > 0) {
      markerInserted = true
    }

    const newText = points.slice(0, headEnd).join("") + blockMarker + points.slice(tailStart).join("")
    if (newText.length > 0) {
      prunedBlocks.push({ ...block, text: newText })
    }
    consumed = blockEnd
  }

  let charsAfter = 0
  for (const b of prunedBlocks) {
    if (b.type === "text") charsAfter += codePointLength(b.text)
  }

  return {
    content: prunedBlocks,
    pruned: true,
    charsRemoved: Math.max(0, totalTextChars - charsAfter),
  }
}

export interface PruneToolResultPartOutcome {
  readonly part: ToolResultPart
  readonly pruned: boolean
  readonly charsRemoved: number
}

/**
 * Prunes a single ToolResultPart according to its result type (text, content, error, json).
 * Preserves all metadata, tool identifiers, execution status, and error structures.
 */
export function pruneToolResultPart(part: ToolResultPart, config: ResolvedPrunerConfig): PruneToolResultPartOutcome {
  const result = part.result

  switch (result.type) {
    case "text": {
      if (typeof result.value !== "string") {
        return { part, pruned: false, charsRemoved: 0 }
      }
      const outcome = pruneText(result.value, config, part.name)
      if (!outcome.pruned) return { part, pruned: false, charsRemoved: 0 }

      const updatedPart: ToolResultPart = {
        ...part,
        result: {
          ...result,
          value: outcome.text,
        },
      }
      return { part: updatedPart, pruned: true, charsRemoved: outcome.charsRemoved }
    }

    case "content": {
      if (!Array.isArray(result.value) || result.value.length === 0) {
        return { part, pruned: false, charsRemoved: 0 }
      }
      const outcome = pruneContentBlocks(result.value, config, part.name)
      if (!outcome.pruned) return { part, pruned: false, charsRemoved: 0 }

      const updatedPart: ToolResultPart = {
        ...part,
        result: {
          ...result,
          value: outcome.content,
        },
      }
      return { part: updatedPart, pruned: true, charsRemoved: outcome.charsRemoved }
    }

    case "error": {
      // In case of error results, handle string error or object error with content/message
      if (typeof result.value === "string") {
        const outcome = pruneText(result.value, config, part.name)
        if (!outcome.pruned) return { part, pruned: false, charsRemoved: 0 }
        return {
          part: {
            ...part,
            result: { ...result, value: outcome.text },
          },
          pruned: true,
          charsRemoved: outcome.charsRemoved,
        }
      }

      if (typeof result.value === "object" && result.value !== null) {
        const errObj = result.value as Record<string, unknown>
        let hasChanges = false
        let totalRemoved = 0
        const updatedObj: Record<string, unknown> = { ...errObj }

        if (Array.isArray(errObj.content)) {
          const outcome = pruneContentBlocks(errObj.content as ToolContent[], config, part.name)
          if (outcome.pruned) {
            updatedObj.content = outcome.content
            hasChanges = true
            totalRemoved += outcome.charsRemoved
          }
        }

        if (typeof errObj.message === "string") {
          const outcome = pruneText(errObj.message, config, part.name)
          if (outcome.pruned) {
            updatedObj.message = outcome.text
            hasChanges = true
            totalRemoved += outcome.charsRemoved
          }
        }

        if (hasChanges) {
          return {
            part: {
              ...part,
              result: { ...result, value: updatedObj },
            },
            pruned: true,
            charsRemoved: totalRemoved,
          }
        }
      }
      return { part, pruned: false, charsRemoved: 0 }
    }

    case "json": {
      if (typeof result.value === "string") {
        const outcome = pruneText(result.value, config, part.name)
        if (!outcome.pruned) return { part, pruned: false, charsRemoved: 0 }
        return {
          part: {
            ...part,
            result: { ...result, value: outcome.text },
          },
          pruned: true,
          charsRemoved: outcome.charsRemoved,
        }
      }
      return { part, pruned: false, charsRemoved: 0 }
    }

    default:
      return { part, pruned: false, charsRemoved: 0 }
  }
}

/**
 * Deterministically prunes tool results in a model-facing message transcript.
 *
 * Invariants:
 * 1. Database records are never mutated; only the in-memory transcript is transformed.
 * 2. Recent turns (configured by recentProtectionCount) are protected from pruning unless exceeding emergency limits.
 * 3. Error flags, exit codes, tool IDs, and non-text blocks are preserved.
 * 4. Idempotent: running repeatedly on a transcript yields identical output.
 *
 * @param messages - Model-facing message sequence.
 * @param rawConfig - Pruning configuration options.
 * @returns Transformed message sequence with pruned tool results.
 */
export function pruneToolResults(
  messages: ReadonlyArray<LLMRequest["messages"][number]>,
  rawConfig?: ToolResultPrunerConfig,
): LLMRequest["messages"] {
  const config = resolveConfig(rawConfig)
  if (!config.enabled) return messages

  // Step 1: Identify all tool results and index them from newest to oldest
  // This allows accurate enforcement of recentProtectionCount.
  type ToolResultRef = {
    messageIndex: number
    partIndex: number
    part: ToolResultPart
  }

  const toolResultRefs: ToolResultRef[] = []

  for (let mIdx = 0; mIdx < messages.length; mIdx++) {
    const message = messages[mIdx]
    if (!message) continue

    if (message.role === "tool") {
      for (let pIdx = 0; pIdx < message.content.length; pIdx++) {
        const part = message.content[pIdx]
        if (part && part.type === "tool-result") {
          toolResultRefs.push({ messageIndex: mIdx, partIndex: pIdx, part })
        }
      }
    } else if (message.role === "assistant") {
      for (let pIdx = 0; pIdx < message.content.length; pIdx++) {
        const part = message.content[pIdx]
        if (part && part.type === "tool-result") {
          toolResultRefs.push({ messageIndex: mIdx, partIndex: pIdx, part: part as ToolResultPart })
        }
      }
    }
  }

  if (toolResultRefs.length === 0) {
    return messages
  }

  // Set of parts protected by recency policy
  // The last `recentProtectionCount` tool results are protected unless they exceed emergency threshold
  const totalRefs = toolResultRefs.length
  const protectedRefs = new Set<ToolResultRef>()
  for (let i = Math.max(0, totalRefs - config.recentProtectionCount); i < totalRefs; i++) {
    const ref = toolResultRefs[i]
    if (ref) protectedRefs.add(ref)
  }

  // Step 2: Transform messages
  let anyModified = false

  const transformedMessages = messages.map((message, mIdx) => {
    switch (message.role) {
      case "system":
      case "user":
        return message

      case "tool": {
        let toolModified = false
        const newContent = message.content.map((part, pIdx) => {
          if (part.type !== "tool-result") return part

          const ref = toolResultRefs.find((r) => r.messageIndex === mIdx && r.partIndex === pIdx)
          const isProtected = ref ? protectedRefs.has(ref) : false

          // If protected by recency, only prune if exceeding emergencyThresholdChars
          const activeConfig = isProtected
            ? { ...config, thresholdChars: config.emergencyThresholdChars }
            : config

          const outcome = pruneToolResultPart(part, activeConfig)
          if (outcome.pruned) {
            toolModified = true
            anyModified = true
            return outcome.part
          }
          return part
        })

        if (!toolModified) return message
        return new ToolMessage({ ...message, content: newContent })
      }

      case "assistant": {
        let assistantModified = false
        const newContent = message.content.map((part, pIdx) => {
          if (part.type !== "tool-result") return part

          const ref = toolResultRefs.find((r) => r.messageIndex === mIdx && r.partIndex === pIdx)
          const isProtected = ref ? protectedRefs.has(ref) : false

          const activeConfig = isProtected
            ? { ...config, thresholdChars: config.emergencyThresholdChars }
            : config

          const outcome = pruneToolResultPart(part as ToolResultPart, activeConfig)
          if (outcome.pruned) {
            assistantModified = true
            anyModified = true
            return outcome.part
          }
          return part
        })

        if (!assistantModified) return message
        return new AssistantMessage({ ...message, content: newContent })
      }
    }
  })

  return anyModified ? transformedMessages : messages
}
