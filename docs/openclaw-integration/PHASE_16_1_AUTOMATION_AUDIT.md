# Phase 16.1 — Automation Reliability & Acceptance Audit

**Date:** 2026-11-29  
**Final Decision:** **`CONDITIONALLY APPROVED`**  
**Upstream OpenClaw:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`, `0` local modifications)

---

## 1. Audit Findings & Classifications

| Audit Area | Classification | Evidence |
|---|---|---|
| 1. Scheduler Persistence (`cron.add` → Gateway restart → fresh `CodeForgeOpenClawBridge`) | **PASS** | `phase16-1-automation-audit.test.ts` verified `Kolkata Job` (`Asia/Kolkata`) & `UTC Interval Job` (`every 3600000ms`) persist across full bridge + Gateway restart with zero duplicates |
| 2. Execution Concurrency (`inFlightRuns` in `OpenClawAutomationBridge.runJobNow`) | **PASS** | Concurrent `runJobNow("job-conc-1")` throws `"already has a run in progress"` and issues only `1` `cron.run` RPC (`phase16-1-automation-audit.test.ts`) |
| 3. Startup Warm-Up Reliability (`gateway-manager.ts`) | **PASS** | Caught transient `"prepared model runtime publication was superseded"` during Gateway boot and added it to `isWarming` retry; full `60`-test suite then passed `60/60` |
| 4. Timezone & Schedule Reliability (`UTC`, `Asia/Kolkata`, `America/New_York`, invalid tz/cron, past `at`) | **PASS** | Verified in `phase16-automation-center.test.ts` & `phase16-1-automation-audit.test.ts`; past `at` timestamps rejected (`"must be in the future"`) |
| 5. Permission Revocation & Background Timer Boundary | **PARTIAL** | Revoking `openclaw:cron.manage` in CodeForge immediately blocks `runJobNow`, `createJob`, `updateJob`, `removeJob`, and `acknowledgeFailure` and logs audit; however, an already-enabled job in `upstream/openclaw` continues on Gateway's internal timer until disabled/removed via `cron.update`/`cron.remove` |
| 6. Failure Recovery & Secret Redaction | **PASS** | Gateway disconnect errors redact API keys (`x-api-key: [REDACTED]`); missing run history returns `[]` |
| 7. Live Provider Execution of Scheduled `agentTurn` | **BLOCKED** | `ENV_KEYS: []` — no external provider API keys available (`BLK-03`) |

## 2. Decision Rationale

**`CONDITIONALLY APPROVED`** for Controlled Beta: scheduler persistence, concurrency guard, timezone preservation, input validation, and CodeForge-side permission revocation are all verified. Background Gateway timer execution under revoked CodeForge grants (`PARTIAL`) and live LLM execution (`BLOCKED` on `ENV_KEYS: []`) are documented honestly.

