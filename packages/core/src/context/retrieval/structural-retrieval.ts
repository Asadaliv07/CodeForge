/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.4 — Intelligent Hybrid Retrieval Engine: Structural Retrieval
 */

import path from "node:path"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import type { ParsedQuery, RetrievalCandidate } from "./types.js"

export interface StructuralRetrievalOptions {
  limit?: number
}

/**
 * Service providing structural, dependency-aware retrieval based on project topology,
 * reverse imports, direct dependencies, related tests, and entrypoints.
 */
export class StructuralRetrievalService {
  constructor(private readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase) {}

  /**
   * Discovers structurally related files for a parsed query within a target project.
   */
  public search(
    projectId: string,
    parsed: ParsedQuery,
    options: StructuralRetrievalOptions = {},
  ): Effect.Effect<RetrievalCandidate[], unknown> {
    const self = this
    const limit = options.limit ?? 30

    return Effect.gen(function* () {
      const candidates: RetrievalCandidate[] = []
      const seenPaths = new Set<string>()

      // 1. Identify seed files from query paths or query identifiers
      const seedFiles = yield* self.findSeedFiles(projectId, parsed)

      // 2. Structural expansion for each seed file
      for (const seed of seedFiles) {
        if (candidates.length >= limit) break

        // A. Related test files (e.g. for `src/auth/service.ts` -> `test/auth/service.test.ts`)
        const testCandidates = yield* self.findRelatedTestFiles(projectId, seed)
        for (const t of testCandidates) {
          self.addCandidate(candidates, seenPaths, projectId, t, "structural:related_test", [seed, "test"], 0.9)
        }

        // B. Files that import the seed (reverse dependencies / dependents)
        const importers = yield* self.findImporters(projectId, seed)
        for (const imp of importers) {
          self.addCandidate(candidates, seenPaths, projectId, imp, "structural:importer", [seed], 0.8)
        }

        // C. Files imported by the seed (direct dependencies)
        const dependencies = yield* self.findDirectDependencies(projectId, seed)
        for (const dep of dependencies) {
          self.addCandidate(candidates, seenPaths, projectId, dep, "structural:dependency", [seed], 0.75)
        }

        // D. Sibling files in the same directory/module
        const siblings = yield* self.findSiblingFiles(projectId, seed)
        for (const sib of siblings) {
          self.addCandidate(candidates, seenPaths, projectId, sib, "structural:same_module", [seed], 0.6)
        }
      }

      // 3. Keyword-driven structural searches (if query specifically targets tests, config, or entrypoints)
      const isTestIntent = parsed.keywords.some((k) => ["test", "tests", "spec", "specs", "testing"].includes(k))
      const isConfigIntent = parsed.keywords.some((k) => ["config", "configuration", "settings"].includes(k))
      const isEntryIntent = parsed.keywords.some((k) => ["entrypoint", "entrypoints", "main"].includes(k))

      if (isTestIntent && candidates.length < limit) {
        const testRows = yield* self.db.all<{ rel_path: string }>(sql`
          SELECT rel_path FROM ocie_files
          WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND (rel_path LIKE '%.test.%' OR rel_path LIKE '%.spec.%' OR rel_path LIKE 'test/%')
          LIMIT ${limit};
        `)
        for (const row of testRows) {
          self.addCandidate(candidates, seenPaths, projectId, row.rel_path, "structural:test_suite", ["test"], 0.85)
        }
      }

      if (isConfigIntent && candidates.length < limit) {
        const configRows = yield* self.db.all<{ rel_path: string }>(sql`
          SELECT rel_path FROM ocie_files
          WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND (
            rel_path LIKE '%config%' OR rel_path IN ('package.json', 'tsconfig.json', 'bunfig.toml', 'turbo.json')
          )
          LIMIT ${limit};
        `)
        for (const row of configRows) {
          self.addCandidate(candidates, seenPaths, projectId, row.rel_path, "structural:config", ["config"], 0.8)
        }
      }

      if (isEntryIntent && candidates.length < limit) {
        const entryRows = yield* self.db.all<{ rel_path: string }>(sql`
          SELECT rel_path FROM ocie_files
          WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND (
            rel_path LIKE '%index.ts' OR rel_path LIKE '%index.js' OR rel_path LIKE '%main.ts' OR rel_path LIKE '%main.js'
          )
          LIMIT ${limit};
        `)
        for (const row of entryRows) {
          self.addCandidate(
            candidates,
            seenPaths,
            projectId,
            row.rel_path,
            "structural:entrypoint",
            ["entrypoint"],
            0.75,
          )
        }
      }

      // Assign 1-based ranks
      return candidates.slice(0, limit).map((c, idx) => ({
        ...c,
        originalRank: idx + 1,
      }))
    })
  }

