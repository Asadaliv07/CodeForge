/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Incremental Indexing & Persistent Storage Subsystem Entrypoint
 */

export * from "./schema.js"
export * from "./migrations.js"
export {
  ContextDatabase,
  ContextDatabaseService,
  type ContextDatabaseClient,
  type ContextDatabaseInterface,
  type DatabaseOptions,
  contextDatabaseLayer,
  contextDatabaseLayerFromExisting,
} from "./database.js"
export * from "./change-detector.js"
export * from "./incremental-indexer.js"
export * from "./persistent-query-engine.js"
export * from "./watcher-service.js"
