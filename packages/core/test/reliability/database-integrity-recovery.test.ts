import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database"
import { DatabaseRecovery } from "../../src/database/recovery"
import { existsSync, unlinkSync, writeFileSync } from "node:fs"
import path from "node:path"
import os from "node:os"

describe("Reliability Suite: Database Integrity & Recovery", () => {
  test("performs non-destructive quick check on healthy SQLite database", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Database.Service
        return yield* DatabaseRecovery.checkIntegrity(db)
      }).pipe(
        Effect.provide(Database.layer({ path: ":memory:" })),
        Effect.provide(Layer.succeed(Global.Service, Global.make())),
      ),
    )

    expect(result.ok).toBe(true)
    expect(result.details).toContain("ok")
  })

  test("quarantines a corrupted database file with timestamped backup without destroying original", async () => {
    const tmpDir = os.tmpdir()
    const corruptDbPath = path.join(tmpDir, `test-corrupt-${Date.now()}.db`)
    const corruptWalPath = `${corruptDbPath}-wal`

    // Create synthetic corrupted database and WAL files
    writeFileSync(corruptDbPath, "MALFORMED_SQLITE_HEADER_CONTENT_BYTES")
    writeFileSync(corruptWalPath, "MALFORMED_WAL_BYTES")

    const backupFile = await Effect.runPromise(DatabaseRecovery.quarantineCorruptedFile(corruptDbPath))

    expect(backupFile).not.toBeNull()
    expect(backupFile).toContain(".corrupt-")
    expect(existsSync(backupFile!)).toBe(true)
    expect(existsSync(`${backupFile!}-wal`)).toBe(true)
    // Non-destructive check: original file must still be present
    expect(existsSync(corruptDbPath)).toBe(true)

    // Cleanup synthetic test files
    try {
      unlinkSync(corruptDbPath)
      unlinkSync(corruptWalPath)
      unlinkSync(backupFile!)
      unlinkSync(`${backupFile!}-wal`)
    } catch {}
  })
})
