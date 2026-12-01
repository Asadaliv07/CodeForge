# Phase 13.1 — Provider Credential Storage Security Report

**Date:** 2026-11-29  
**Upstream OpenClaw:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`, `0` local modifications)

---

## 1. Existing Credential-Storage Architecture

- Provider API keys saved via `models.authSetApiKey` are handled by upstream `saveModelProviderApiKey()` (`upstream/openclaw/src/commands/models/auth-api-key.ts`) and persisted inside the agent's `auth-profiles.json` under `stateDir/agents/<agentId>/agent/auth-profiles.json`.
- Upstream OpenClaw also supports `SecretRef` (`keyRef`/`tokenRef` for `env`/`file`/`exec` references), while inline `api_key` profiles saved via `models.authSetApiKey` store literal key entries.
- `OpenClawBackupManager` (`packages/codeforge-openclaw/src/backup/backup-manager.ts`) backs up `PermissionPolicy`, `PermissionGrant[]`, and `OpenClawSessionLink[]` — it **never** reads or exports `auth-profiles.json`.
- `OpenClawRuntimeDetector.buildDiagnostics()` (`packages/codeforge-openclaw/src/runtime/detector.ts`) and `OpenClawProviderBridge.getAuthStatus()` (`packages/codeforge-openclaw/src/provider-bridge/provider-bridge.ts`) strip raw `apiKey` fields and scrub logs with `redactSecrets()`.

## 2. Encryption at Rest & OS Secure Storage Evaluation

- **At-Rest State:** Inline API keys persisted by upstream `models.authSetApiKey` in `auth-profiles.json` are stored in **plaintext JSON** (NOT encrypted at rest).
- **Desktop OS Keychain Evaluation:** Inspected `packages/desktop/src/` and `packages/core/src/` — CodeForge does **not** currently integrate Electron `safeStorage`, `keytar`, macOS Keychain, Windows DPAPI/Credential Manager, or Linux Secret Service (`NO_OS_KEYCHAIN_FOUND`).
- **Decision:** Because `upstream/openclaw` cannot be modified and expects `auth-profiles.json` or `SecretRef` entries in `stateDir`, we did not invent a custom incompatible encryption format. Instead, we hardened filesystem permissions, atomic backup writes, and boundary redaction while documenting OS keychain integration as a future upstream-compatible `SecretRef` enhancement.

## 3. Platform-Specific Security Behavior

| Platform | Behavior Implemented | Notes / Limitations |
|---|---|---|
| **macOS (`darwin`)** | `hardenCredentialStoragePermissions()` enforces `0o700` on `stateDir` and `agents/*/agent` dirs, and `0o600` on `auth-profiles.json` & `openclaw.json`. Backup dir is `0o700` and backup files are written atomically (`0o600`). | Verified on `Darwin arm64`. |
| **Linux** | Same POSIX `0o700` / `0o600` enforcement via `chmodSync` and atomic `renameSync`. | Not executed on a Linux VM (`BLK-04`). |
| **Windows (`win32`)** | POSIX `chmodSync` is a no-op (`process.platform === "win32"` guard); relies on Windows per-user `%USERPROFILE%` / NTFS ACLs. | No Windows DPAPI/ACL hardening executed in this environment (`BLK-04`). |

## 4. Changes Implemented

1. **`packages/codeforge-openclaw/src/lifecycle/process-supervisor.ts`:**
   - Added `hardenCredentialStoragePermissions(stateDir)` to restrict `stateDir` and agent directories to `0o700` and `auth-profiles.json`/`openclaw.json` to `0o600` on POSIX, handling missing/restricted paths safely without throwing or leaking secrets.
   - Invoked `hardenCredentialStoragePermissions(this.config.stateDir)` in `OpenClawProcessSupervisor.start()`.
2. **`packages/codeforge-openclaw/src/backup/backup-manager.ts`:**
   - Hardened `backupDir` creation to `mode: 0o700` and switched `createBackup()` to atomic `.tmp` write (`mode: 0o600`) + `renameSync` + `chmodSync(0o600)`, cleaning up `.tmp` on failure.
3. **`packages/codeforge-openclaw/test/phase13-1-credential-security.test.ts`:**
   - Added unit + live Gateway tests using synthetic credentials only.

## 5. Tests & Exact Results

| Command | Exit Code | Pass | Fail | Skip | Notes |
|---|---|---|---|---|---|
| `bun run --cwd packages/codeforge-openclaw test test/phase13-1-credential-security.test.ts` | `0` | `3` | `0` | `0` | `32 expect()` calls (`25.26s`): POSIX `0700`/`0600` permissions, atomic `0600` backups, live Gateway save/update/multi-provider isolation/restart persistence/diagnostics redaction/logout |
| `bun run --cwd packages/codeforge-openclaw typecheck && bun run --cwd packages/codeforge-openclaw test` | `0` | `43` | `0` | `0` | `0` type errors (`22` files); `298 expect()` calls across `12` files (`97.25s`) |
| `bun run --cwd packages/server test test/phase13-provider-routes.test.ts test/openclaw-routes.test.ts test/openclaw-file-db.test.ts test/provider.test.ts test/local-model.test.ts test/external-local-provider.test.ts` | `0` | `6` | `0` | `0` | `128 expect()` calls across `6` files (`4.08s`) |
| `git -C upstream/openclaw status -s` | `0` | — | — | — | `0` modified files (`4259c738dd7588f9c868dc58179fe1c76135af51`) |

## 6. Remaining Security Limitations

1. Inline API keys in `auth-profiles.json` remain plaintext JSON at rest (protected by owner-only `0o600` POSIX permissions on macOS/Linux, not encrypted by an OS Keychain/DPAPI store).
2. Windows NTFS ACLs and Linux clean-VM permission enforcement have not been executed on separate VMs (`BLK-04`).
3. Real external provider inference remains blocked on missing credentials (`BLK-03`).

## 7. Upstream Integrity Confirmation

`git -C upstream/openclaw status -s` is clean (`0` modified files at `4259c738dd7588f9c868dc58179fe1c76135af51`).

