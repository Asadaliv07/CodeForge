# Phase 16 — OpenClaw Automation & Scheduler Integration Report

**Date:** 2026-11-29  
**Upstream OpenClaw:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`, `0` local modifications)

---

## 1. Architecture & Upstream RPCs Integrated

```
CodeForge UI (packages/app/src/openclaw/screen.tsx + api.ts)
  → Protocol (packages/protocol/src/groups/openclaw.ts)
    → Server Handler (packages/server/src/handlers/openclaw.ts)
      → OpenClawAutomationBridge (packages/codeforge-openclaw/src/automation-bridge/automation-bridge.ts)
        → OpenClawGatewayManager (WS v4 RPC)
          → upstream/openclaw (cron.status, cron.list, cron.get, cron.add, cron.update, cron.remove, cron.run, cron.runs, cron.acknowledgeFailure)
```

### Key Enhancements
1. **Upstream Schema Alignment:** `createJob()` now supplies required `sessionTarget` (`"isolated"` | `"main"`) and `wakeMode` (`"next-heartbeat"` | `"now"`), alongside `cron` (with `tz`), `every` (`everyMs`), and `at` (one-time ISO-8601) schedules.
2. **Schedule & Timezone Validation:** `buildUpstreamSchedule()` and `validateTimeZone()` validate cron field counts (`5–6`), `everyMs >= 1000`, ISO-8601 `at` timestamps, and IANA timezones via `Intl.DateTimeFormat` without silently altering the user's timezone.
3. **Full Lifecycle & History:** Added `getStatus()`, `getJob()`, `updateJob()`, `getRunHistory()` (`scope: "all" | "job"`, `view: "full"`), and `acknowledgeFailure()`.
4. **Automation Center UI (`screen.tsx`):** Overview stats + next wake time, Create form (cron/every/at + timezone + agent selector), Edit panel, Pause/Resume/Run Now/Runs/Delete with confirmation, Execution History list, and JSON run-detail inspector.

## 2. Files Created & Modified

- **Modified:**
  - `packages/codeforge-openclaw/src/automation-bridge/automation-bridge.ts`
  - `packages/protocol/src/groups/openclaw.ts`
  - `packages/server/src/handlers/openclaw.ts`
  - `packages/app/src/openclaw/api.ts`
  - `packages/app/src/openclaw/screen.tsx`
  - `packages/app/src/openclaw/screen.test.ts`
- **Created:**
  - `packages/codeforge-openclaw/test/phase16-automation-center.test.ts`
  - `packages/server/test/phase16-automation-routes.test.ts`

