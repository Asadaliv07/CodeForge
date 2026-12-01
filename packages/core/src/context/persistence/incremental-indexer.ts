/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Incremental Indexing Engine
 */

import fs from "node:fs/promises"
import path from "node:path"
import { createHash } from "node:crypto"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import type { EffectDrizzleSqlite } from "../../database/drizzle.js"
import type { ProjectTopology } from "../types.js"
import { isSensitiveFile, isWithinWorkspace } from "../directory-scanner.js"
import { parseSourceFile } from "../symbols/parser.js"
import type { ResolutionContext } from "../symbols/imports.js"
import type { OcieFileRecord } from "./schema.js"
import { calculateContentHash, computeChangeDelta, type FileSnapshot } from "./change-detector.js"

const DEFAULT_MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 // 2 MB
const BATCH_CHUNK_SIZE = 50 // Safe batch size avoiding SQLite variable limits

export interface IndexingOptions {
  /** If true, clears existing project index and rebuilds from scratch */
  forceFullReindex?: boolean
  /** Maximum file size in bytes to parse (defaults to 2 MB) */
  maxFileSizeBytes?: number
}

export interface IndexingResult {
  projectId: string
  filesExamined: number
  filesParsed: number
  filesSkipped: number
  filesAdded: number
  filesModified: number
  filesDeleted: number
  symbolsInserted: number
  symbolsDeleted: number
  totalFiles: number
  totalSymbols: number
  durationMs: number
}

export interface SingleFileIndexResult {
  projectId: string
  relPath: string
  status: "added" | "modified" | "unchanged" | "deleted" | "skipped"
  symbolsCount: number
  durationMs: number
}

/**
 * Computes a deterministic project ID from canonical root path.
 */
export function getProjectIdForRoot(canonicalRootPath: string): string {
  const normalized = path.resolve(canonicalRootPath).replace(/\\/g, "/").toLowerCase()
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16)
}

/**
 * Incremental Indexing Engine for OpenForge Context Intelligence.
 */
export class IncrementalIndexer {
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(private readonly db: EffectDrizzleSqlite.EffectSQLiteDatabase) {}

  private async acquireWriteLock(): Promise<() => void> {
    let release!: () => void
    const next = new Promise<void>((resolve) => {
      release = resolve
    })
    const current = this.writeQueue
    this.writeQueue = next
    await current
    return release
  }

