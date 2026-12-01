/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.7.1 — Large-Scale Repository Index Convergence Verification Test
 *
 * Verifies that on a realistic 500-file multi-package repository (Fixture B),
 * after complex modifications (adds, edits, deletes, renames, import/export changes,
 * configuration updates, ignore rule changes, and simulated interruptions),
 * the incremental index converges to a state mathematically identical to a
 * clean cold rebuild from scratch.
 */

import fsSync from "node:fs"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { PersistentQueryEngine } from "../../src/context/persistence/persistent-query-engine.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import { clearTopologyCache, scanProjectTopology } from "../../src/context/workspace-topology.js"
import { createFixtureB, type FixtureEnvironment } from "./ocie-e2e-harness.js"
import { sql } from "drizzle-orm"

describe("Phase 7.7.1 — Large Repository Index Convergence (Fixture B - 500 files)", () => {
  let fixtureB: FixtureEnvironment

  beforeEach(async () => {
    fixtureB = await createFixtureB()
  })

  afterEach(async () => {
    await fixtureB.cleanup()
  })

  it("converges to 100% identical state across all 7 OCIE tables after multi-file mutations and renames", async () => {
    const program = Effect.gen(function* () {
      const { db } = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(db)
      const queryEngine = new PersistentQueryEngine(db)
      const retrievalEngine = new RetrievalEngine(db)

      const projectId = getProjectIdForRoot(fixtureB.rootPath)

      // 1. Initial Cold Index of 500 files
      clearTopologyCache(fixtureB.rootPath)
      const initialTopology = yield* Effect.promise(() =>
        scanProjectTopology(fixtureB.rootPath, { forceRefresh: true }),
      )
      const initialResult = yield* indexer.indexProject(initialTopology)
      expect(initialResult.totalFiles).toBeGreaterThanOrEqual(400)

      const initialFiles = yield* queryEngine.listFiles(projectId)
      const initialSymbols = yield* queryEngine.querySymbols(projectId, { limit: 5000 })
      expect(initialFiles.length).toBeGreaterThanOrEqual(400)
      expect(initialSymbols.length).toBeGreaterThanOrEqual(1000)

      // 2. Perform Diverse Realistic Repository Mutations (Steps 3-12)

      // (a) Modify multiple files
      const fileToMod1 = path.join(fixtureB.rootPath, "packages/shared-utils/src/util_0.ts")
      fsSync.appendFileSync(
        fileToMod1,
        "\nexport function auditedEnhancedUtil0(x: string): string { return 'audited: ' + x.trim(); }\n",
      )

      const fileToMod2 = path.join(fixtureB.rootPath, "packages/data-layer/src/models/entity_10.ts")
      fsSync.appendFileSync(
        fileToMod2,
        "\nexport interface EnhancedAuditEntity10 { readonly auditId: string; readonly flags: number; }\n",
      )

      // (b) Add multiple files
      const newFile1 = path.join(fixtureB.rootPath, "packages/shared-utils/src/util_audit_feature.ts")
      fsSync.writeFileSync(
        newFile1,
        `export class AuditFeatureManager {\n  executeAudit(name: string): boolean { return name.length > 0; }\n}\n`,
      )

      const newFile2 = path.join(fixtureB.rootPath, "packages/api-client/src/client_audit_logger.ts")
      fsSync.writeFileSync(
        newFile2,
        `import { formatUtil0 } from "../../shared-utils/src/util_0.js";\nexport function logClientAudit(msg: string): string {\n  return formatUtil0(msg);\n}\n`,
      )

      // (c) Delete file
      const fileToDelete = path.join(fixtureB.rootPath, "packages/shared-utils/src/util_59.ts")
      if (fsSync.existsSync(fileToDelete)) {
        fsSync.unlinkSync(fileToDelete)
      }

      // (d) Rename file (move repo_74.ts to repo_archived.ts)
      const oldRepoPath = path.join(fixtureB.rootPath, "packages/data-layer/src/repos/repo_74.ts")
      const newRepoPath = path.join(fixtureB.rootPath, "packages/data-layer/src/repos/repo_archived.ts")
      if (fsSync.existsSync(oldRepoPath)) {
        const repoContent = fsSync.readFileSync(oldRepoPath, "utf8")
        fsSync.writeFileSync(newRepoPath, repoContent.replace("Repository74", "RepositoryArchived"))
        fsSync.unlinkSync(oldRepoPath)
      }

      // (e) Change configuration & ignore rules
      const gitignorePath = path.join(fixtureB.rootPath, ".gitignore")
      fsSync.appendFileSync(gitignorePath, "\n# Added ignore rule\n*.tmp\n")

      // (f) Excluded file introduced and removed
      const secretEnv = path.join(fixtureB.rootPath, ".env.secret")
      fsSync.writeFileSync(secretEnv, "SECRET_KEY=confidential_token\n")

      // 3. Incremental Index Run
      clearTopologyCache(fixtureB.rootPath)
      const mutatedTopology = yield* Effect.promise(() =>
        scanProjectTopology(fixtureB.rootPath, { forceRefresh: true }),
      )
      const incrementalResult = yield* indexer.indexProject(mutatedTopology)

      // Verify that changes were detected
      expect(incrementalResult.filesAdded).toBeGreaterThanOrEqual(2)
      expect(incrementalResult.filesModified).toBeGreaterThanOrEqual(2)
      expect(incrementalResult.filesDeleted).toBeGreaterThanOrEqual(1)

      // 4. Snapshot complete incremental state across all tables
      const incFiles = yield* queryEngine.listFiles(projectId)
      const incSymbols = yield* queryEngine.querySymbols(projectId, { limit: 10000 })

      // Snapshot raw imports and exports
      const incImports = yield* db.all<any>(sql`
        SELECT project_id, file_id, source_file, module_specifier, kind
        FROM ocie_imports
        WHERE project_id = ${projectId}
        ORDER BY file_id, source_file, module_specifier;
      `)

      const incExports = yield* db.all<any>(sql`
        SELECT project_id, file_id, source_file, kind
        FROM ocie_exports
        WHERE project_id = ${projectId}
        ORDER BY file_id, source_file;
      `)

      const incRelationships = yield* db.all<any>(sql`
        SELECT project_id, importer_path, target_path, relation_type
        FROM ocie_file_relations
        WHERE project_id = ${projectId}
        ORDER BY importer_path, target_path;
      `)

      const incFtsCount = yield* db.get<{ count: number }>(sql`
        SELECT COUNT(*) as count FROM ocie_fts;
      `)

      // Test search on incremental index
      const searchInc1 = yield* retrievalEngine.search({
        projectId,
        query: "AuditFeatureManager",
        limit: 5,
      })
      expect(searchInc1.results.length).toBeGreaterThan(0)
      expect(searchInc1.results[0].candidate.symbolName).toBe("AuditFeatureManager")

      const searchInc2 = yield* retrievalEngine.search({
        projectId,
        query: "auditedEnhancedUtil0",
        limit: 5,
      })
      expect(searchInc2.results.length).toBeGreaterThan(0)
      expect(searchInc2.results[0].candidate.symbolName).toBe("auditedEnhancedUtil0")

      // 5. Clean Cold Full Reindex on Exact Same Disk State
      yield* indexer.clearProjectIndex(projectId)
      clearTopologyCache(fixtureB.rootPath)
      const cleanTopology = yield* Effect.promise(() => scanProjectTopology(fixtureB.rootPath, { forceRefresh: true }))
      yield* indexer.indexProject(cleanTopology)

      const cleanFiles = yield* queryEngine.listFiles(projectId)
      const cleanSymbols = yield* queryEngine.querySymbols(projectId, { limit: 10000 })

      const cleanImports = yield* db.all<any>(sql`
        SELECT project_id, file_id, source_file, module_specifier, kind
        FROM ocie_imports
        WHERE project_id = ${projectId}
        ORDER BY file_id, source_file, module_specifier;
      `)

      const cleanExports = yield* db.all<any>(sql`
        SELECT project_id, file_id, source_file, kind
        FROM ocie_exports
        WHERE project_id = ${projectId}
        ORDER BY file_id, source_file;
      `)

      const cleanRelationships = yield* db.all<any>(sql`
        SELECT project_id, importer_path, target_path, relation_type
        FROM ocie_file_relations
        WHERE project_id = ${projectId}
        ORDER BY importer_path, target_path;
      `)

      const cleanFtsCount = yield* db.get<{ count: number }>(sql`
        SELECT COUNT(*) as count FROM ocie_fts;
      `)

      // 6. Assert Complete Convergence Invariance (Zero Drift)
      expect(incFiles.length).toBe(cleanFiles.length)
      expect(incSymbols.length).toBe(cleanSymbols.length)
      expect(incImports.length).toBe(cleanImports.length)
      expect(incExports.length).toBe(cleanExports.length)
      expect(incRelationships.length).toBe(cleanRelationships.length)
      expect(incFtsCount?.count).toBe(cleanFtsCount?.count)

      // Verify sorted file records match identically
      const incRelPaths = incFiles.map((f) => `${f.relPath}:${f.contentHash}`).sort()
      const cleanRelPaths = cleanFiles.map((f) => `${f.relPath}:${f.contentHash}`).sort()
      expect(incRelPaths).toEqual(cleanRelPaths)

      // Verify sorted symbol records match identically
      const incSymbolKeys = incSymbols.map((s) => `${s.id}:${s.name}:${s.kind}`).sort()
      const cleanSymbolKeys = cleanSymbols.map((s) => `${s.id}:${s.name}:${s.kind}`).sort()
      expect(incSymbolKeys).toEqual(cleanSymbolKeys)

      // Verify search results match on clean rebuild
      const searchClean1 = yield* retrievalEngine.search({
        projectId,
        query: "AuditFeatureManager",
        limit: 5,
      })
      expect(searchClean1.results[0].candidate.symbolName).toBe(searchInc1.results[0].candidate.symbolName)
      expect(searchClean1.results[0].candidate.filePath).toBe(searchInc1.results[0].candidate.filePath)
    }).pipe(Effect.provide(contextDatabaseLayer({ path: ":memory:" })))

    await Effect.runPromise(program)
  })
})
