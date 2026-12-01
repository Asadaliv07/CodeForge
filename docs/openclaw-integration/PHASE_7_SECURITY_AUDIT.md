# Phase 7: Independent Security Audit

## 1. Request & Authorization Architecture

```text
User / /openclaw UI (packages/app)
  │ HTTP + ServerAuth (Authorization middleware)
  ▼
@opencode/server (packages/server/src/handlers/openclaw.ts)
  ├── PermissionPolicy.Service (strict / balanced / autonomous / lockdown / paused)
  ├── CrossEnginePermissionBroker (deny-by-default, once/session/temporary/permanent/deny, audit)
  ├── SQLite (openclaw_permission_grants [scope, session_id, expires_at], openclaw_audit_log)
  └── @opencode/codeforge-openclaw
        ├── OpenClawInstallationManager (execFile, no shell interpolation, lock)
        ├── OpenClawProcessSupervisor (loopback 127.0.0.1, OPENCLAW_GATEWAY_TOKEN env, redactSecrets)
        ├── OpenClawGatewayClient (WS v4 RPC, operator scopes)
        ├── UnifiedModeOrchestrator (per-session lock, lazy executor after auth)
        ├── ProviderValidator (SSRF guard, capabilitiesVerified)
        └── OpenClawBackupManager (path-traversal guard, SHA-256, optional AES-256-GCM)
```

## 2. Security Findings & Remediation

| ID | Severity | File & Function | Root Cause & Impact | Fix & Regression Test |
| :--- | :--- | :--- | :--- | :--- |
| **P7-01** | **HIGH** | `packages/core/src/database/migration/20261128164500_openclaw_integration.ts`, `packages/server/src/handlers/openclaw.ts` | `openclaw_permission_grants` did not store `scope` or `session_id`; `"once"` and `"session"` grants could escalate to permanent global grants after a CodeForge restart. | **FIXED:** Added migration `20261129175000_openclaw_grant_scope.ts` (`scope`, `session_id`); `"once"` grants are never persisted or hydrated; `"session"` grants remain bound to `sessionId`. Verified by `phase7-security-and-e2e.test.ts`. |
| **P7-02** | **HIGH** | `packages/server/src/handlers/openclaw.ts` (`openclaw.backup.restore`) | Backup restore merged grants instead of replacing them, did not sync restored grants to SQLite, and lacked a pre-restore rollback snapshot. | **FIXED:** Added `replaceGrants()`, pre-restore recovery snapshot (`prevPolicy`, `prevGrants`, `prevLinks`), SQLite sync, and automatic rollback on failure. |
| **P7-03** | **MEDIUM** | `packages/codeforge-openclaw/src/provider-bridge/provider-validator.ts` (`testProviderConnection`) | Allowed non-HTTP(S) or link-local metadata URLs (`169.254.169.254`) on `openai-compatible`, and did not explicitly mark `inferenceVerified: false` on `/models`-only checks. | **FIXED:** Added `validateSafeProviderUrl()` SSRF guard and `capabilitiesVerified` (`credentialValid`, `providerReachable`, `modelListed`, `inferenceVerified: false`). Verified by `phase7-security-and-e2e.test.ts` and `openclaw-routes.test.ts`. |

## 3. Permission Enforcement Coverage Matrix

| Privileged Operation | Enforcement Boundary | Scopes Supported | Persisted / Audited |
| :--- | :--- | :--- | :--- |
| `codeforge:delegate_coding` | `UnifiedModeOrchestrator` (`broker.evaluate` BEFORE `Session.Service.create`) | `once`, `session`, `temporary`, `permanent`, `deny` | Yes (`openclaw_audit_log`, `openclaw_delegations`) |
| `codeforge:terminal.exec` / `file.write` | `CrossEnginePermissionBroker` + CodeForge `ShellGuard` / `FilesystemGuard` | `once`, `session`, `temporary`, `permanent`, `deny` | Yes |
| `openclaw:agent.execute` | `OpenClawAgentBridge` (`broker.assertAllowed`) | All scopes | Yes |
| `openclaw:channel.manage` / `channel.send` | `OpenClawChannelBridge` (`broker.assertAllowed`) | All scopes | Yes |
| `openclaw:memory.read` | `OpenClawMemoryBridge` (`broker.assertAllowed`) | All scopes | Yes |
| `openclaw:skill.manage` / `plugin.manage` | `OpenClawSkillBridge` / `OpenClawPluginBridge` (`broker.assertAllowed`) | All scopes | Yes |
| `openclaw:cron.manage` | `OpenClawAutomationBridge` (`broker.assertAllowed`) | All scopes | Yes |
| `openclaw:browser.use` / `device.invoke` | `OpenClawToolBridge` / `OpenClawDeviceBridge` (`broker.assertAllowed`) | All scopes | Yes |

*In-flight revocation semantics:* Revoking a grant immediately prevents all subsequent matching operations and records an audit entry; already-running child operations are not mid-stream aborted unless explicitly cancelled via `cancelDelegation()` / `abortChat()`.

