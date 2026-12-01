# Phase 15.1 — Test Results

**Date:** 2026-11-29  
**Environment:** `Darwin arm64`, Node `v26.13.1`, Bun `1.4.4`, `ENV_KEYS: []`

---

## 1. Executed Regression & Audit Matrix

| Package | Command | Exit Code | Pass | Fail | Skip | Classification |
|---|---|---|---|---|---|---|
| `codeforge-openclaw` | `bun run --cwd packages/codeforge-openclaw typecheck` | `0` | — | — | — | Typecheck (`22` files) |
| `codeforge-openclaw` | `bun run --cwd packages/codeforge-openclaw test` | `0` | `54` | `0` | `0` | `389 expect()` across `16` files (`188.80s`): Unit + Mocked + Live Gateway E2E (`phase14-verification-gaps`, `phase15-session-lifecycle`, `phase15-1-acceptance-audit`) |
| `protocol` | `bun run --cwd packages/protocol typecheck` | `0` | — | — | — | Typecheck (`160` files) |
| `protocol` | `bun run --cwd packages/protocol test` | `0` | `14` | `0` | `0` | `27 expect()` across `5` files |
| `server` | `bun run --cwd packages/server typecheck` | `0` | — | — | — | Typecheck (`1,881` files) |
| `server` | `bun run --cwd packages/server test test/phase15-session-routes.test.ts test/phase14-agent-routes.test.ts test/phase13-provider-routes.test.ts test/openclaw-routes.test.ts test/openclaw-file-db.test.ts test/provider.test.ts test/session-instances.test.ts` | `0` | `7` | `0` | `0` | `132 expect()` across `7` files (`5.18s`) |
| `app` | `bun run --cwd packages/app typecheck` | `0` | — | — | — | Typecheck (`2,436` files) |
| `app` | `bun run --cwd packages/app test:unit src/openclaw/screen.test.ts` | `0` | `2751` | `0` | `0` | `10146 expect()` across `283` files (`24.93s`) |
| `desktop` | `bun run --cwd packages/desktop typecheck` | `0` | — | — | — | Typecheck (`3,554` files) |
| `upstream/openclaw` | `git -C upstream/openclaw status -s` | `0` | — | — | — | `0` modified files (`4259c738dd7588f9c868dc58179fe1c76135af51`) |

## 2. Boundary Separation

- **Unit & Mocked Integration:** `phase15-1-acceptance-audit.test.ts` (concurrent dedupe, timeout non-creation, re-adoption preservation, `agentMismatches` reconciliation, `alreadyMissing` delete).
- **Live Gateway Integration:** `phase15-1-acceptance-audit.test.ts` (real `upstream/openclaw` on port `19002`: idempotent `sessions.create`, `sessions.reset`, `chat.history`, `sessions.delete` with `deleteTranscript: false`, double-delete).
- **Blocked by External Dependencies:** Real external LLM completions (`ENV_KEYS: []`, `BLK-03`).

