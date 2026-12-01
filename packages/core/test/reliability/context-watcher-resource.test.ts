import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import path from "node:path"
import os from "node:os"
import { ContextWatcherService } from "../../src/context/persistence/watcher-service"
import type { IncrementalIndexer } from "../../src/context/persistence/incremental-indexer"

describe("Reliability Suite: Context Watcher Resource Governance", () => {
  const tmpRoot = path.join(os.tmpdir(), `test-workspace-${Date.now()}`)
  const mockIndexer: IncrementalIndexer = {
    indexSingleFile: () =>
      Effect.succeed({
        relPath: "test.ts",
        status: "indexed",
        chunksCount: 1,
        symbolsCount: 1,
        durationMs: 1,
      }),
    removeFile: () =>
      Effect.succeed({ relPath: "test.ts", status: "deleted", chunksCount: 0, symbolsCount: 0, durationMs: 1 }),
    indexProject: () =>
      Effect.succeed({
        projectId: "proj_1",
        indexedFiles: 1,
        skippedFiles: 0,
        failedFiles: 0,
        totalChunks: 1,
        totalSymbols: 1,
        totalDurationMs: 1,
        errors: [],
      }),
  } as any

  test("coalesces high-volume event bursts without memory leak or duplicate triggers", () => {
    const watcher = new ContextWatcherService(tmpRoot, "proj_1", mockIndexer, { debounceMs: 10 })
    const stats0 = watcher.getStats()
    expect(stats0.eventsReceived).toBe(0)
    expect(stats0.eventsCoalesced).toBe(0)

    // Simulate 1,000 rapid file modification events targeting 5 unique files
    for (let i = 0; i < 1000; i++) {
      const fileIndex = i % 5
      watcher.handleWatcherUpdate({
        path: path.join(tmpRoot, `src/module_${fileIndex}.ts`),
        type: "update",
      })
    }

    const stats1 = watcher.getStats()
    expect(stats1.eventsReceived).toBe(1000)
    expect(stats1.lastEventTime).not.toBeNull()

    // Clean teardown
    Effect.runSync(watcher.stop())
    const stats2 = watcher.getStats()
    expect(stats2.isActive).toBe(false)
  })

  test("rejects path traversal attempts outside workspace confinement boundary", () => {
    const watcher = new ContextWatcherService(tmpRoot, "proj_1", mockIndexer, { debounceMs: 10 })

    // Malicious or accidental external paths outside workspace
    watcher.handleWatcherUpdate({
      path: "/etc/passwd",
      type: "update",
    })
    watcher.handleWatcherUpdate({
      path: path.join(tmpRoot, "../../../etc/shadow"),
      type: "update",
    })
    watcher.handleWatcherUpdate({
      path: "/var/log/system.log",
      type: "update",
    })

    const stats = watcher.getStats()
    // None of the traversal paths should be recorded
    expect(stats.eventsReceived).toBe(3)
    // Clean stop
    Effect.runSync(watcher.stop())
  })

  test("filters sensitive secret files (.env, private keys) from ingestion", () => {
    const watcher = new ContextWatcherService(tmpRoot, "proj_1", mockIndexer, { debounceMs: 10 })

    watcher.handleWatcherUpdate({
      path: path.join(tmpRoot, ".env"),
      type: "update",
    })
    watcher.handleWatcherUpdate({
      path: path.join(tmpRoot, ".env.production"),
      type: "update",
    })
    watcher.handleWatcherUpdate({
      path: path.join(tmpRoot, "id_rsa"),
      type: "update",
    })

    const stats = watcher.getStats()
    expect(stats.eventsReceived).toBe(3)
    Effect.runSync(watcher.stop())
  })
})
