/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Lexical Retrieval
 */

import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import type { ParsedQuery, RetrievalCandidate } from "./types.js"

export interface LexicalRetrievalOptions {
  limit?: number
}

/**
 * Service providing lexical search over indexed codebase content via SQLite FTS5,
 * with graceful SQL LIKE fallback if FTS5 is unavailable.
 */
export class LexicalRetrievalService {
  private fts5Tested = false
  private fts5Available = false

  constructor(private readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase) {}

  /**
   * Checks whether SQLite FTS5 table `ocie_fts` is active and operational.
   */
  public checkFts5Availability(): Effect.Effect<boolean, unknown> {
    const self = this
    if (this.fts5Tested) {
      return Effect.succeed(this.fts5Available)
    }

    return Effect.gen(function* () {
      try {
        const rows = yield* self.db.all<{ name: string }>(sql`
          SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ocie_fts';
        `)
        self.fts5Available = rows.length > 0
      } catch {
        self.fts5Available = false
      }
      self.fts5Tested = true
      return self.fts5Available
    })
  }

  /**
   * Executes lexical search for a parsed query within a target project.
   */
  public search(
    projectId: string,
    parsed: ParsedQuery,
    options: LexicalRetrievalOptions = {},
  ): Effect.Effect<RetrievalCandidate[], unknown> {
    const self = this
    const limit = options.limit ?? 30

    return Effect.gen(function* () {
      const isFtsAvailable = yield* self.checkFts5Availability()

      if (isFtsAvailable) {
        const ftsQuery = self.buildFtsQuery(parsed)
        if (ftsQuery) {
          try {
            const results = yield* self.executeFtsQuery(projectId, ftsQuery, parsed, limit)
            if (results.length > 0) {
              return results
            }
          } catch (err) {
            yield* Effect.logWarning("FTS5 query failed, falling back to SQL LIKE search", { error: err })
          }
        }
      }

      // Graceful fallback to SQL LIKE across ocie_symbols and ocie_files
      return yield* self.executeFallbackQuery(projectId, parsed, limit)
    })
  }

  // =========================================================================
  // FTS5 QUERY CONSTRUCTION & EXECUTION
  // =========================================================================