  /**
   * Performs an incremental (or full) index of a project workspace.
   * Compares content hashes against SQLite records and skips unchanged files.
   */
  public indexProject(
    topology: ProjectTopology,
    options: IndexingOptions = {},
  ): Effect.Effect<IndexingResult, unknown> {
    const self = this
    const rootPath = path.resolve(topology.root?.rootPath ?? (topology as any).rootPath ?? ".")
    const projectId = (topology as any).projectId ?? getProjectIdForRoot(rootPath)

    return Effect.acquireUseRelease(
      Effect.promise(() => self.acquireWriteLock()),
      () =>
        Effect.gen(function* () {
          const startTime = performance.now()
          const maxSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES

          // 1. Ensure project record exists
          yield* self.upsertProjectRecord(projectId, rootPath, topology)

          // If full reindex requested, clear existing files first
          if (options.forceFullReindex) {
            yield* self.clearProjectIndex(projectId)
          }

          // 2. Fetch existing persisted file records for this project
          const existingFiles = yield* self.db.all<any>(sql`
            SELECT * FROM ocie_files WHERE project_id = ${projectId};
          `)
          const persistedMap = new Map<string, OcieFileRecord>()
          for (const record of existingFiles) {
            const relPath = record.rel_path ?? record.relPath
            const contentHash = record.content_hash ?? record.contentHash
            if (relPath) {
              persistedMap.set(relPath, {
                id: record.id,
                projectId: record.project_id ?? record.projectId,
                relPath,
                contentHash,
                sizeBytes: record.size_bytes ?? record.sizeBytes ?? 0,
                mtimeMs: record.mtime_ms ?? record.mtimeMs ?? 0,
                language: record.language ?? "Unknown",
                status: record.status ?? "success",
                symbolCount: record.symbol_count ?? record.symbolCount ?? 0,
                importCount: record.import_count ?? record.importCount ?? 0,
                exportCount: record.export_count ?? record.exportCount ?? 0,
                linesOfCode: record.lines_of_code ?? record.linesOfCode ?? 0,
                errorMessage: record.error_message ?? record.errorMessage ?? null,
                timeIndexed: record.time_indexed ?? record.timeIndexed ?? 0,
              })
            }
          }

          // 3. Collect and snapshot candidate files from topology
          const candidatePaths = self.collectCandidateFiles(topology)
          const currentSnapshots: FileSnapshot[] = []
          const fileContents = new Map<string, string>()
          const canonicalRoot = yield* Effect.promise(() => fs.realpath(rootPath).catch(() => rootPath))

          for (const relPath of candidatePaths) {
            if (isSensitiveFile(relPath)) continue

            const fullPath = path.join(rootPath, relPath)
            try {
              const realPath = yield* Effect.promise(() => fs.realpath(fullPath).catch(() => null))
              if (!realPath || !isWithinWorkspace(realPath, canonicalRoot)) {
                continue
              }

              const stat = yield* Effect.promise(() => fs.stat(fullPath))
              if (stat.isDirectory()) continue

              if (stat.size > maxSizeBytes) {
                currentSnapshots.push({
                  relPath,
                  contentHash: "oversized",
                  sizeBytes: stat.size,
                  mtimeMs: stat.mtimeMs,
                  language: "Unknown",
                })
                continue
              }

              const raw = yield* Effect.promise(() => fs.readFile(fullPath, "utf8"))
              const contentHash = calculateContentHash(raw)
              fileContents.set(relPath, raw)

              currentSnapshots.push({
                relPath,
                contentHash,
                sizeBytes: stat.size,
                mtimeMs: stat.mtimeMs,
                language: detectFileLanguage(relPath),
              })
            } catch {
              // File could not be read or stat'd, skip snapshot
            }
          }

          // 4. Compute change delta
          const delta = computeChangeDelta(persistedMap, currentSnapshots)

          // 5. Delete removed files (cascades symbols, imports, exports, relations)
          let symbolsDeleted = 0
          if (delta.deleted.length > 0) {
            symbolsDeleted = yield* self.deleteFiles(projectId, delta.deleted)
          }

          // 6. Index added and modified files
          const filesToParse = [...delta.added, ...delta.modified]
          let symbolsInserted = 0

          // Build resolution context for workspace packages and files
          const resolutionContext: ResolutionContext = {
            sourceFilePath: "",
            workspaceFiles: new Set(candidatePaths),
            workspacePackageNames: new Set(topology.packages.map((p) => p.name)),
          }

          for (const snapshot of filesToParse) {
            const content = fileContents.get(snapshot.relPath) ?? ""
            const inserted = yield* self.processAndPersistFile(
              projectId,
              snapshot,
              content,
              resolutionContext,
              maxSizeBytes,
            )
            symbolsInserted += inserted
          }

          // 7. Update project summary statistics
          const totalFilesRow = yield* self.db.get<{ count: number }>(sql`
            SELECT COUNT(*) as count FROM ocie_files WHERE project_id = ${projectId};
          `)
          const totalSymbolsRow = yield* self.db.get<{ count: number }>(sql`
            SELECT COUNT(*) as count FROM ocie_symbols WHERE project_id = ${projectId};
          `)
          const totalFiles = totalFilesRow?.count ?? 0
          const totalSymbols = totalSymbolsRow?.count ?? 0

          yield* self.db.run(sql`
            UPDATE ocie_projects
            SET total_files = ${totalFiles},
                total_symbols = ${totalSymbols},
                status = 'ready',
                time_indexed = ${Date.now()}
            WHERE id = ${projectId};
          `)

          const durationMs = Math.round((performance.now() - startTime) * 100) / 100

          return {
            projectId,
            filesExamined: currentSnapshots.length,
            filesParsed: filesToParse.length,
            filesSkipped: delta.unchanged.length,
            filesAdded: delta.added.length,
            filesModified: delta.modified.length,
            filesDeleted: delta.deleted.length,
            symbolsInserted,
            symbolsDeleted,
            totalFiles,
            totalSymbols,
            durationMs,
          }
        }).pipe(
          Effect.tapCause(() =>
            self.db
              .run(
                sql`
              UPDATE ocie_projects
              SET status = 'error',
                  time_indexed = ${Date.now()}
              WHERE id = ${projectId};
            `,
              )
              .pipe(Effect.catchCause(() => Effect.void)),
          ),
        ),
      (release) => Effect.sync(() => release()),
    )
  }

