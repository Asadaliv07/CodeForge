# Phase 8: Real-World Beta Validation Report

## 1. Environment & Scope

- **OS & Architecture:** `Darwin arm64` (macOS Apple Silicon)
- **Runtimes:** Node.js `v26.13.1`, Bun `1.4.4`, pnpm `12.15.0`
- **Upstream Commit:** `4259c738dd7588f9c868dc58179fe1c76135af51` (`OpenClaw 2026.11.10`, `0` local modifications)
- **Live External Credentials:** Not present in test environment.

## 2. Validation Results by Category

| Category | Status | Notes |
| :--- | :--- | :--- |
| **Isolated Temp-Dir Runtime & Gateway** | **Passed** | Port conflict detection (`portAvailable: false`), corrupted metadata (`recovery_required` -> `recover()`), duplicate `start()` prevention (single PID), `SIGKILL` crash auto-recovery, WS v4 reconnect. |
| **SQLite Schema & Fresh-DB Bootstrap** | **Passed** (Defect Fixed) | Caught and fixed fresh `:memory:` / `schema.gen.ts` bootstrap missing `openclaw_*` tables/columns in `OpenClawHandler` startup. |
| **Backup & Restore Cycle (HTTP + Manager)** | **Passed** | `create` -> `preview` -> `restore` -> `delete` over HTTP (`openclaw-routes.test.ts`), SHA-256 tamper detection, path-traversal block, AES-256-GCM secret encryption. |
| **Sustained Performance** | **Passed** | `startupMs=5837`, `concurrent10RpcMs=75`, `burst20RpcMs=180`, `restartMs=8682`, `hostRssMb=20.3–21.4`. |
| **Provider Validation** | **Mock-only** | Tested with controlled `fetchFn` mocks (`not_configured`, `auth_failed`, `rate_limited`, `model_unavailable`, `connected`, SSRF block). Live inference **Blocked** without external API keys. |
| **Live Agent LLM Turn & Channels** | **Blocked** | Requires user-supplied provider API keys and Telegram/Discord bot tokens. |
| **Separate Clean-Machine VM / Win / Linux** | **Not tested** | Only `Darwin arm64` isolated temp environments were executed. |

## 3. Exact Test Commands & Exit Codes

| Command | Exit Code | Counts |
| :--- | :--- | :--- |
| `bun run --cwd packages/codeforge-openclaw typecheck` | `0` | `0` errors (`22` files) |
| `bun run --cwd packages/codeforge-openclaw test` | `0` | **27 pass, 0 fail, 151 expect()** across `8` files (`78.04s`) |
| `bun run --cwd packages/server test test/openclaw-routes.test.ts` | `0` | **1 pass, 0 fail, 41 expect()** (`1.74s`) |
| `bun run --cwd packages/app build` | `0` | Built cleanly |
| `git -C upstream/openclaw status -s` | `0` | Clean (`0` modified files) |

