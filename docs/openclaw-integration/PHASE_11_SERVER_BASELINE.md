# Phase 11 — Server Test Baseline & Failure Investigation

**Date:** 2026-11-29  
**Base Commit:** `fde513d92c` (`chore(release): complete CodeForge Phase 12 product rebranding report`)

## 1. Investigation Summary

Full `packages/server` test run (`bun run --cwd packages/server test`) produced:
- `134 pass, 1 skip, 2 fail, 6373 expect() calls` across `53` files (`140.88s`, exit code `1`).

Both failures were investigated independently against git history, protocol definitions, route registration, and the clean base revision (`fde513d92c`).

### Failure 1: `packages/server/test/process.test.ts` (lines 182–188)
- **Symptom:** `POST /api/pair` returns `404` instead of `200`.
- **Root Cause:** Commit `ad3264f8e7` (`feat(arch): eliminate pairing and remote tunnel infrastructure`, 2026-11-21) intentionally removed `server.pair` (`POST /api/pair`) and `server.connect` (`GET /auth/connect/:code`) from `packages/protocol/src/groups/server.ts`, deleted `packages/server/src/pairing.ts`, and removed pairing handlers from `packages/server/src/handlers/server.ts` and `packages/server/src/routes.ts`.
- **Verification:**
  - `git diff fde513d92c -- packages/server/test/process.test.ts packages/protocol/src/groups/server.ts packages/server/src/handlers/server.ts` is empty (`0` local changes).
  - `packages/server/test/pairing-elimination.test.ts` (added in `ad3264f8e7`) explicitly asserts `endpointKeys.includes("server.pair") === false` and `endpointKeys.includes("server.connect") === false`.
- **Classification:** **Pre-existing outdated test expectation** (NOT an OpenClaw regression). Left untouched per Phase 11 scope rules.

### Failure 2: `packages/server/test/request-site.test.ts` (line 61)
- **Symptom:** `GET /auth/connect/expired` returns `404` instead of `401`.
- **Root Cause:** Same intentional removal in commit `ad3264f8e7` (`server.connect` on `PAIRING_CONNECT_PATH = "/auth/connect/:code"` was removed from `ServerGroup` and `packages/server/src/handlers/server.ts`).
- **Verification:** `git diff fde513d92c -- packages/server/test/request-site.test.ts` is empty (`0` local changes).
- **Classification:** **Pre-existing outdated test expectation** (NOT an OpenClaw regression). Left untouched per Phase 11 scope rules.

## 2. Server OpenClaw & Typecheck Baseline

| Check | Exit Code | Result |
|---|---|---|
| `bun run --cwd packages/server typecheck` | `0` | `No type errors in 1,878 files across 2 projects` |
| `bun run --cwd packages/server typecheck:tsc` | `0` | `tsc -b` passed with `0` errors |
| `bun run --cwd packages/server test test/openclaw-routes.test.ts test/openclaw-file-db.test.ts` | `0` | `2 pass, 0 fail, 49 expect() calls` across `2` files |

