/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Deduplication
 *
 * Implements deterministic deduplication of context items, detecting redundant files,
 * repeated symbols, overlapping snippets, and duplicate knowledge records while
 * preserving the highest-priority, most informative representation.
 */

import type { ContextItem, ExcludedContextItem } from "./types.js"

export interface DeduplicationResult {
  readonly uniqueItems: readonly ContextItem[]
  readonly excludedDuplicates: readonly ExcludedContextItem[]
}

/**
 * Deduplicates candidate context items deterministically.
 */
export class ContextDeduplicator {
  /**
   * Deduplicates a list of context items.
   * Items should already be prioritized so that the first occurrence of an identity key
   * is guaranteed to be the highest-value representation.
   */
  public deduplicate(items: readonly ContextItem[]): DeduplicationResult {
    const uniqueItems: ContextItem[] = []
    const excludedDuplicates: ExcludedContextItem[] = []

    // Index tracking already included items
    const seenDedupKeys = new Set<string>()
    const seenFullFiles = new Set<string>()
    const seenSymbolIds = new Set<string>()
    const seenContentSignatures = new Set<string>()

    for (const item of items) {
      // 1. Mandatory items bypass deduplication checks unless identical in key & content
      if (item.isMandatory) {
        if (!seenDedupKeys.has(item.dedupKey)) {
          seenDedupKeys.add(item.dedupKey)
          uniqueItems.push(item)
        }
        continue
      }

      // 2. Exact dedupKey check (e.g. exact same file or symbol identifier)
      if (seenDedupKeys.has(item.dedupKey)) {
        excludedDuplicates.push({
          item,
          reason: "duplicate",
          details: `Item matches existing dedup key: ${item.dedupKey}`,
        })
        continue
      }

      // 3. Exact content check across differing provenance or keys
      const normalizedContent = item.content.trim().replace(/\s+/g, " ")
      if (normalizedContent.length >= 35) {
        if (seenContentSignatures.has(normalizedContent)) {
          excludedDuplicates.push({
            item,
            reason: "duplicate",
            details: `Identical content already included under a different key or source`,
          })
          continue
        }
      }

      // 4. Whole-file vs sub-symbol containment
      // If the full file is already included, an isolated snippet or symbol from the same file is redundant
      if (item.sourcePath && seenFullFiles.has(item.sourcePath)) {
        if (item.sourceType === "symbol_definition" || item.sourceType === "retrieved_file") {
          excludedDuplicates.push({
            item,
            reason: "duplicate",
            details: `Full source file ${item.sourcePath} is already included in context`,
          })
          continue
        }
      }

      // 5. Symbol ID check
      if (item.sourceType === "symbol_definition" || item.sourceType === "exact_symbol") {
        const symbolId = (item.metadata?.symbolId as string) ?? item.dedupKey
        if (seenSymbolIds.has(symbolId)) {
          excludedDuplicates.push({
            item,
            reason: "duplicate",
            details: `Symbol ${symbolId} is already defined in context`,
          })
          continue
        }
        seenSymbolIds.add(symbolId)
      }

      // 6. Track full-file inclusions
      if (item.sourcePath && (item.sourceType === "retrieved_file" || item.sourceType === "active_file")) {
        if (item.metadata?.isFullFile === true) {
          seenFullFiles.add(item.sourcePath)
        }
      }

      if (normalizedContent.length >= 35) {
        seenContentSignatures.add(normalizedContent)
      }
      seenDedupKeys.add(item.dedupKey)
      uniqueItems.push(item)
    }

    return {
      uniqueItems,
      excludedDuplicates,
    }
  }
}
