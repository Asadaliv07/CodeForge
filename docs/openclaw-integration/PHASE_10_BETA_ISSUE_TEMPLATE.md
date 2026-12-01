# Phase 10 — Controlled Beta Issue Report Template

Use this template when filing an issue during the CodeForge × OpenClaw Controlled Beta.

---

## Environment
- **CodeForge Version:** `2.3.0` (or from diagnostics `codeforgeVersion`)
- **OS & Architecture:** e.g. `macOS 15.x (arm64)` / `Windows 11 (x64)` / `Ubuntu 24.04 (x64)`
- **Node.js Version:** `node -v`
- **pnpm Version:** `pnpm -v`
- **OpenClaw Upstream Commit:** `4259c738dd7588f9c868dc58179fe1c76135af51`

## Issue Summary
- **Category:** `[ ] Installation / Setup` `[ ] Gateway Startup` `[ ] Provider Auth / Inference` `[ ] Permission Broker` `[ ] Backup / Restore` `[ ] Desktop UI` `[ ] Other`
- **Severity:** `[ ] Blocker (crash / data loss)` `[ ] High (workflow broken)` `[ ] Medium (workaround exists)` `[ ] Low (cosmetic)`

## Steps to Reproduce
1. 
2. 
3. 

## Expected vs. Actual Behavior
- **Expected:**
- **Actual:**

## Safe Diagnostics Attachment
1. Open **OpenClaw Control Center → Diagnostics**.
2. Click **Export Safe Diagnostics** (uses `redactSecrets()` to scrub `OPENCLAW_GATEWAY_TOKEN`, `Bearer`, `Authorization`, `x-api-key`, `x-goog-api-key`, `Cookie`/`Set-Cookie`, `password=`, `sk-*`, `AIza*`, `xoxb-*`, and Telegram bot tokens).
3. Inspect the preview before attaching to confirm no custom secrets remain.

