/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.3 — Content Hash-Based Change Detection & Delta Calculation
 */

import { createHash } from "node:crypto"
import type { OcieFileRecord } from "./schema.js"

export interface FileSnapshot {
  /** Workspace-relative POSIX file path */
  relPath: string
  /** SHA-256 64-character lowercase hex digest */
  contentHash: string
  /** File size in bytes */
  sizeBytes: number
  /** Filesystem last-modified timestamp in milliseconds */
  mtimeMs: number
  /** Detected language */
  language: string
}

export interface ChangeDelta {
  /** Newly discovered files requiring full parsing and insertion */
  added: FileSnapshot[]
  /** Existing files whose content hash changed, requiring re-parsing */
  modified: FileSnapshot[]
  /** Previously indexed files no longer present on disk, requiring removal */
  deleted: string[]
  /** Files whose content hash is identical to database, safely skipped */
  unchanged: string[]
}

/**
 * Computes a deterministic SHA-256 hex digest of file contents.
 */
export function calculateContentHash(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex")
}

/**
 * Compares current filesystem snapshots against persisted file records from SQLite.
 * Content hashes serve as the definitive source of truth for change detection.
 */
export function computeChangeDelta(
  persistedMap: Map<string, OcieFileRecord>,
  currentSnapshots: FileSnapshot[],
): ChangeDelta {
  const added: FileSnapshot[] = []
  const modified: FileSnapshot[] = []
  const unchanged: string[] = []
  const seenCurrentPaths = new Set<string>()

  for (const snapshot of currentSnapshots) {
    seenCurrentPaths.add(snapshot.relPath)
    const existing = persistedMap.get(snapshot.relPath)

    if (!existing) {
      // Not in database -> newly added file
      added.push(snapshot)
    } else if (existing.contentHash !== snapshot.contentHash) {
      // Content hash changed -> modified file
      modified.push(snapshot)
    } else {
      // Identical content hash -> skip parsing!
      unchanged.push(snapshot.relPath)
    }
  }

  // Files in database that are no longer in current snapshots -> deleted files
  const deleted: string[] = []
  for (const [relPath] of persistedMap) {
    if (!seenCurrentPaths.has(relPath)) {
      deleted.push(relPath)
    }
  }

  return {
    added,
    modified,
    deleted,
    unchanged,
  }
}
