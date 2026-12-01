# Phase 5: Productization, Installation & Distribution Plan

## 1. Existing Architecture & Reusable Infrastructure

- **Integration Bridge (`@opencode/codeforge-openclaw`):** Process supervisor, WS v4 client, Gateway manager with `reconnectLoop()`, `CrossEnginePermissionBroker` with `expiresAt`, `UnifiedModeOrchestrator` with per-session serialization, and 10 subsystem bridges.
- **Server (`@opencode/server` + `@opencode/protocol`):** 31 `/api/openclaw/*` endpoints, `Authorization` middleware (`ServerAuth`), `PermissionPolicy.Service` sync, `Session.Service` delegation, and SQLite persistence (`openclaw_session_links`, `openclaw_delegations`, `openclaw_permission_grants`, `openclaw_audit_log`).
- **UI (`@opencode/app`):** 15-section `/openclaw/:section` Control Center using CodeForge `v2` design tokens and `@opencode/ui` primitives.
- **Desktop (`@opencode/desktop`):** Electron `electron-vite` + `electron-builder` packaging pipeline.

## 2. Identified Gaps to Resolve

1. **P0 — `SEC-03` SQLite Grant Expiration:** `openclaw_permission_grants` lacks `expires_at` column; expired grants must persist expiration across restarts and never be restored as valid.
2. **P0 — Runtime Detection & First-Run Wizard:** Users need an in-app 7-step initialization wizard backed by real runtime detection (Node.js, `pnpm`, `upstream/openclaw` build/commit, port availability, provider status, Gateway WS v4 health, default permissions).
3. **P0 — Runtime Manager & Permission Control Center:** Enhance `/openclaw` with live runtime metrics (version, commit, PID, port, RSS, uptime, update check) and categorized permission controls (allow once / temporary / permanent / deny / revoke).
4. **P1 — Backup, Restore & Diagnostics Export:** Provide safe SQLite-backed JSON backup/restore (excluding secrets by default, with SHA-256 integrity verification) and redacted diagnostic report export.
5. **P2 — Upstream Update Manager & Distribution:** Safe upstream status/check (`git status`, commit tracking, non-destructive update check) and packaging alignment.

## 3. Implementation Sequence

1. Add idempotent SQLite migration `20261128231000_openclaw_grant_expiry.ts` + update `OpenClawHandler` persistence/hydration + regression test.
2. Implement `RuntimeDetector`, `DiagnosticsGenerator`, `BackupManager`, and `UpstreamUpdateManager` in `@opencode/codeforge-openclaw`.
3. Expose `/api/openclaw/runtime/*`, `/api/openclaw/backup/*`, `/api/openclaw/diagnostics`, and `/api/openclaw/upstream/*` in `@opencode/protocol` and `@opencode/server`.
4. Implement First-Run Initialization Wizard (`/openclaw/wizard`) and upgrade Runtime Manager, Permission Control Center, Diagnostics, Backup & Restore, and Upstream Update views in `@opencode/app`.
5. Run full typechecks, unit tests, server integration tests, and production build.