  // =========================================================================
  // SEED FILE DISCOVERY
  // =========================================================================

  private findSeedFiles(projectId: string, parsed: ParsedQuery): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const seeds = new Set<string>()

      // A. Explicit paths from query
      for (const p of parsed.paths) {
        const exact = yield* self.db.all<{ rel_path: string }>(sql`
          SELECT rel_path FROM ocie_files
          WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND (rel_path = ${p} OR rel_path LIKE ${`%${p}%`})
          LIMIT 5;
        `)
        for (const r of exact) seeds.add(r.rel_path)
      }

      // B. Symbol files from query identifiers
      if (seeds.size === 0 && parsed.identifiers.length > 0) {
        for (const id of parsed.identifiers.slice(0, 3)) {
          const symFiles = yield* self.db.all<{ file_path: string }>(sql`
            SELECT DISTINCT file_path FROM ocie_symbols
            WHERE project_id = ${projectId} AND name = ${id}
            LIMIT 5;
          `)
          for (const r of symFiles) seeds.add(r.file_path)
        }
      }

      // C. Subwords matching path components
      if (seeds.size === 0 && parsed.subwords.length > 0) {
        for (const sub of parsed.subwords.filter((w) => w.length > 3).slice(0, 3)) {
          const pathMatches = yield* self.db.all<{ rel_path: string }>(sql`
            SELECT rel_path FROM ocie_files
            WHERE project_id = ${projectId} AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error') AND rel_path LIKE ${`%${sub}%`}
            LIMIT 3;
          `)
          for (const r of pathMatches) seeds.add(r.rel_path)
        }
      }

      return Array.from(seeds)
    })
  }

  // =========================================================================
  // DEPENDENCY & TOPOLOGY QUERIES
  // =========================================================================

  private findRelatedTestFiles(projectId: string, sourcePath: string): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const basename = path.basename(sourcePath, path.extname(sourcePath))
      const testPattern1 = `%${basename}.test.%`
      const testPattern2 = `%${basename}.spec.%`

      const rows = yield* self.db.all<{ rel_path: string }>(sql`
        SELECT rel_path FROM ocie_files
        WHERE project_id = ${projectId}
          AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error')
          AND rel_path != ${sourcePath}
          AND (rel_path LIKE ${testPattern1} OR rel_path LIKE ${testPattern2})
        LIMIT 5;
      `)

      return rows.map((r) => r.rel_path)
    })
  }

  private findImporters(projectId: string, targetPath: string): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<{ importer_path: string }>(sql`
        SELECT DISTINCT importer_path FROM ocie_file_relations
        WHERE project_id = ${projectId} AND target_path = ${targetPath}
        LIMIT 10;
      `)
      return rows.map((r) => r.importer_path)
    })
  }

  private findDirectDependencies(projectId: string, importerPath: string): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const rows = yield* self.db.all<{ target_path: string }>(sql`
        SELECT DISTINCT target_path FROM ocie_file_relations
        WHERE project_id = ${projectId} AND importer_path = ${importerPath}
        LIMIT 10;
      `)
      return rows.map((r) => r.target_path)
    })
  }

  private findSiblingFiles(projectId: string, sourcePath: string): Effect.Effect<string[], unknown> {
    const self = this
    return Effect.gen(function* () {
      const dir = path.dirname(sourcePath)
      if (dir === "." || dir === "") return []

      const dirPattern = `${dir}/%`
      const rows = yield* self.db.all<{ rel_path: string }>(sql`
        SELECT rel_path FROM ocie_files
        WHERE project_id = ${projectId}
          AND status NOT IN ('skipped_oversized', 'skipped_excluded', 'error')
          AND rel_path != ${sourcePath}
          AND rel_path LIKE ${dirPattern}
          AND rel_path NOT LIKE '%.test.%'
          AND rel_path NOT LIKE '%.spec.%'
        LIMIT 5;
      `)
      return rows.map((r) => r.rel_path)
    })
  }

  private addCandidate(
    candidates: RetrievalCandidate[],
    seen: Set<string>,
    projectId: string,
    filePath: string,
    relationship: string,
    matchedTerms: string[],
    rawScore: number,
  ): void {
    if (seen.has(filePath)) return
    seen.add(filePath)

    candidates.push({
      projectId,
      filePath,
      source: "structural",
      originalRank: 0,
      rawScore,
      matchedTerms,
      metadata: { relationship },
    })
  }
}
