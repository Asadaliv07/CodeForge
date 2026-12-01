/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Context Database Service & Connection Lifecycle
 */

export * as ContextDatabase from "./database.js"

import { Context, Effect, Layer } from "effect"
import { EffectDrizzleSqlite } from "../../database/drizzle.js"
import { sqliteLayer, supportsForeignKeyToggle, supportsTuningPragmas } from "#sqlite"
import { applyOcieMigrations } from "./migrations.js"
import { Database } from "../../database/database.js"

export type ContextDatabaseClient = EffectDrizzleSqlite.EffectSQLiteDatabase

export interface ContextDatabaseInterface {
  readonly db: ContextDatabaseClient
}

export class ContextDatabaseService extends Context.Service<ContextDatabaseService, ContextDatabaseInterface>()(
  "@openforge/context/Database",
) {}

export interface DatabaseOptions {
  readonly path?: string
}

const makeDatabase = EffectDrizzleSqlite.makeWithDefaults()

/**
 * Creates an isolated or standalone ContextDatabase layer using SQLite.
 * Suitable for in-memory tests (`:memory:`) or dedicated project context databases (`.openforge/context.db`).
 */
export const contextDatabaseLayer = (options: DatabaseOptions = { path: ":memory:" }) =>
  Layer.effect(
    ContextDatabaseService,
    Effect.gen(function* () {
      const db = yield* makeDatabase
      if (supportsTuningPragmas && options.path !== ":memory:") {
        yield* db.run("PRAGMA journal_mode = WAL")
        yield* db.run("PRAGMA synchronous = NORMAL")
        yield* db.run("PRAGMA busy_timeout = 5000")
      }
      if (supportsForeignKeyToggle) {
        yield* db.run("PRAGMA foreign_keys = ON")
      }
      yield* applyOcieMigrations(db)
      return { db }
    }),
  ).pipe(Layer.provide(sqliteLayer({ filename: options.path ?? ":memory:" })))

/**
 * Adapts an existing OpenForge Database.Service into ContextDatabase.Service,
 * applying OCIE schema migrations on top of the shared application database.
 */
export const contextDatabaseLayerFromExisting = Layer.effect(
  ContextDatabaseService,
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* applyOcieMigrations(db)
    return { db }
  }),
)

export type Interface = ContextDatabaseInterface
export const Service = ContextDatabaseService
export const layer = contextDatabaseLayer
export const layerFromExisting = contextDatabaseLayerFromExisting
