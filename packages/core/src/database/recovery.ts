/**
 * OpenForge Production Reliability
 * Phase 10.6 — Database State Recovery & Integrity Check
 *
 * Provides non-destructive diagnostics, integrity verification, and safe
 * quarantine/backup procedures for SQLite database files.
 */

export * as DatabaseRecovery from "./recovery.js"

import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { copyFileSync, existsSync } from "node:fs"
import type { EffectDrizzleSqlite } from "./drizzle.js"

export interface IntegrityCheckResult {
  readonly ok: boolean
  readonly details: string[]
}

/**
 * Executes SQLite PRAGMA quick_check to verify page tree and B-tree consistency.
 */
export const checkIntegrity = (
  db: EffectDrizzleSqlite.EffectSQLiteDatabase,
): Effect.Effect<IntegrityCheckResult, unknown> =>
  Effect.gen(function* () {
    try {
      const rows = yield* db.all<{ quick_check?: string; integrity_check?: string }>(sql`PRAGMA quick_check(10)`)
      const details = rows.map((r) => r.quick_check ?? r.integrity_check ?? "unknown")
      const ok = details.length === 1 && details[0] === "ok"
      return { ok, details }
    } catch (err) {
      return {
        ok: false,
        details: [err instanceof Error ? err.message : String(err)],
      }
    }
  })

/**
 * Safely creates a timestamped backup of a suspected or corrupted database file
 * and its WAL sidecars before any recovery or remediation attempt.
 * Never deletes or silently destroys user data.
 */
export const quarantineCorruptedFile = (filepath: string): Effect.Effect<string | null> =>
  Effect.sync(() => {
    if (!filepath || filepath === ":memory:" || !existsSync(filepath)) {
      return null
    }

    const stamp = new Date().toISOString().replace(/[-:T]/g, "").replace(/\..+/, "")
    const backupTarget = `${filepath}.corrupt-${stamp}.bak`

    try {
      copyFileSync(filepath, backupTarget)
      if (existsSync(`${filepath}-wal`)) {
        copyFileSync(`${filepath}-wal`, `${backupTarget}-wal`)
      }
      if (existsSync(`${filepath}-shm`)) {
        copyFileSync(`${filepath}-shm`, `${backupTarget}-shm`)
      }
      return backupTarget
    } catch (err) {
      // If backup copy fails, return null
      return null
    }
  })
