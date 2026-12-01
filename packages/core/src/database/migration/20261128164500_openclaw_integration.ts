import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128164500_openclaw_integration",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE IF NOT EXISTS \`openclaw_session_links\` (
          \`id\` TEXT PRIMARY KEY,
          \`openclaw_session_key\` TEXT NOT NULL UNIQUE,
          \`codeforge_session_id\` TEXT NOT NULL,
          \`channel\` TEXT,
          \`peer_id\` TEXT,
          \`agent_id\` TEXT,
          \`status\` TEXT NOT NULL DEFAULT 'active',
          \`created_at\` INTEGER NOT NULL,
          \`updated_at\` INTEGER NOT NULL
        )
      `)
      yield* tx.run(`
        CREATE TABLE IF NOT EXISTS \`openclaw_delegations\` (
          \`request_id\` TEXT PRIMARY KEY,
          \`openclaw_session_key\` TEXT NOT NULL,
          \`codeforge_session_id\` TEXT,
          \`agent_id\` TEXT NOT NULL,
          \`channel\` TEXT,
          \`peer_id\` TEXT,
          \`workspace_dir\` TEXT NOT NULL,
          \`prompt\` TEXT NOT NULL,
          \`status\` TEXT NOT NULL,
          \`summary\` TEXT,
          \`error\` TEXT,
          \`duration_ms\` INTEGER NOT NULL DEFAULT 0,
          \`created_at\` INTEGER NOT NULL
        )
      `)
      yield* tx.run(`
        CREATE TABLE IF NOT EXISTS \`openclaw_permission_grants\` (
          \`id\` TEXT PRIMARY KEY,
          \`subject_type\` TEXT NOT NULL,
          \`subject_id\` TEXT NOT NULL,
          \`action\` TEXT NOT NULL,
          \`decision\` TEXT NOT NULL,
          \`reason\` TEXT,
          \`created_at\` INTEGER NOT NULL,
          \`updated_at\` INTEGER NOT NULL
        )
      `)
      yield* tx.run(`
        CREATE TABLE IF NOT EXISTS \`openclaw_audit_log\` (
          \`id\` TEXT PRIMARY KEY,
          \`timestamp\` INTEGER NOT NULL,
          \`source_engine\` TEXT NOT NULL,
          \`target_engine\` TEXT NOT NULL,
          \`subject_id\` TEXT NOT NULL,
          \`action\` TEXT NOT NULL,
          \`decision\` TEXT NOT NULL,
          \`allowed\` INTEGER NOT NULL,
          \`reason\` TEXT NOT NULL
        )
      `)
    })
  },
}

export default migration
