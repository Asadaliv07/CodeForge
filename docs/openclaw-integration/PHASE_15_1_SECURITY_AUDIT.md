# Phase 15.1 — Security Audit

**Date:** 2026-11-29

## 1. Server & Bridge Authorization

- **HTTP Layer:** All `/api/openclaw/sessions*` routes in `packages/protocol/src/groups/openclaw.ts` & `packages/server/src/handlers/openclaw.ts` run behind `packages/server/src/middleware/authorization.ts` and validate payloads via Effect `HttpApiEndpoint` schemas (`phase15-session-routes.test.ts`).
- **Bridge Layer:** `createGatewaySession`, `patchGatewaySession`, `resetGatewaySession`, and `deleteGatewaySession` enforce `CrossEnginePermissionBroker.assertAllowed({ sourceEngine: "codeforge", targetEngine: "openclaw", subjectType: "agent", subjectId: agentId, action: "openclaw:agent.execute", sessionId: key })` (`phase15-session-lifecycle.test.ts`).
- **Input Validation & Redaction:** `validateSessionKey()` blocks empty/oversized (>200), whitespace, null bytes, and `..` traversal; all errors are scrubbed with `redactSecrets()`.

## 2. Filesystem Security & TOCTOU Assessment (`assertSafeWorkspacePath`)

- **Verified Controls (`phase14-verification-gaps.test.ts`):**
  - Blocks `..` (`/` & `\`), null bytes (`\0`), UNC paths (`\\server\share`), Windows drive-relative paths (`C:relative`), paths outside `allowedRoots`, direct symlinks pointing outside `allowedRoots`, and nested nonexistent paths traversing through escaping symlinks.
- **TOCTOU Limitation (Honest Disclosure — `PARTIAL`):**
  - `assertSafeWorkspacePath()` resolves canonical paths via `realpathSync` in the CodeForge server process before sending the `workspace` string over WS RPC to the separate `upstream/openclaw` process. Because `upstream/openclaw` cannot be modified to accept an `openat`/`O_NOFOLLOW` file descriptor, a narrow kernel-level TOCTOU race remains if a local attacker replaces a directory with a symlink between CodeForge's check and `upstream/openclaw`'s `ensureAgentWorkspace()`.

