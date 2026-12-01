# Phase 13 — Provider Credential Security Review

**Date:** 2026-11-29

## 1. Credential Lifecycle Audit

`UI (screen.tsx) → HTTP POST JSON (openclaw.ts) → Server (handlers/openclaw.ts) → Provider Bridge (provider-bridge.ts) → Gateway WS v4 RPC (models.authSetApiKey) → Upstream Auth Profile Store (stateDir)`

| Security Requirement | Verification | Status |
|---|---|---|
| API keys never returned to renderer | `OpenClawProviderBridge.getAuthStatus()` strips `apiKey` from upstream `models.authStatus` and projects only `hasApiKey: boolean` and safe profile metadata (`phase13-provider-auth-and-inference.test.ts`) | **PASS** |
| API keys cleared from renderer state | `screen.tsx` `handleSaveProviderKey()` clears `providerTestInput.apiKey` immediately on save and never renders saved keys | **PASS** |
| API keys never in logs or diagnostics | `redactSecrets()` & `buildDiagnostics()` scrub `sk-*`, `AIza*`, `Bearer`, `x-api-key`, `Authorization:`, etc. (`phase10`/`phase11`/`phase13` tests) | **PASS** |
| API keys never in process args or query strings | Sent exclusively via JSON POST body → WS v4 RPC frame | **PASS** |
| API keys not stored in ordinary UI preferences | Persisted in upstream OpenClaw's agent auth profile store in `stateDir` (`~/.openclaw`), not CodeForge preferences | **PASS** |
| API keys not exposed in errors or stack traces | `setApiKey()`, `logoutProvider()`, `sendChat()`, `abortChat()`, `getHistory()` wrap errors with `redactSecrets()`; `503` route test confirms submitted key never appears in response | **PASS** |
| Unrelated providers preserved on update | `models.authSetApiKey` & `models.authLogout` are scoped to `provider` (`credentialType: "api_key"`) | **PASS** |
| Unauthorized callers rejected | Server `/api/*` routes enforce `packages/server/src/middleware/authorization.ts`; `sendChat` enforces `CrossEnginePermissionBroker.assertAllowed("openclaw:agent.execute")` | **PASS** |
| Credential removal supported | `logoutProvider()` calls `models.authLogout` (`credentialType: "api_key"`) and UI exposes **Disconnect** button when `hasApiKey: true` | **PASS** |

## 2. Platform Storage Note

- Upstream `saveModelProviderApiKey` stores API-key profiles in the OpenClaw runtime `stateDir` (`auth-profiles.json`) rather than OS Keychain/DPAPI/libsecret directly; this matches upstream OpenClaw's Gateway architecture and keeps keys isolated from CodeForge's renderer/preferences.
