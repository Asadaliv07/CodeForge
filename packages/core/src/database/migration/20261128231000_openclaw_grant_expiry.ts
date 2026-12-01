import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128231000_openclaw_grant_expiry",
  up(tx) {
    return Effect.gen(function* () {
      const cols = yield* tx.all<{ name: string }>(`PRAGMA table_info(\`openclaw_permission_grants\`)`)
      if (!cols.some((c) => c.name === "expires_at")) {
        yield* tx.run(`ALTER TABLE \`openclaw_permission_grants\` ADD COLUMN \`expires_at\` INTEGER`)
      }
    })
  },
}

export default migration

