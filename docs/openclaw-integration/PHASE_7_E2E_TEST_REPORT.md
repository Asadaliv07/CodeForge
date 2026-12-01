# Phase 7: End-to-End Test & Performance Report

## 1. Exact Commands, Exit Codes & Counts

| Command | Exit Code | Counts & Assertions |
| :--- | :--- | :--- |
| `bun run --cwd packages/codeforge-openclaw typecheck` | `0` | `0` errors (`22` files) |
| `bun run --cwd packages/codeforge-openclaw test` | `0` | **25 pass, 0 fail, 132 expect()** across `7` files (`71.45s`) |
| `bun run --cwd packages/protocol typecheck` | `0` | `0` errors (`160` files) |
| `bun run --cwd packages/server typecheck` | `0` | `0` errors (`1,877` files across 2 projects) |
| `bun run --cwd packages/server test test/openclaw-routes.test.ts` | `0` | **1 pass, 0 fail, 36 expect()** (`1.80s`) |
| `bun run --cwd packages/app typecheck` | `0` | `0` errors (`2,436` files) |
| `bun run --cwd packages/app build` | `0` | Production Vite + PWA bundle built |
| `git -C upstream/openclaw status -s` | `0` | Clean (`0` modified files) |

## 2. End-to-End & Subsystem Test Matrices

- **Installation & Runtime Lifecycle:** Fresh detection, idempotent `install()`, `recover()`, `uninstall({ removeUserData: false })`, missing-upstream failure, `SIGKILL` crash auto-recovery + WS v4 `reconnectLoop()`, and clean `stop()` — **PASS**.
- **Permission Broker & Persistence:** Deny-by-default, `once` single-use consumption, `session` isolation (`ses-A` vs `ses-B`), `temporary` expiration, restart non-hydration of `once` grants (`P7-01`), revocation, lockdown rejection before session creation, and filtered audit — **PASS**.
- **Provider Validation (Controlled `fetchFn` Mocks):** `not_configured`, `auth_failed`, `rate_limited`, `model_unavailable`, `connected`, SSRF metadata block (`169.254.169.254`), `file://` scheme block, and `inferenceVerified: false` — **PASS** (live external API calls blocked without user keys).
- **Backup & Restore:** SHA-256 checksum, tamper detection, path-traversal rejection (`../../etc/passwd`), `previewBackup()`, `deleteBackup()`, AES-256-GCM encrypted secret backup + decrypt, and atomic restore rollback (`P7-02`) — **PASS**.
- **Update & Rollback:** `stable`/`preview` channel selection, clean working tree verification, rollback error when no prior commit — **PASS**.
- **Performance (`phase4-performance.test.ts`):** `startupMs=5864`, `concurrent10RpcMs=120`, `restartMs=8941`, `hostRssMb=20.5`.

