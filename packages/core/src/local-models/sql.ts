import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"
import { absoluteColumn } from "../database/path.js"
import { Timestamps } from "../database/schema.sql.js"
import type { LocalModelSchema } from "./schema.js"
import type { EffectDrizzleSqlite } from "../database/drizzle.js"

export type DatabaseClient = EffectDrizzleSqlite.EffectSQLiteDatabase
export type Transaction = Parameters<Parameters<DatabaseClient["transaction"]>[0]>[0]

export const LocalModelTable = sqliteTable(
  "local_model",
  {
    id: text().$type<LocalModelSchema.ID>().primaryKey(),
    name: text().notNull(),
    file_path: absoluteColumn().notNull(),
    file_size_bytes: integer().notNull(),
    file_hash: text(),
    format: text().$type<"gguf">().notNull().default("gguf"),
    architecture: text().notNull(),
    parameter_count: text().notNull(),
    quantization: text().notNull(),
    context_length: integer().notNull(),
    capabilities_json: text({ mode: "json" }).$type<LocalModelSchema.Capabilities>().notNull(),
    runtime_settings_json: text({ mode: "json" }).$type<LocalModelSchema.RuntimeSettings>().notNull(),
    status: text().$type<LocalModelSchema.Status>().notNull().default("ready"),
    error_message: text(),
    ...Timestamps,
    time_last_used: integer(),
  },
  (table) => [
    uniqueIndex("local_model_file_path_unique_idx").on(table.file_path),
    index("local_model_architecture_idx").on(table.architecture),
    index("local_model_status_idx").on(table.status),
  ],
)
