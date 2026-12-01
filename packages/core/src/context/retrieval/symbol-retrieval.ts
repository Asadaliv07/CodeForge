/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Symbol Retrieval
 */

import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import type { SymbolKind } from "../symbols/types.js"
import { getWordStem } from "./lexical-retrieval.js"
import type { ParsedQuery, RetrievalCandidate } from "./types.js"

export interface SymbolRetrievalOptions {
  limit?: number
}

interface RawSymbolRow {
  id: string
  project_id: string
  file_id: string
  file_path: string
  name: string
  qualified_name: string
  kind: string
  parent_id: string | null
  start_line: number
  start_column: number
  end_line: number
  end_column: number
  is_exported: number
  is_default_export: number
  visibility: string | null
  signature: string | null
  doc_comment: string | null
  language: string
}

/**
 * Service providing symbol-level retrieval from persistent SQLite symbol tables (`ocie_symbols`).
 */
export class SymbolRetrievalService {
  constructor(private readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase) {}

  /**
   * Searches indexed code symbols for a parsed query within a target project.
   */
  public search(
    projectId: string,
    parsed: ParsedQuery,
    options: SymbolRetrievalOptions = {},
  ): Effect.Effect<RetrievalCandidate[], unknown> {
    const self = this
    const limit = options.limit ?? 30

    return Effect.gen(function* () {
      const candidates: RetrievalCandidate[] = []
      const seenSymbolIds = new Set<string>()

      const targetKinds = parsed.targetKinds.length > 0 ? new Set(parsed.targetKinds) : null

      // Tier 1: Exact Name Matches for extracted identifiers
      for (const id of parsed.identifiers) {
        if (candidates.length >= limit) break

        const exactRows = yield* self.db.all<RawSymbolRow>(sql`
          SELECT * FROM ocie_symbols
          WHERE project_id = ${projectId} AND name = ${id}
          ORDER BY is_exported DESC, start_line ASC
          LIMIT ${limit};
        `)

        for (const row of exactRows) {
          self.addCandidate(candidates, seenSymbolIds, row, projectId, [id], 1.0, targetKinds)
        }
      }

      // Tier 2: Exact Qualified Name Matches
      for (const id of parsed.identifiers) {
        if (candidates.length >= limit) break

        const qualRows = yield* self.db.all<RawSymbolRow>(sql`
          SELECT * FROM ocie_symbols
          WHERE project_id = ${projectId} AND qualified_name = ${id}
          LIMIT ${limit};
        `)

        for (const row of qualRows) {
          self.addCandidate(candidates, seenSymbolIds, row, projectId, [id], 0.9, targetKinds)
        }
      }

      // Tier 3: Case-Insensitive Name Matches
      for (const id of parsed.identifiers) {
        if (candidates.length >= limit) break
        const lowerId = id.toLowerCase()

        const caseRows = yield* self.db.all<RawSymbolRow>(sql`
          SELECT * FROM ocie_symbols
          WHERE project_id = ${projectId} AND LOWER(name) = ${lowerId}
          LIMIT ${limit};
        `)

        for (const row of caseRows) {
          self.addCandidate(candidates, seenSymbolIds, row, projectId, [id], 0.8, targetKinds)
        }
      }

      // Tier 4: Prefix Name Matches
      for (const id of parsed.identifiers) {
        if (candidates.length >= limit) break
        if (id.length < 3) continue
        const pattern = `${id}%`

        const prefixRows = yield* self.db.all<RawSymbolRow>(sql`
          SELECT * FROM ocie_symbols
          WHERE project_id = ${projectId} AND name LIKE ${pattern}
          LIMIT ${limit};
        `)

        for (const row of prefixRows) {
          self.addCandidate(candidates, seenSymbolIds, row, projectId, [id], 0.7, targetKinds)
        }
      }

      // Tier 5: Subword & Substring Matches (only for non-exact queries)
      if (!parsed.isExactIdentifier) {
        const codeStopWords = new Set([
          "function",
          "class",
          "interface",
          "type",
          "const",
          "let",
          "var",
          "return",
          "async",
          "export",
          "import",
        ])
        const subwordsToQuery = parsed.subwords
          .filter((w) => w.length > 2 && !codeStopWords.has(w.toLowerCase()))
          .slice(0, 5)

        for (const sub of subwordsToQuery) {
          if (candidates.length >= limit) break
          const terms = [sub]
          const stem = getWordStem(sub)
          if (stem.length >= 4 && stem !== sub.toLowerCase()) {
            terms.push(stem)
          }

          for (const t of terms) {
            const pattern = `%${t}%`
            const subRows = yield* self.db.all<RawSymbolRow>(sql`
              SELECT * FROM ocie_symbols
              WHERE project_id = ${projectId} AND (name LIKE ${pattern} OR signature LIKE ${pattern} OR doc_comment LIKE ${pattern})
              ORDER BY is_exported DESC
              LIMIT ${limit};
            `)

            for (const row of subRows) {
              self.addCandidate(candidates, seenSymbolIds, row, projectId, [t], 0.5, targetKinds)
            }
          }
        }
      }

      // If query was empty or had no identifiers, match by target kind or paths
      if (candidates.length === 0 && parsed.targetKinds.length > 0) {
        for (const kind of parsed.targetKinds) {
          const kindRows = yield* self.db.all<RawSymbolRow>(sql`
            SELECT * FROM ocie_symbols
            WHERE project_id = ${projectId} AND kind = ${kind}
            ORDER BY is_exported DESC
            LIMIT ${limit};
          `)
          for (const row of kindRows) {
            self.addCandidate(candidates, seenSymbolIds, row, projectId, [kind], 0.4, null)
          }
        }
      }

      // Deterministically sort candidates by rawScore DESC, kind match DESC, isExported DESC, startLine ASC
      candidates.sort((a, b) => {
        const scoreDiff = (b.rawScore ?? 0) - (a.rawScore ?? 0)
        if (Math.abs(scoreDiff) > 1e-6) return scoreDiff
        const aKindMatch = a.metadata?.matchesTargetKind ? 1 : 0
        const bKindMatch = b.metadata?.matchesTargetKind ? 1 : 0
        if (aKindMatch !== bKindMatch) return bKindMatch - aKindMatch
        const aExported = a.metadata?.isExported ? 1 : 0
        const bExported = b.metadata?.isExported ? 1 : 0
        if (aExported !== bExported) return bExported - aExported
        const aLine = a.sourceLocation?.startLine ?? 0
        const bLine = b.sourceLocation?.startLine ?? 0
        if (aLine !== bLine) return aLine - bLine
        return a.filePath.localeCompare(b.filePath)
      })

      // Assign 1-based ranks
      return candidates.slice(0, limit).map((c, idx) => ({
        ...c,
        originalRank: idx + 1,
      }))
    })
  }

