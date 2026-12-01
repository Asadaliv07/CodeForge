# Phase 15.1 — Session Consistency & Source-of-Truth Report

**Date:** 2026-11-29

## 1. Source-of-Truth Ownership

| Data | Authoritative Owner | Secondary / Cache |
|---|---|---|
| Session existence, `label`, `model`, `updatedAt`, `chat.history` | **Upstream OpenClaw Gateway** | Listed via `sessions.list` / `chat.history` |
| CodeForge↔OpenClaw mapping (`codeforgeSessionId`, `channel`, `peerId`, `status`) | **CodeForge SQLite (`openclaw_session_links`)** | Hydrated into `OpenClawSessionBridge` on startup |

## 2. Failure Mode Analysis & Fixes

1. **Gateway succeeds, SQLite fails:**
   - *Before:* `packages/server/src/handlers/openclaw.ts` used `.pipe(Effect.catch(() => Effect.void))`, silently swallowing SQLite errors.
   - *After (Fixed):* Handlers log a structured warning and return `sqliteSynced: false` with `persistenceError` so callers/UI can detect the discrepancy and recover via `reconcile()`.
2. **Gateway fails / times out, SQLite untouched:**
   - `createGatewaySession()` writes `linksByKey` and SQLite ONLY after `sessions.create` succeeds (`phase15-1-acceptance-audit.test.ts` verified timeout leaves no local link).
   - `deleteGatewaySession()` deletes `linksByKey` and SQLite ONLY after `sessions.delete` succeeds; on Gateway failure, local link is marked `"failed"` for recovery (`phase15-session-lifecycle.test.ts`).
3. **Concurrent / Duplicate Creation:**
   - `inFlightCreates` deduplicates concurrent calls sharing `idempotencyKey` or `key` (`phase15-1-acceptance-audit.test.ts`: 2 concurrent calls → 1 RPC).
   - Re-adopting an existing key preserves the existing `codeforgeSessionId` and `agentId`.
4. **Reconciliation (`reconcile()`):**
   - Non-destructive by default; reports `synced`, `upstreamOnly`, `localOnly`, and `agentMismatches` without deleting or overwriting records.

