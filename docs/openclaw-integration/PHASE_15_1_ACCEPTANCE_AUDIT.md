# Phase 15.1 — Independent Session Lifecycle Acceptance Audit

**Date:** 2026-11-29  
**Final Decision:** **`CONDITIONALLY APPROVED`**  
**Upstream OpenClaw:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`, `0` local modifications)

---

## 1. Upstream RPC Contract Verification

| RPC Method | Upstream Schema (`upstream/openclaw/packages/gateway-protocol/src/schema/`) | Required / Optional | Bridge & Protocol Alignment | Status |
|---|---|---|---|---|
| `sessions.create` | `SessionsCreateParamsSchema` (`sessions-create.ts:22`) | `key?`, `idempotencyKey?`, `agentId?`, `label?`, `displayName?` | `createGatewaySession()` sends `idempotencyKey` + `agentId` + `key?`/`label?`/`displayName?`, plus `inFlightCreates` dedupe | **PASS** |
| `sessions.list` | `SessionsListParamsSchema` | `{}` | `listGatewaySessions()` maps `key`, `agentId`, `displayName`, `label`, `model`, `updatedAt`, `sessionId`, `syncState` | **PASS** |
| `sessions.patch` | `SessionsPatchParamsSchema` (`sessions-patch.ts:138`) | `key` (req), `agentId?`, `label?`, `model?` | `patchGatewaySession()` sends only defined fields, preserving unrelated metadata | **PASS** |
| `sessions.reset` | `SessionsResetParamsSchema` (`sessions.ts:428`) | `key` (req), `agentId?`, `reason?: "reset" \| "new"` | `resetGatewaySession()` sends `{ key, agentId?, reason }`, UI requires confirmation | **PASS** |
| `sessions.delete` | `SessionsDeleteParamsSchema` (`sessions-delete.ts:7`) | `key` (req), `agentId?`, `deleteTranscript?` | `deleteGatewaySession()` defaults `deleteTranscript: false`, returns `{ deletedUpstream, deletedLocal, alreadyMissing }` | **PASS** |
| `chat.history` | `chat-history-handler.ts` | `sessionKey` (req), `limit?` | `getHistory()` maps `messages[]` without duplicate local storage | **PASS** |

## 2. Audit Findings & Acceptance Criteria

| Finding | Classification | Evidence |
|---|---|---|
| Upstream RPC contracts & `idempotencyKey` | **PASS** | Verified in `sessions-create.ts:24` (`idempotentDurableSessionCreate`) + `inFlightCreates` dedupe (`phase15-1-acceptance-audit.test.ts`) |
| Session creation retry safety & concurrency | **PASS** | Concurrent calls share 1 RPC; timeout creates no local link; re-adoption preserves `codeforgeSessionId` (`phase15-1-acceptance-audit.test.ts`) |
| SQLite & Gateway consistency (`openclaw_session_links`) | **PASS** | Silent `Effect.void` catch replaced with `sqliteSynced` + `persistenceError` reporting in `packages/server/src/handlers/openclaw.ts` |
| Reset & delete semantics (`deleteTranscript: false`) | **PASS** | Verified on live Gateway (`phase15-1-acceptance-audit.test.ts`); UI confirmation explicitly states `"Confirm (Keep Transcript)"` |
| Reconciliation (`reconcile()`, `listGatewaySessions()`) | **PASS** | Non-destructive by default; detects `synced`, `upstreamOnly`, `localOnly`, and `agentMismatches` (`phase15-1-acceptance-audit.test.ts`) |
| Server-side permission enforcement | **PASS** | Direct HTTP routes enforce `authorization.ts` + Effect schemas; bridge enforces `CrossEnginePermissionBroker.assertAllowed` |
| Filesystem security (`assertSafeWorkspacePath`) | **PARTIAL** | Canonical `realpathSync` + symlink escape checks **PASS** (`phase14-verification-gaps.test.ts`); cross-process TOCTOU window between CodeForge check and `upstream/openclaw` string RPC is inherent and documented |
| Live external LLM completions (`chat.send`) | **BLOCKED** | `ENV_KEYS: []` — no external provider API keys available |

## 3. Approval Condition

**`CONDITIONALLY APPROVED`** for Controlled Beta: all session lifecycle, SQLite consistency, permission, and live Gateway tests pass. Full production release remains gated on live provider credentials (`BLK-03`) and multi-platform clean-VM validation (`BLK-04`).

