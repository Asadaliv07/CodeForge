# Phase 16 — Upstream Automation Capability Mapping

**Date:** 2026-11-29  
**Upstream Baseline:** `openclaw@2026.11.10` (`upstream/openclaw/packages/gateway-protocol/src/schema/cron.ts`)

| Upstream Capability | Upstream RPC | Phase 16 Status | Notes |
|---|---|---|---|
| Scheduler status & next wake | `cron.status` | **Integrated** | Exposed in `automation.list` & Automation Overview UI |
| List scheduled jobs | `cron.list` | **Integrated** | Returns `id`, `name`, `schedule`, `tz`, `agentId`, `enabled`, `nextRunAt`, `lastStatus`, `lastError` |
| Get single job details | `cron.get` | **Integrated** | `GET /api/openclaw/automation/:jobId` |
| Create `cron` (with `tz`), `every`, `at` jobs | `cron.add` | **Integrated** | Validates `sessionTarget`, `wakeMode`, IANA `tz`, schedule format |
| Update / pause / resume job | `cron.update` | **Integrated** | Partial patch (`POST /api/openclaw/automation/update` & `/toggle`) |
| Force-run job now | `cron.run` | **Integrated** | `POST /api/openclaw/automation/run` |
| Delete job | `cron.remove` | **Integrated** | Confirmation-gated in UI |
| Execution history & run details | `cron.runs` | **Integrated** | `scope: "all" \| "job"`, `view: "full"`, JSON inspector in UI |
| Acknowledge failure | `cron.acknowledgeFailure` | **Integrated (API)** | Wired in bridge, protocol, and server (`POST /api/openclaw/automation/ack-failure`) |
| Event-triggered (`kind: "event"`) & stream jobs | `cron.add` / `cron.bind` | **Missing / Deferred** | Beyond Phase 16 cron/interval/one-time scope |
| Per-job private scratchpad | `cron.scratch.get` / `set` | **Missing / Deferred** | Optional upstream feature |
| Webhook triggers | `hooks/` | **Missing / Deferred** | Separate from Gateway `cron.*` |

