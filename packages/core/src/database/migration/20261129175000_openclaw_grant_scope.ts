import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261129175000_openclaw_grant_scope",
  up(tx) {
    return Effect.gen(function* () {
      const cols = yield* tx.all<{ name: string }>(`PRAGMA table_info(\`openclaw_permission_grants\`)`)
      if (!cols.some((c) => c.name === "scope")) {
        yield* tx.run(`ALTER TABLE \`openclaw_permission_grants\` ADD COLUMN \`scope\` TEXT`)
      }
      if (!cols.some((c) => c.name === "session_id")) {
        yield* tx.run(`ALTER TABLE \`openclaw_permission_grants\` ADD COLUMN \`session_id\` TEXT`)
      }
    })
  },
}

export default migration

