# Phase 16.1 — Automation Reliability Test Matrix

**Date:** 2026-11-29  
**Environment:** `Darwin arm64`, Node `v26.13.1`, Bun `1.4.4`, `ENV_KEYS: []`

---

## 1. Executed Test & Typecheck Matrix

| Package | Command | Exit Code | Pass | Fail | Skip | Classification |
|---|---|---|---|---|---|---|
| `codeforge-openclaw` | `bun run --cwd packages/codeforge-openclaw typecheck` | `0` | — | — | — | Typecheck (`22` files) |
| `codeforge-openclaw` | `bun run --cwd packages/codeforge-openclaw test` | `0` | `60` | `0` | `0` | `429 expect()` across `18` files (`174.35s`), incl. `phase16-1-automation-audit.test.ts` (`3 pass, 0 fail, 15 expect()`) |
| `protocol` | `bun run --cwd packages/protocol typecheck` | `0` | — | — | — | Typecheck (`160` files) |
| `protocol` | `bun run --cwd packages/protocol test` | `0` | `14` | `0` | `0` | `27 expect()` across `5` files |
| `server` | `bun run --cwd packages/server typecheck` | `0` | — | — | — | Typecheck (`1,882` files) |
| `server` | `bun run --cwd packages/server test test/phase16-automation-routes.test.ts test/phase15-session-routes.test.ts test/phase14-agent-routes.test.ts test/phase13-provider-routes.test.ts test/openclaw-routes.test.ts test/openclaw-file-db.test.ts` | `0` | `6` | `0` | `0` | `76 expect()` across `6` files |
| `app` | `bun run --cwd packages/app typecheck` | `0` | — | — | — | Typecheck (`2,436` files) |
| `app` | `bun run --cwd packages/app test:unit src/openclaw/screen.test.ts` | `0` | `2751` | `0` | `0` | `10148 expect()` across `283` files |
| `desktop` | `bun run --cwd packages/desktop typecheck` | `0` | — | — | — | Typecheck (`3,554` files) |
| `upstream/openclaw` | `git -C upstream/openclaw status -s` | `0` | — | — | — | `0` modified files (`4259c738dd7588f9c868dc58179fe1c76135af51`) |

## 2. Mocked vs. Live Boundary Separation

- **Mocked Unit & Integration (`phase16-1-automation-audit.test.ts`):** `inFlightRuns` concurrency guard, past `at` rejection, `revokeGrant()` blocking + audit logging, `x-api-key` redaction on disconnect, empty history `[]`.
- **Live Gateway Integration (`phase16-1-automation-audit.test.ts`):** Full `CodeForgeOpenClawBridge` stop + fresh instance restart on port `19004` with `Asia/Kolkata` cron + `every` interval persistence and zero duplicates.
- **Credential-Blocked (`BLK-03`):** Live provider execution of scheduled `agentTurn` prompts (`ENV_KEYS: []`).