  /**
   * Incrementally indexes or updates a single file path in response to a watcher event.
   */
  public indexSingleFile(
    projectId: string,
    rootPath: string,
    relPath: string,
    content?: string,
    knownFiles?: Set<string>,
    workspacePackageNames?: Set<string>,
  ): Effect.Effect<SingleFileIndexResult, unknown> {
    const self = this
    return Effect.acquireUseRelease(
      Effect.promise(() => self.acquireWriteLock()),
      () =>
        Effect.gen(function* () {
          const startTime = performance.now()
          const cleanRelPath = relPath.replace(/\\/g, "/").replace(/^\.\//, "")

          // 1. Path traversal and sensitive file security check
          if (cleanRelPath.startsWith("..") || path.isAbsolute(cleanRelPath) || isSensitiveFile(cleanRelPath)) {
            yield* self.removeSingleFile(projectId, cleanRelPath)
            return {
              projectId,
              relPath: cleanRelPath,
              status: "skipped",
              symbolsCount: 0,
              durationMs: Math.round((performance.now() - startTime) * 100) / 100,
            }
          }

          // 2. Symlink confinement check
          const canonicalRoot = yield* Effect.promise(() => fs.realpath(rootPath).catch(() => rootPath))
          const fullPath = path.join(rootPath, cleanRelPath)

          const realFile = yield* Effect.promise(() => fs.realpath(fullPath).catch(() => null))
          if (!realFile) {
            // File does not exist on disk -> deletion event
            yield* self.removeSingleFile(projectId, cleanRelPath)
            return {
              projectId,
              relPath: cleanRelPath,
              status: "deleted",
              symbolsCount: 0,
              durationMs: Math.round((performance.now() - startTime) * 100) / 100,
            }
          }

          if (!isWithinWorkspace(realFile, canonicalRoot)) {
            yield* self.removeSingleFile(projectId, cleanRelPath)
            return {
              projectId,
              relPath: cleanRelPath,
              status: "skipped",
              symbolsCount: 0,
              durationMs: Math.round((performance.now() - startTime) * 100) / 100,
            }
          }

          // Ensure project record exists so foreign key references succeed
          yield* self.db.run(sql`
            INSERT OR IGNORE INTO ocie_projects (id, root_path, name, schema_version, status, time_created)
            VALUES (${projectId}, ${rootPath}, ${path.basename(rootPath)}, 1, 'ready', ${Date.now()});
          `)

          let fileRaw = content
          let stat: any

          try {
            stat = yield* Effect.promise(() => fs.stat(fullPath))
            if (stat.isDirectory()) {
              return {
                projectId,
                relPath: cleanRelPath,
                status: "skipped",
                symbolsCount: 0,
                durationMs: Math.round((performance.now() - startTime) * 100) / 100,
              }
            }
            if (fileRaw === undefined) {
              fileRaw = yield* Effect.promise(() => fs.readFile(fullPath, "utf8"))
            }
          } catch (err: any) {
            if (err?.code === "ENOENT") {
              yield* self.removeSingleFile(projectId, cleanRelPath)
              return {
                projectId,
                relPath: cleanRelPath,
                status: "deleted",
                symbolsCount: 0,
                durationMs: Math.round((performance.now() - startTime) * 100) / 100,
              }
            }
            return {
              projectId,
              relPath: cleanRelPath,
              status: "skipped",
              symbolsCount: 0,
              durationMs: Math.round((performance.now() - startTime) * 100) / 100,
            }
          }

          // Check existing record
          const existing = yield* self.db.get<any>(sql`
            SELECT * FROM ocie_files WHERE project_id = ${projectId} AND rel_path = ${cleanRelPath};
          `)

          const contentHash = calculateContentHash(fileRaw)
          const existingHash = existing?.content_hash ?? existing?.contentHash
          const existingSymbolCount = existing?.symbol_count ?? existing?.symbolCount ?? 0

          // If hash matches existing record, skip re-parsing!
          if (existing && existingHash === contentHash) {
            return {
              projectId,
              relPath: cleanRelPath,
              status: "unchanged",
              symbolsCount: existingSymbolCount,
              durationMs: Math.round((performance.now() - startTime) * 100) / 100,
            }
          }

          const snapshot: FileSnapshot = {
            relPath: cleanRelPath,
            contentHash,
            sizeBytes: stat?.size ?? Buffer.byteLength(fileRaw, "utf8"),
            mtimeMs: stat?.mtimeMs ?? Date.now(),
            language: detectFileLanguage(cleanRelPath),
          }

          const resContext: ResolutionContext = {
            sourceFilePath: cleanRelPath,
            workspaceFiles: knownFiles,
            workspacePackageNames,
          }

          const symbolsCount = yield* self.processAndPersistFile(
            projectId,
            snapshot,
            fileRaw,
            resContext,
            DEFAULT_MAX_FILE_SIZE_BYTES,
          )

          return {
            projectId,
            relPath: cleanRelPath,
            status: existing ? "modified" : "added",
            symbolsCount,
            durationMs: Math.round((performance.now() - startTime) * 100) / 100,
          }
        }),
      (release) => Effect.sync(() => release()),
    )
  }

  /**
   * Removes a file and its associated symbols/relations from the persistent index.
   */
  public removeSingleFile(projectId: string, relPath: string): Effect.Effect<void, unknown> {
    const fileId = `${projectId}#${relPath}`
    const self = this
    return Effect.gen(function* () {
      yield* self.db.transaction((tx) =>
        Effect.gen(function* () {
          yield* tx.run(
            sql`DELETE FROM ocie_file_relations WHERE project_id = ${projectId} AND (importer_path = ${relPath} OR target_path = ${relPath});`,
          )
          yield* tx.run(sql`DELETE FROM ocie_exports WHERE file_id = ${fileId};`)
          yield* tx.run(sql`DELETE FROM ocie_imports WHERE file_id = ${fileId};`)
          yield* tx.run(sql`DELETE FROM ocie_symbols WHERE file_id = ${fileId};`)
          yield* tx.run(sql`DELETE FROM ocie_files WHERE id = ${fileId};`)
          yield* tx
            .run(sql`DELETE FROM ocie_fts WHERE project_id = ${projectId} AND file_path = ${relPath};`)
            .pipe(Effect.catchCause(() => Effect.void))
        }),
      )
    })
  }

  /**
   * Completely purges all indexed records for a project.
   */
  public clearProjectIndex(projectId: string): Effect.Effect<void, unknown> {
    const self = this
    return Effect.gen(function* () {
      yield* self.db.transaction((tx) =>
        Effect.gen(function* () {
          yield* tx.run(sql`DELETE FROM ocie_file_relations WHERE project_id = ${projectId};`)
          yield* tx.run(sql`DELETE FROM ocie_exports WHERE project_id = ${projectId};`)
          yield* tx.run(sql`DELETE FROM ocie_imports WHERE project_id = ${projectId};`)
          yield* tx.run(sql`DELETE FROM ocie_symbols WHERE project_id = ${projectId};`)
          yield* tx.run(sql`DELETE FROM ocie_files WHERE project_id = ${projectId};`)
          yield* tx
            .run(sql`DELETE FROM ocie_fts WHERE project_id = ${projectId};`)
            .pipe(Effect.catchCause(() => Effect.void))
        }),
      )
    })
  }

  // =========================================================================
  // INTERNAL HELPERS
  // =========================================================================

  private upsertProjectRecord(
    projectId: string,
    rootPath: string,
    topology: ProjectTopology,
  ): Effect.Effect<void, unknown> {
    const self = this
    return Effect.gen(function* () {
      const now = Date.now()
      const rootPkg = topology.packages.find((p) => p.isRoot)
      const projectName = rootPkg?.name ?? path.basename(rootPath)
      const metadata = {
        languages: topology.languages,
        frameworks: topology.frameworks,
        packageManager: rootPkg?.packageManager ?? "unknown",
        totalPackages: topology.packages.length,
      }
      yield* self.db.run(sql`
        INSERT INTO ocie_projects (id, root_path, name, schema_version, status, metadata, time_created)
        VALUES (${projectId}, ${rootPath}, ${projectName}, 1, 'indexing', ${JSON.stringify(metadata)}, ${now})
        ON CONFLICT(id) DO UPDATE SET
          name = ${projectName},
          status = 'indexing',
          metadata = ${JSON.stringify(metadata)};
      `)
    })
  }

  private collectCandidateFiles(topology: ProjectTopology): string[] {
    const files = new Set<string>()
    // Include topology files that are not ignored and not binary
    for (const f of topology.files ?? []) {
      if (!f.isIgnored && !f.isBinary) {
        files.add(f.relativePath ?? (f as any).path)
      }
    }
    // Include entrypoints
    for (const ep of topology.entryPoints ?? []) {
      files.add(ep.path)
    }
    return Array.from(files).sort()
  }

  private deleteFiles(projectId: string, relPaths: string[]): Effect.Effect<number, unknown> {
    const self = this
    return Effect.gen(function* () {
      const validPaths = relPaths.filter((p) => typeof p === "string" && p.length > 0)
      if (validPaths.length === 0) return 0

      let count = 0
      for (let i = 0; i < validPaths.length; i += BATCH_CHUNK_SIZE) {
        const chunk = validPaths.slice(i, i + BATCH_CHUNK_SIZE)
        const fileIds = chunk.map((p) => `${projectId}#${p}`)

        yield* self.db.transaction((tx) =>
          Effect.gen(function* () {
            for (const p of chunk) {
              yield* tx.run(
                sql`DELETE FROM ocie_file_relations WHERE project_id = ${projectId} AND (importer_path = ${p} OR target_path = ${p});`,
              )
              yield* tx
                .run(sql`DELETE FROM ocie_fts WHERE project_id = ${projectId} AND file_path = ${p};`)
                .pipe(Effect.catchCause(() => Effect.void))
            }
            for (const fid of fileIds) {
              const symCountRow = yield* tx.get<{ count: number }>(sql`
                SELECT COUNT(*) as count FROM ocie_symbols WHERE file_id = ${fid};
              `)
              count += symCountRow?.count ?? 0
              yield* tx.run(sql`DELETE FROM ocie_exports WHERE file_id = ${fid};`)
              yield* tx.run(sql`DELETE FROM ocie_imports WHERE file_id = ${fid};`)
              yield* tx.run(sql`DELETE FROM ocie_symbols WHERE file_id = ${fid};`)
              yield* tx.run(sql`DELETE FROM ocie_files WHERE id = ${fid};`)
            }
          }),
        )
      }
      return count
    })
  }

  private processAndPersistFile(
    projectId: string,
    snapshot: FileSnapshot,
    content: string,
    resolutionContext: ResolutionContext,
    maxSizeBytes: number,
  ): Effect.Effect<number, unknown> {
    const self = this
    return Effect.gen(function* () {
      const fileId = `${projectId}#${snapshot.relPath}`
      const now = Date.now()

      // Handle oversized files: clear stale parsed records and mark skipped_oversized
      if (snapshot.sizeBytes > maxSizeBytes || snapshot.contentHash === "oversized") {
        yield* self.db.transaction((tx) =>
          Effect.gen(function* () {
            yield* tx.run(
              sql`DELETE FROM ocie_file_relations WHERE project_id = ${projectId} AND importer_path = ${snapshot.relPath};`,
            )
            yield* tx.run(sql`DELETE FROM ocie_exports WHERE file_id = ${fileId};`)
            yield* tx.run(sql`DELETE FROM ocie_imports WHERE file_id = ${fileId};`)
            yield* tx.run(sql`DELETE FROM ocie_symbols WHERE file_id = ${fileId};`)
            yield* tx
              .run(sql`DELETE FROM ocie_fts WHERE project_id = ${projectId} AND file_path = ${snapshot.relPath};`)
              .pipe(Effect.catchCause(() => Effect.void))
            yield* tx.run(sql`
              INSERT INTO ocie_files (
                id, project_id, rel_path, content_hash, size_bytes, mtime_ms, language, status,
                symbol_count, import_count, export_count, lines_of_code, error_message, time_indexed
              )
              VALUES (
                ${fileId}, ${projectId}, ${snapshot.relPath}, ${snapshot.contentHash}, ${snapshot.sizeBytes},
                ${snapshot.mtimeMs}, ${snapshot.language}, 'skipped_oversized', 0, 0, 0, 0,
                'File exceeds 2 MB safety ceiling', ${now}
              )
              ON CONFLICT(id) DO UPDATE SET
                content_hash = excluded.content_hash,
                size_bytes = excluded.size_bytes,
                mtime_ms = excluded.mtime_ms,
                language = excluded.language,
                status = 'skipped_oversized',
                symbol_count = 0,
                import_count = 0,
                export_count = 0,
                lines_of_code = 0,
                error_message = excluded.error_message,
                time_indexed = excluded.time_indexed;
            `)
          }),
        )
        return 0
      }

      // Parse AST
      const parsed = parseSourceFile({
        relFilePath: snapshot.relPath,
        content,
        resolutionContext,
      })

      // Transactionally write file, symbols, imports, exports, and relations
      yield* self.db.transaction((tx) =>
        Effect.gen(function* () {
          // 1. Clean existing records for this file
          yield* tx.run(
            sql`DELETE FROM ocie_file_relations WHERE project_id = ${projectId} AND importer_path = ${snapshot.relPath};`,
          )
          yield* tx.run(sql`DELETE FROM ocie_exports WHERE file_id = ${fileId};`)
          yield* tx.run(sql`DELETE FROM ocie_imports WHERE file_id = ${fileId};`)
          yield* tx.run(sql`DELETE FROM ocie_symbols WHERE file_id = ${fileId};`)
          yield* tx
            .run(sql`DELETE FROM ocie_fts WHERE project_id = ${projectId} AND file_path = ${snapshot.relPath};`)
            .pipe(Effect.catchCause(() => Effect.void))

          // 2. Insert or replace file record
          yield* tx.run(sql`
            INSERT INTO ocie_files (
              id, project_id, rel_path, content_hash, size_bytes, mtime_ms, language, status,
              symbol_count, import_count, export_count, lines_of_code, error_message, time_indexed
            )
            VALUES (
              ${fileId}, ${projectId}, ${snapshot.relPath}, ${snapshot.contentHash}, ${snapshot.sizeBytes}, ${snapshot.mtimeMs},
              ${parsed.language}, ${parsed.status}, ${parsed.symbols.length}, ${parsed.imports.length}, ${parsed.exports.length},
              ${parsed.stats.linesOfCode}, ${parsed.error ?? null}, ${now}
            )
            ON CONFLICT(id) DO UPDATE SET
              content_hash = excluded.content_hash,
              size_bytes = excluded.size_bytes,
              mtime_ms = excluded.mtime_ms,
              language = excluded.language,
              status = excluded.status,
              symbol_count = excluded.symbol_count,
              import_count = excluded.import_count,
              export_count = excluded.export_count,
              lines_of_code = excluded.lines_of_code,
              error_message = excluded.error_message,
              time_indexed = excluded.time_indexed;
          `)

          // 3. Insert symbols in safe chunks
          for (let i = 0; i < parsed.symbols.length; i += BATCH_CHUNK_SIZE) {
            const chunk = parsed.symbols.slice(i, i + BATCH_CHUNK_SIZE)
            for (const sym of chunk) {
              const symId = `${projectId}#${sym.id}`
              const parentId = sym.parentId ? `${projectId}#${sym.parentId}` : null
              yield* tx.run(sql`
                INSERT INTO ocie_symbols (
                  id, project_id, file_id, file_path, name, qualified_name, kind, parent_id,
                  start_line, start_column, end_line, end_column, is_exported, is_default_export,
                  visibility, signature, doc_comment, language
                )
                VALUES (
                  ${symId}, ${projectId}, ${fileId}, ${snapshot.relPath}, ${sym.name}, ${sym.qualifiedName}, ${sym.kind}, ${parentId},
                  ${sym.location.startLine}, ${sym.location.startColumn}, ${sym.location.endLine}, ${sym.location.endColumn},
                  ${sym.isExported ? 1 : 0}, ${sym.isDefaultExport ? 1 : 0}, ${sym.visibility ?? null}, ${sym.signature ?? null},
                  ${sym.docComment ?? null}, ${sym.language}
                )
                ON CONFLICT(id) DO UPDATE SET
                  name = excluded.name,
                  qualified_name = excluded.qualified_name,
                  kind = excluded.kind,
                  parent_id = excluded.parent_id,
                  start_line = excluded.start_line,
                  start_column = excluded.start_column,
                  end_line = excluded.end_line,
                  end_column = excluded.end_column,
                  is_exported = excluded.is_exported,
                  is_default_export = excluded.is_default_export,
                  visibility = excluded.visibility,
                  signature = excluded.signature,
                  doc_comment = excluded.doc_comment;
              `)
            }
          }

          // 4. Insert imports
          for (let i = 0; i < parsed.imports.length; i += BATCH_CHUNK_SIZE) {
            const chunk = parsed.imports.slice(i, i + BATCH_CHUNK_SIZE)
            for (const imp of chunk) {
              const impId = `${projectId}#${imp.id}`
              yield* tx.run(sql`
                INSERT INTO ocie_imports (
                  id, project_id, file_id, source_file, module_specifier, kind, is_type_only,
                  is_resolved, resolution_status, resolved_path, imported_symbols,
                  start_line, start_column, end_line, end_column
                )
                VALUES (
                  ${impId}, ${projectId}, ${fileId}, ${snapshot.relPath}, ${imp.moduleSpecifier}, ${imp.kind}, ${imp.isTypeOnly ? 1 : 0},
                  ${imp.isResolved ? 1 : 0}, ${imp.resolutionStatus}, ${imp.resolvedPath ?? null}, ${JSON.stringify(imp.importedSymbols)},
                  ${imp.location.startLine}, ${imp.location.startColumn}, ${imp.location.endLine}, ${imp.location.endColumn}
                )
                ON CONFLICT(id) DO UPDATE SET
                  is_resolved = excluded.is_resolved,
                  resolution_status = excluded.resolution_status,
                  resolved_path = excluded.resolved_path,
                  imported_symbols = excluded.imported_symbols;
              `)

              // Insert file relation if import resolved to a workspace path
              if (imp.resolvedPath) {
                const relationId = `${projectId}#${snapshot.relPath}->${imp.resolvedPath}:import`
                yield* tx.run(sql`
                  INSERT OR IGNORE INTO ocie_file_relations (id, project_id, importer_path, target_path, relation_type)
                  VALUES (${relationId}, ${projectId}, ${snapshot.relPath}, ${imp.resolvedPath}, 'import');
                `)
              }
            }
          }

          // 5. Insert exports
          for (let i = 0; i < parsed.exports.length; i += BATCH_CHUNK_SIZE) {
            const chunk = parsed.exports.slice(i, i + BATCH_CHUNK_SIZE)
            for (const exp of chunk) {
              const expId = `${projectId}#${exp.id}`
              yield* tx.run(sql`
                INSERT INTO ocie_exports (
                  id, project_id, file_id, source_file, kind, is_type_only, re_export_specifier,
                  resolved_re_export_path, exported_symbols, start_line, start_column, end_line, end_column
                )
                VALUES (
                  ${expId}, ${projectId}, ${fileId}, ${snapshot.relPath}, ${exp.kind}, ${exp.isTypeOnly ? 1 : 0},
                  ${exp.reExportModuleSpecifier ?? null}, ${exp.resolvedReExportPath ?? null}, ${JSON.stringify(exp.exportedSymbols)},
                  ${exp.location.startLine}, ${exp.location.startColumn}, ${exp.location.endLine}, ${exp.location.endColumn}
                )
                ON CONFLICT(id) DO UPDATE SET
                  re_export_specifier = excluded.re_export_specifier,
                  resolved_re_export_path = excluded.resolved_re_export_path,
                  exported_symbols = excluded.exported_symbols;
              `)

              if (exp.resolvedReExportPath) {
                const relationId = `${projectId}#${snapshot.relPath}->${exp.resolvedReExportPath}:re_export`
                yield* tx.run(sql`
                  INSERT OR IGNORE INTO ocie_file_relations (id, project_id, importer_path, target_path, relation_type)
                  VALUES (${relationId}, ${projectId}, ${snapshot.relPath}, ${exp.resolvedReExportPath}, 're_export');
                `)
              }
            }
          }

          // 7. Update FTS5 lexical index
          const symbolNames = parsed.symbols.map((s) => s.name).join(" ")
          yield* tx
            .run(
              sql`
            INSERT INTO ocie_fts (project_id, file_path, symbol_names, content)
            VALUES (${projectId}, ${snapshot.relPath}, ${symbolNames}, ${content});
          `,
            )
            .pipe(Effect.catchCause(() => Effect.void))
        }),
      )

      return parsed.symbols.length
    })
  }
}

function detectFileLanguage(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase()
  switch (ext) {
    case ".ts":
    case ".mts":
    case ".cts":
      return "TypeScript"
    case ".tsx":
      return "TSX"
    case ".js":
    case ".mjs":
    case ".cjs":
      return "JavaScript"
    case ".jsx":
      return "JSX"
    case ".py":
      return "Python"
    case ".rs":
      return "Rust"
    case ".go":
      return "Go"
    case ".java":
      return "Java"
    default:
      return "Other"
  }
}