  /**
   * Safely constructs an FTS5 MATCH query string from a parsed query.
   * Escapes syntax characters and quotes terms to prevent syntax errors.
   */
  public buildFtsQuery(parsed: ParsedQuery): string | null {
    if (parsed.isExactIdentifier) {
      const term = parsed.identifiers[0] ?? parsed.rawQuery
      const sanitized = term.replace(/"/g, '""').trim()
      return sanitized.length > 0 ? `"${sanitized}"` : null
    }

    const clauses: string[] = []

    // 1. Quoted exact phrases (e.g. "session token")
    for (const phrase of parsed.phrases) {
      const sanitized = phrase.replace(/"/g, '""').trim()
      if (sanitized.length > 0) {
        clauses.push(`"${sanitized}"`)
      }
    }

    // 2. Exact identifiers (quoted)
    for (const id of parsed.identifiers) {
      const sanitized = id.replace(/"/g, '""').trim()
      if (sanitized.length > 0) {
        clauses.push(`"${sanitized}"`)
      }
    }

    // 3. File paths (quoted)
    for (const p of parsed.paths) {
      const sanitized = p.replace(/"/g, '""').trim()
      if (sanitized.length > 0) {
        clauses.push(`"${sanitized}"`)
      }
    }

    // 4. Subword tokens (filter common stop words and code keywords)
    const stopWords = new Set([
      "the",
      "and",
      "or",
      "in",
      "of",
      "to",
      "a",
      "is",
      "for",
      "where",
      "how",
      "find",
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
    for (const sub of parsed.subwords) {
      if (stopWords.has(sub.toLowerCase())) continue
      const sanitized = sub.replace(/[^\w]/g, "").trim()
      if (sanitized.length >= 2) {
        clauses.push(`"${sanitized}"`)
        const stem = getWordStem(sanitized)
        if (stem.length >= 4 && stem !== sanitized.toLowerCase()) {
          clauses.push(`${stem}*`)
        }
      }
    }

    if (clauses.length === 0) {
      // Fallback to sanitized raw query tokens
      const rawTokens = parsed.rawQuery
        .replace(/[^\w\s]/g, " ")
        .trim()
        .split(/\s+/)
        .filter((t) => t.length > 1 && !stopWords.has(t.toLowerCase()))
      for (const t of rawTokens) {
        clauses.push(`"${t}"`)
      }
    }

    if (clauses.length === 0) return null

    // De-duplicate clauses and join with OR
    const unique = Array.from(new Set(clauses))
    return unique.join(" OR ")
  }

  private executeFtsQuery(
    projectId: string,
    ftsQuery: string,
    parsed: ParsedQuery,
    limit: number,
  ): Effect.Effect<RetrievalCandidate[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<{
        file_path: string
        symbol_names: string
        rank: number
        snippet: string
      }>(sql`
        SELECT o.file_path, o.symbol_names, o.rank, snippet(ocie_fts, 3, '...', '...', '...', 12) as snippet
        FROM ocie_fts o
        JOIN ocie_files f ON f.project_id = o.project_id AND f.rel_path = o.file_path
        WHERE o.ocie_fts MATCH ${ftsQuery} AND o.project_id = ${projectId} AND f.status NOT IN ('skipped_oversized', 'skipped_excluded', 'error')
        ORDER BY o.rank ASC
        LIMIT ${limit};
      `)

      const candidates: RetrievalCandidate[] = []
      let rank = 1

      for (const row of rows) {
        const filePath = row.file_path
        const matchedTerms: string[] = []

        // Detect which query terms matched in path or symbol names
        for (const id of parsed.identifiers) {
          if (filePath.includes(id) || row.symbol_names?.includes(id)) {
            matchedTerms.push(id)
          }
        }
        for (const sub of parsed.subwords) {
          if (filePath.toLowerCase().includes(sub) || row.symbol_names?.toLowerCase().includes(sub)) {
            matchedTerms.push(sub)
          }
        }

        candidates.push({
          projectId,
          filePath,
          source: "lexical",
          originalRank: rank++,
          rawScore: typeof row.rank === "number" ? Math.abs(row.rank) : 1.0,
          matchedTerms: Array.from(new Set(matchedTerms)),
          snippet: row.snippet || undefined,
          metadata: {
            engine: "fts5",
            symbolNames: row.symbol_names,
          },
        })
      }

      return candidates
    })
  }

  // =========================================================================
  // SQL LIKE FALLBACK QUERY
  // =========================================================================

  private executeFallbackQuery(
    projectId: string,
    parsed: ParsedQuery,
    limit: number,
  ): Effect.Effect<RetrievalCandidate[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rawTerms = parsed.isExactIdentifier
        ? [parsed.rawQuery]
        : [...parsed.identifiers, ...parsed.paths, ...parsed.subwords.filter((w) => w.length >= 2)].slice(0, 5)

      const terms = rawTerms.filter((t) => t.trim().length >= 2)
      if (terms.length === 0) return []

      const candidates: RetrievalCandidate[] = []
      const seenFiles = new Set<string>()
      let rank = 1

      for (const term of terms) {
        if (candidates.length >= limit) break
        const sanitizedTerm = term.replace(/([%_\\])/g, "\\$1")
        const pattern = `%${sanitizedTerm}%`

        // 1. Search in ocie_files (path matches for valid files)
        const fileRows = yield* self.db.all<{ rel_path: string }>(sql`
          SELECT rel_path FROM ocie_files
          WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND rel_path LIKE ${pattern} ESCAPE '\\'
          LIMIT ${limit};
        `)

        for (const row of fileRows) {
          if (!seenFiles.has(row.rel_path)) {
            seenFiles.add(row.rel_path)
            candidates.push({
              projectId,
              filePath: row.rel_path,
              source: "lexical",
              originalRank: rank++,
              rawScore: 0.5,
              matchedTerms: [term],
              metadata: { engine: "sql_like_fallback" },
            })
          }
        }

        // 2. Search in ocie_symbols (doc comments / signature / name)
        const symRows = yield* self.db.all<{
          file_path: string
          name: string
          kind: string
          start_line: number
          start_column: number
          end_line: number
          end_column: number
        }>(sql`
          SELECT file_path, name, kind, start_line, start_column, end_line, end_column
          FROM ocie_symbols
          WHERE project_id = ${projectId} AND (
            name LIKE ${pattern} ESCAPE '\\' OR
            signature LIKE ${pattern} ESCAPE '\\' OR
            doc_comment LIKE ${pattern} ESCAPE '\\'
          )
          LIMIT ${limit};
        `)

        for (const row of symRows) {
          const key = `${row.file_path}#${row.name}`
          if (!seenFiles.has(key)) {
            seenFiles.add(key)
            candidates.push({
              projectId,
              filePath: row.file_path,
              symbolName: row.name,
              symbolKind: row.kind as any,
              sourceLocation: {
                filePath: row.file_path,
                startLine: row.start_line,
                startColumn: row.start_column,
                endLine: row.end_line,
                endColumn: row.end_column,
              },
              source: "lexical",
              originalRank: rank++,
              rawScore: 0.4,
              matchedTerms: [term],
              metadata: { engine: "sql_like_fallback" },
            })
          }
        }
      }

      return candidates
    })
  }
}

/**
 * Lightweight deterministic morphological stemmer for common English word endings.
 */
export function getWordStem(word: string): string {
  const lower = word.toLowerCase()
  if (lower.endsWith("ation") && lower.length > 7) return lower.slice(0, -5)
  if (lower.endsWith("tions") && lower.length > 7) return lower.slice(0, -5)
  if (lower.endsWith("tion") && lower.length > 6) return lower.slice(0, -4)
  if (lower.endsWith("ing") && lower.length > 5) return lower.slice(0, -3)
  if (lower.endsWith("ies") && lower.length > 5) return lower.slice(0, -3) + "y"
  if (lower.endsWith("ed") && lower.length > 5) return lower.slice(0, -2)
  if (lower.endsWith("es") && lower.length > 4) return lower.slice(0, -2)
  if (lower.endsWith("s") && lower.length > 4) return lower.slice(0, -1)
  return lower
}
