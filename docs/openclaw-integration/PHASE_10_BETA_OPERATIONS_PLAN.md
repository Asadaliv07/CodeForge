# Phase 10 — Controlled Beta Operations Plan & Blocker Register

**Date:** 2026-11-29  
**Release Stage:** `CONTROLLED BETA`  
**Upstream OpenClaw:** `4259c738dd7588f9c868dc58179fe1c76135af51` (`v2026.11.10`, `0` local modifications)

## 1. Blocker Register

| Blocker ID | Description | Severity | Current Status | Evidence Required | Owner / Area | Exact Closure Criteria |
|---|---|---|---|---|---|---|
| `BLK-01` | Hardcoded local upstream root path fallback | High | **CLOSED** (Phase 9) | `resolveDefaultUpstreamRoot()` portable resolution | `codeforge-openclaw` | Verified across `openclaw-routes.test.ts` & `phase10-diagnostics-and-security.test.ts` |
| `BLK-02` | Cross-platform home/pnpm path resolution (`win32` `pnpm.cmd`, `os.homedir()`) | High | **CLOSED** (Phase 9) | Code inspection & detector tests | `codeforge-openclaw` | `os.homedir()` and `win32` `pnpm.cmd` verified |
| `BLK-03` | Live external provider inference & channel delivery not executed (`ENV_KEYS: []`) | **Blocker** | **OPEN / BLOCKED** | Real non-mocked completion & channel roundtrip logs with `inferenceVerified: true` | Beta Ops / Secrets | Real API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`) configured in CI or beta host and live smoke tests pass |
| `BLK-04` | Clean-machine VM & installer verification on Windows, Linux, and macOS Intel (`x64`) | **Blocker** | **OPEN / BLOCKED** | Clean-VM install, Gateway boot, and uninstall/upgrade logs on each OS/arch | Release Engineering | Signed/packaged installers verified on clean `win32`, `linux`, and `darwin-x64` VMs |
| `BLK-05` | File-backed SQLite migration & restart persistence | High | **CLOSED** (Phase 9) | `test/openclaw-file-db.test.ts` | `packages/server` & `core` | Passed (`2 pass, 0 fail, 49 expect()` combined with routes) |

## 2. Practical Beta Validation Checklist

1. **Pre-Flight Check:** Confirm Node.js >= 20 (`v26.13.1` verified on host), `pnpm` (`12.15.0` verified), and clean `upstream/openclaw`.
2. **Runtime & Gateway:** Launch **OpenClaw Control Center** (`/openclaw`), run **Setup Wizard**, verify Gateway transitions to `running` and WebSocket v4 RPC connects.
3. **Permission Enforcement:** Set policy (`strict` / `balanced`), test `once`, `session`, `temporary`, and `permanent` grants, and confirm `deny` blocks execution.
4. **Provider Connection (Beta Testers with Keys):** Enter provider key, run **Test Connection**, and confirm `capabilitiesVerified.inferenceVerified` and a real prompt roundtrip.
5. **Backup & Restore:** Create backup, verify SHA-256 manifest, and test preview/restore.
6. **Safe Diagnostics Export:** Export diagnostics and verify no tokens, cookies, or API keys appear unredacted (`[REDACTED]`).

## 3. Short Beta Tester Guide

- **Getting Started:** Open `/openclaw` in CodeForge and follow the 7-step Setup Wizard.
- **Known Beta Limitations:** Live provider inference and Windows/Linux/macOS-Intel clean-machine installers are still in Controlled Beta validation (`BLK-03`, `BLK-04`).
- **Reporting Bugs:** Use `PHASE_10_BETA_ISSUE_TEMPLATE.md` and attach the Safe Diagnostics JSON from **Diagnostics → Export Safe Diagnostics**.

