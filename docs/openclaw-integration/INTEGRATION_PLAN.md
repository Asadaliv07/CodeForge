# OpenClaw Integration Plan

## Phase Execution Sequence

1. **Phase 0 (Completed):** Clone `upstream/openclaw` (`4259c73`), install isolated `pnpm` dependencies, build upstream (`pnpm build` passed), verify CLI, write `IMPORT_VERIFICATION.md`.
2. **Phase 1 (Completed):** Audit both architectures, produce mapping, security review, upstream tracking, and integration plan.
3. **Phase 2–3 (Bridge & Gateway):** Create `packages/codeforge-openclaw` workspace package with:
   - Process supervisor (independent start/stop/restart, crash detection, exponential backoff recovery, log ring-buffer).
   - Native OpenClaw Gateway WebSocket RPC client (protocol v3 handshake, token auth, request/response correlation, event streaming, cancellation).
   - Typed contracts for all 11 subsystem bridges + Unified Mode cross-engine delegation (`Telegram/OpenClaw -> CodeForge Session -> Streamed Progress -> OpenClaw -> Channel`).
4. **Phase 4–12 (Backend Subsystem Bridges & Permission Broker):**
   - Authoritative `PermissionBroker` enforcing CodeForge `PermissionPolicy` + OpenClaw approval policies for all cross-engine actions.
   - Channel, Agent, Memory, Skill, Plugin, Automation/Cron, Tool/Browser, Device/Node/Voice, and Provider bridges.
5. **Phase 13 (Database & Storage):**
   - Additive, non-destructive SQLite migration in `packages/core/src/database/migration/` for `openclaw_session_links`, `openclaw_delegations`, `openclaw_permission_grants`, and `openclaw_audit_log`.
6. **Phase 3–14 (Server API & CodeForge UI):**
   - Add `@opencode/protocol` OpenClaw API group (`/openclaw/*`) and `@opencode/server` handlers wired to `@opencode/codeforge-openclaw`.
   - Integrate all 15 navigation views into `packages/app` using CodeForge's existing SolidJS design system and components (Dashboard, Coding Workspace, Personal Assistant, Agent Manager, Gateway Manager, Channels, Memory Center, Skills Manager, Plugin Marketplace, Automation Center, Device Manager, Provider Manager, Permission Center, Logs & Diagnostics, Integration Settings).
7. **Phase 15–17 (Unified Mode, Reliability & Testing):**
   - End-to-end tests for independent operation, simultaneous operation, crash isolation, cross-engine delegation, permission enforcement, failure scenarios, and UI-to-backend routes.
   - Finalize `FINAL_INTEGRATION_REPORT.md`.
