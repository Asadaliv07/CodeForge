# Phase 15 — OpenClaw Session Lifecycle Synchronization Report

**Date:** 2026-11-29  
**Upstream OpenClaw:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`, `0` local modifications)

---

## 1. Architecture & Source-of-Truth Boundaries

```
CodeForge UI (packages/app/src/openclaw/screen.tsx + api.ts)
  → Protocol (packages/protocol/src/groups/openclaw.ts)
    → Server Handler (packages/server/src/handlers/openclaw.ts + SQLite openclaw_session_links)
      → OpenClawSessionBridge (packages/codeforge-openclaw/src/session-bridge/session-bridge.ts)
        → OpenClawGatewayManager (WS v4 RPC)
          → upstream/openclaw (sessions.list, sessions.create, sessions.patch, sessions.reset, sessions.delete)
```

- **Source-of-Truth Split:**
  - **Upstream OpenClaw:** Authoritative for Gateway session state, model/label metadata, and conversation history (`chat.history`).
  - **CodeForge SQLite (`openclaw_session_links`):** Authoritative for CodeForge↔OpenClaw session mapping (`openclawSessionKey`, `codeforgeSessionId`, `channel`, `peerId`, `agentId`, `status`).

## 2. Lifecycle Operations Implemented

1. **List & Sync State (`sessions.list` → `GET /api/openclaw/sessions`):**
   - Computes `syncState` per session (`"synced"` | `"upstream_only"` | `"local_only"`).
2. **Idempotent Creation (`sessions.create` → `POST /api/openclaw/sessions`):**
   - Assigns `idempotencyKey` (`randomUUID()`), creates upstream session first, and writes `openclaw_session_links` ONLY after Gateway succeeds.
3. **Partial Metadata Patch (`sessions.patch` → `POST /api/openclaw/sessions/patch`):**
   - Updates supported fields (`agentId`, `label`, `model`) without replacing unrelated metadata.
4. **Safe Reset (`sessions.reset` → `POST /api/openclaw/sessions/reset`):**
   - Requires UI confirmation explaining context reset; calls `sessions.reset` and preserves local link metadata.
5. **Safe Deletion (`sessions.delete` → `POST /api/openclaw/sessions/delete`):**
   - Requires UI confirmation; defaults `deleteTranscript: false`. Removes local SQLite row ONLY if upstream deletion succeeds; on upstream failure, marks local link `"failed"` for recovery.
6. **Non-Destructive Reconciliation (`reconcile()` → `POST /api/openclaw/sessions/reconcile`):**
   - Detects `synced`, `upstreamOnly`, and `localOnly` keys without deleting data; optional `adoptUpstream: true` adopts upstream sessions into local links without duplicates.

## 3. Files Created & Modified

- **Modified:**
  - `packages/codeforge-openclaw/src/session-bridge/session-bridge.ts`
  - `packages/codeforge-openclaw/src/index.ts`
  - `packages/codeforge-openclaw/src/agent-bridge/agent-bridge.ts` (`assertSafeWorkspacePath` canonical + symlink check)
  - `packages/protocol/src/groups/openclaw.ts`
  - `packages/server/src/handlers/openclaw.ts`
  - `packages/app/src/openclaw/api.ts`
  - `packages/app/src/openclaw/screen.tsx`
- **Created:**
  - `packages/codeforge-openclaw/test/phase14-verification-gaps.test.ts`
  - `packages/codeforge-openclaw/test/phase15-session-lifecycle.test.ts`
  - `packages/server/test/phase15-session-routes.test.ts`
  - `docs/openclaw-integration/PHASE_14_FINAL_VERIFICATION_REPORT.md`