  private addCandidate(
    candidates: RetrievalCandidate[],
    seen: Set<string>,
    row: RawSymbolRow,
    projectId: string,
    matchedTerms: string[],
    rawScore: number,
    targetKinds: Set<SymbolKind> | null,
  ): void {
    const rawId = row.id.startsWith(`${projectId}#`) ? row.id.slice(projectId.length + 1) : row.id
    if (seen.has(rawId)) {
      // Find candidate and append matched terms
      const existing = candidates.find((c) => c.symbolId === rawId)
      if (existing) {
        const mergedTerms = Array.from(new Set([...existing.matchedTerms, ...matchedTerms]))
        ;(existing as any).matchedTerms = mergedTerms
      }
      return
    }

    seen.add(rawId)

    // Apply kind affinity bonus if query specified target kind
    let adjustedScore = rawScore
    const matchesTargetKind = Boolean(targetKinds && targetKinds.has(row.kind as SymbolKind))
    if (matchesTargetKind) {
      adjustedScore += 0.1
    }

    candidates.push({
      projectId,
      filePath: row.file_path,
      fileId: row.file_id,
      symbolId: rawId,
      symbolName: row.name,
      symbolKind: row.kind as SymbolKind,
      sourceLocation: {
        filePath: row.file_path,
        startLine: row.start_line,
        startColumn: row.start_column,
        endLine: row.end_line,
        endColumn: row.end_column,
      },
      source: "symbol",
      originalRank: 0, // will be assigned after sorting
      rawScore: Math.round(adjustedScore * 100) / 100,
      matchedTerms,
      snippet: row.signature ?? `${row.kind} ${row.name}`,
      metadata: {
        qualifiedName: row.qualified_name,
        isExported: Boolean(row.is_exported),
        visibility: row.visibility,
        docComment: row.doc_comment,
        matchesTargetKind,
      },
    })
  }
}
