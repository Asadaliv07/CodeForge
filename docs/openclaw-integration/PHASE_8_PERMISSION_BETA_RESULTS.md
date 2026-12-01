# Phase 8: Permission Control Center Beta Results

All six permission lifecycle scenarios (A–F) were executed in `packages/codeforge-openclaw/test/phase8-beta-validation.test.ts` and `packages/server/test/openclaw-routes.test.ts`.

| Scenario | Test Description | Status | Evidence |
| :--- | :--- | :--- | :--- |
| **Scenario A — Denied Operation** | Create pending request (`codeforge:terminal.exec`), resolve `deny` (`scope: "deny"`), verify `evaluate().allowed === false` and audit log entry. | **Passed** | `phase8-beta-validation.test.ts` |
| **Scenario B — One-Time Approval** | Approve pending request with `scope: "once"`; 1st `evaluate()` returns `allowed: true`, 2nd returns `allowed: false`; never persisted to SQLite across restarts. | **Passed** | `phase8-beta-validation.test.ts`, `phase7-security-and-e2e.test.ts` |
| **Scenario C — Session Permission** | Grant `scope: "session"` for `ses-beta-1`; `ses-beta-1` allowed, `ses-beta-2` denied (`allowed: false`). | **Passed** | `phase8-beta-validation.test.ts` |
| **Scenario D — Temporary Permission + Restart** | Grant `scope: "temporary"` (`expiresAt = now + 60ms`); allowed before expiry, denied after expiry (`90ms`), and rejected during `hydrate()` on simulated restart. | **Passed** | `phase8-beta-validation.test.ts`, `openclaw-routes.test.ts` |
| **Scenario E — Revocation** | Grant `scope: "permanent"`, verify allowed, call `revokeGrant()`, verify subsequent `evaluate()` denied. | **Passed** | `phase8-beta-validation.test.ts` |
| **Scenario F — Concurrent Requests** | Create `c1` and `c2` concurrently; resolving `c1` leaves `c2` pending and `agent-2` unauthorized. | **Passed** | `phase8-beta-validation.test.ts` |

