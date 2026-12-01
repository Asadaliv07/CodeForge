# Phase 10 — Server & Package Validation

**Date:** 2026-11-29  
**Host:** `Darwin arm64`, Bun `1.4.4`, Node `v26.13.1`

## 1. Server Typecheck Ambiguity Resolution

`packages/server/package.json` defines two typecheck scripts:
- `"typecheck": "bun check --no-script -b"` (tsgo / `@typescript/native`)
- `"typecheck:tsc": "tsc -b"` (standard TypeScript compiler)

Both were executed independently and both exited with code `0`:

| Command | Exit Code | Result |
|---|---|---|
| `bun run --cwd packages/server typecheck` | `0` | `No type errors in 1,878 files across 2 projects [2.69s]` |
| `bun run --cwd packages/server typecheck:tsc` | `0` | `tsc -b` completed with 0 errors |

## 2. Package Typecheck, Test & Build Results

| Package | Command | Exit Code | Observed Result |
|---|---|---|---|
| `packages/protocol` | `bun run --cwd packages/protocol typecheck` | `0` | `No type errors in 160 files [739.51ms]` |
| `packages/server` (OpenClaw) | `bun run --cwd packages/server test test/openclaw-routes.test.ts test/openclaw-file-db.test.ts` | `0` | `2 pass, 0 fail, 49 expect() calls` across 2 files (`2.11s`) |
| `packages/server` (full suite) | `bun run --cwd packages/server test` | `1` | `134 pass, 1 skip, 2 fail, 6373 expect() calls` across 53 files (`140.88s`) |
| `packages/app` | `bun run --cwd packages/app typecheck` | `0` | `No type errors in 2,436 files across 1 project [1397.04ms]` |
| `packages/app` | `bun run --cwd packages/app test:unit src/openclaw/screen.test.ts` | `0` | `2751 pass, 0 fail, 10140 expect() calls` across 283 files (`20.15s`) |
| `packages/app` | `bun run --cwd packages/app build` | `0` | Vite production client + PWA SW build succeeded (`11.81s`, 2805 precache entries) |
| `packages/desktop` | `bun run --cwd packages/desktop typecheck` | `0` | `No type errors in 3,554 files across 2 projects [2.85s]` |
| `packages/desktop` | `bun run --cwd packages/desktop test` | `0` | `533 pass, 4 skip, 0 fail, 1754 expect() calls` across 70 files (`4.66s`) |
| `packages/desktop` | `bunx electron-vite build` (in `packages/desktop`) | `0` | Production Electron Vite build succeeded (`21.60s`) |

## 3. Full Server Suite Failures (Non-OpenClaw)

Running the full `packages/server` suite (`bun run --cwd packages/server test`) surfaced 2 pre-existing failures outside OpenClaw:
1. `test/process.test.ts`: `pairing links sign in browsers with a cookie and API clients with a token` — `POST /api/pair` returned `404` instead of `200`.
2. `test/request-site.test.ts`: `rejects API navigations and calls from other sites while other clients pass` — `GET /auth/connect/expired` returned `404` instead of `401`.

All OpenClaw server routes, persistence, and file-backed SQLite migration tests passed (`2 pass, 0 fail, 49 expect()`).

