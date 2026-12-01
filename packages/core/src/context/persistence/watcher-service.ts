/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Filesystem Watcher Service & Event Coalescing
 */

export * as ContextWatcher from "./watcher-service.js"

import path from "node:path"
import { realpathSync } from "node:fs"
import { Effect, Scope, Stream, Exit } from "effect"
import { Watcher, type Update as WatcherUpdate } from "../../filesystem/watcher.js"
import { isSensitiveFile, isWithinWorkspace } from "../directory-scanner.js"
import type { ProjectTopology } from "../types.js"
import type { IncrementalIndexer, SingleFileIndexResult, IndexingResult } from "./incremental-indexer.js"

export interface WatcherConfig {
  /** Debounce window for coalescing burst events in milliseconds (default: 50ms) */
  debounceMs?: number
  /** List of directory patterns to ignore (e.g. node_modules, .git, dist) */
  ignorePatterns?: string[]
}

export type CoalescedAction = "upsert" | "delete"

export interface CoalescedEvent {
  relPath: string
  action: CoalescedAction
}

export interface WatcherStats {
  isActive: boolean
  eventsReceived: number
  eventsCoalesced: number
  reindexCount: number
  lastEventTime: number | null
}

const DEFAULT_DEBOUNCE_MS = 50
const DEFAULT_IGNORES = [
  "**/.git/**",
  "**/node_modules/**",
  "**/dist/**",
  "**/build/**",
  "**/.turbo/**",
  "**/.cache/**",
]

export class ContextWatcherService {
  private activeScope: Scope.Closeable | null = null
  private pendingEvents = new Map<string, CoalescedAction>()
  private debounceTimer: any = null
  private isFlushing = false
  private eventsReceived = 0
  private eventsCoalesced = 0
  private reindexCount = 0
  private lastEventTime: number | null = null

  constructor(
    private readonly rootPath: string,
    private readonly projectId: string,
    private readonly indexer: IncrementalIndexer,
    private readonly config: WatcherConfig = {},
  ) {}

  /**
   * Starts watching the project root directory.
   */
  public start(watcher: Watcher.Interface): Effect.Effect<void, unknown> {
    const self = this
    return Effect.gen(function* () {
      if (self.activeScope) {
        return // Already active
      }

      const scope = yield* Scope.make()
      self.activeScope = scope

      const canonicalRoot = path.resolve(self.rootPath)
      const ignores = self.config.ignorePatterns ?? DEFAULT_IGNORES

      const updatesStream = yield* watcher.subscribe({
        path: canonicalRoot,
        type: "directory",
        ignore: ignores,
      })

      // Fork background fiber in the watcher's scope
      yield* Effect.forkScoped(
        Stream.runForEach(updatesStream, (event) =>
          Effect.sync(() => {
            self.handleWatcherUpdate(event)
          }),
        ),
      ).pipe(Scope.provide(scope))

      yield* Effect.logInfo("context watcher started", { rootPath: canonicalRoot, projectId: self.projectId })
    })
  }

  /**
   * Stops the active filesystem watcher and clears pending debounce buffers.
   */
  public stop(): Effect.Effect<void> {
    const self = this
    return Effect.gen(function* () {
      if (self.debounceTimer) {
        clearTimeout(self.debounceTimer)
        self.debounceTimer = null
      }
      self.pendingEvents.clear()

      if (self.activeScope) {
        const scope = self.activeScope
        self.activeScope = null
        yield* Scope.close(scope, Exit.void)
        yield* Effect.logInfo("context watcher stopped", { projectId: self.projectId })
      }
    })
  }

  /**
   * Ingests a raw watcher update event, normalizes coordinates, filters secrets, and coalesces.
   */
  public handleWatcherUpdate(update: WatcherUpdate): void {
    this.eventsReceived++
    this.lastEventTime = Date.now()

    const rawPath = update.path
    const canonicalRoot = path.resolve(this.rootPath)

    // Workspace boundary confinement check
    if (!isWithinWorkspace(rawPath, canonicalRoot) && !rawPath.startsWith(canonicalRoot)) {
      return
    }

    const relPath = path.relative(canonicalRoot, rawPath).replace(/\\/g, "/")
    if (!relPath || relPath.startsWith("..") || path.isAbsolute(relPath)) {
      return
    }

    // Security check: Ignore secret and sensitive files
    if (isSensitiveFile(relPath)) {
      return
    }

    // Security check: Symlink escape confinement
    try {
      const real = realpathSync(rawPath)
      let resolvedRoot = canonicalRoot
      try {
        resolvedRoot = realpathSync(canonicalRoot)
      } catch {}
      if (!isWithinWorkspace(real, resolvedRoot)) {
        return
      }
    } catch {
      // For deleted files, realpathSync may fail; deletion events remain valid
    }

    // Coalesce action
    const current = this.pendingEvents.get(relPath)
    if (update.type === "delete") {
      this.pendingEvents.set(relPath, "delete")
    } else {
      // create or update
      if (current === undefined || current === "delete" || current === "upsert") {
        this.pendingEvents.set(relPath, "upsert")
      }
    }

    this.scheduleDebounceFlush()
  }

  /**
   * Immediately flushes all coalesced events and indexes affected files.
   * If additional events arrive while flushing, the loop continues until drained.
   */
  public flush(): Effect.Effect<SingleFileIndexResult[], unknown> {
    const self = this
    return Effect.gen(function* () {
      if (self.debounceTimer) {
        clearTimeout(self.debounceTimer)
        self.debounceTimer = null
      }

      if (self.isFlushing) {
        return []
      }

      self.isFlushing = true
      const results: SingleFileIndexResult[] = []

      try {
        while (self.pendingEvents.size > 0) {
          const batch = Array.from(self.pendingEvents.entries()).map(([relPath, action]) => ({
            relPath,
            action,
          }))
          self.eventsCoalesced += batch.length
          self.pendingEvents.clear()

          for (const item of batch) {
            try {
              if (item.action === "delete") {
                yield* self.indexer.removeSingleFile(self.projectId, item.relPath)
                results.push({
                  projectId: self.projectId,
                  relPath: item.relPath,
                  status: "deleted",
                  symbolsCount: 0,
                  durationMs: 0,
                })
              } else {
                const res = yield* self.indexer.indexSingleFile(self.projectId, self.rootPath, item.relPath)
                results.push(res)
              }
              self.reindexCount++
            } catch (err) {
              yield* Effect.logWarning("failed to index changed file from watcher event", {
                relPath: item.relPath,
                error: String(err),
              })
            }
          }
        }
      } finally {
        self.isFlushing = false
      }

      return results
    })
  }

  /**
   * Reconciles the persistent database against live filesystem contents to recover any dropped events.
   */
  public reconcile(topology: ProjectTopology): Effect.Effect<IndexingResult, unknown> {
    const self = this
    return Effect.gen(function* () {
      yield* Effect.logInfo("running context index reconciliation", { projectId: self.projectId })
      const res = yield* self.indexer.indexProject(topology)
      return res
    })
  }

  /**
   * Retrieves operational statistics for the watcher.
   */
  public getStats(): WatcherStats {
    return {
      isActive: this.activeScope !== null,
      eventsReceived: this.eventsReceived,
      eventsCoalesced: this.eventsCoalesced,
      reindexCount: this.reindexCount,
      lastEventTime: this.lastEventTime,
    }
  }

  private scheduleDebounceFlush(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    const debounceMs = this.config.debounceMs ?? DEFAULT_DEBOUNCE_MS
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (!this.activeScope) return
      Effect.runPromise(this.flush()).catch(() => {})
    }, debounceMs)
  }
}
