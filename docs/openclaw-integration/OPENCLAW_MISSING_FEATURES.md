# OpenClaw Missing & Partial Features Priority Register

**Date:** 2026-11-29  
**Baseline:** `openclaw@2026.11.10` (`4259c738dd7588f9c868dc58179fe1c76135af51`)

---

## 1. Priority Definitions

- **P0 — Critical integration or security gap**
- **P1 — Essential capability for the intended dual-engine product**
- **P2 — Valuable capability**
- **P3 — Optional or niche capability**

---

## 2. Top 5 Most Important Missing Capabilities

1. **Live Provider Auth & Inference Verification (`P0`, `BLK-03`)**
   - *Why it matters:* Without upstream `models.authSetApiKey`/`models.authStatus` wiring and live provider verification, OpenClaw agents cannot run real LLM completions end-to-end.
   - *Upstream:* `src/gateway/server-methods/models-auth-status.ts`
   - *CodeForge needs:* Expose auth status/set-key routes in `openclaw.ts`, wire UI in Provider Manager, and run live smoke tests.
   - *Dependencies:* Valid provider API keys. *Complexity:* Medium.

2. **Full Agent & Chat Lifecycle in Protocol + UI (`P1`)**
   - *Why it matters:* `agent-bridge.ts` already implements `updateAgent`, `deleteAgent`, `abortChat`, and `getHistory`, and `createAgent` exists in the API, but users cannot create/edit/delete agents, abort runaway runs, or view chat history in `screen.tsx`.
   - *Upstream:* `agents.ts`, `chat-history-handler.ts`, `chat-abort-handler.ts`
   - *CodeForge needs:* Add `agents.update`, `agents.delete`, `agents.chat.abort`, `agents.chat.history` endpoints in `protocol/src/groups/openclaw.ts` & `server/src/handlers/openclaw.ts`, plus UI controls in `screen.tsx`.
   - *Dependencies:* Running Gateway. *Complexity:* Low–Medium.

3. **Upstream Session Lifecycle Synchronization (`P1`)**
   - *Why it matters:* `session-bridge.ts` only stores local SQLite links and does not sync `sessions.create`, `sessions.patch`, `sessions.reset`, or `sessions.delete` with upstream OpenClaw.
   - *Upstream:* `sessions-create.ts`, `sessions-mutations.ts`, `sessions-delete.ts`
   - *CodeForge needs:* Wire `session-bridge.ts` to Gateway `sessions.*` RPCs with permission checks.
   - *Dependencies:* Gateway RPC. *Complexity:* Medium.

4. **Channel Pairing, Onboarding & Message Composer (`P1`)**
   - *Why it matters:* Users cannot pair Telegram/Discord/WhatsApp/Slack accounts or send channel messages from the UI despite `sendChannelMessage` existing in `api.ts`.
   - *Upstream:* `channel-pairing.ts`, `channels.ts`
   - *CodeForge needs:* Add `channels.pairing.list/approve/dismiss` routes and wire `sendChannelMessage` + pairing UI in `screen.tsx`.
   - *Dependencies:* Gateway + channel tokens. *Complexity:* Medium.

5. **Device Pairing Approval & Tool Invocation Endpoints (`P1`)**
   - *Why it matters:* `device-bridge.ts` (`listPairingRequests`, `approvePairing`) and `tool-bridge.ts` (`invokeTool`) are already implemented in `codeforge-openclaw`, but have no HTTP routes or UI.
   - *Upstream:* `devices.ts`, `tools-invoke.ts`
   - *CodeForge needs:* Expose HTTP endpoints in `openclaw.ts`, enforce `CrossEnginePermissionBroker`, and add UI actions in `screen.tsx`.
   - *Dependencies:* Permission Broker. *Complexity:* Low.

---

## 3. Complete Gap Register (P0–P3)

| Priority | Capability | Upstream Source | CodeForge Gap | Complexity | Testing Required |
|---|---|---|---|---|---|
| **P0** | Provider Auth Sync (`models.auth*`) & Live Inference | `models-auth-status.ts` | Custom validator only; no `models.authSetApiKey`/`authStatus` | Medium | Live key smoke tests |
| **P0** | Clean-VM Multi-Platform Installers (`win32`, `linux`, `darwin-x64`) | `electron-builder` / `installer.ts` | Host-only `darwin-arm64` verified (`BLK-04`) | High | Clean VM install/boot/uninstall |
| **P1** | Agent Create/Update/Delete/Abort/History UI & Routes | `agents.ts`, `chat-*.ts` | Bridge methods exist; missing routes/UI | Low–Med | Route + UI unit + Gateway E2E |
| **P1** | Upstream Session Lifecycle (`sessions.create`/`patch`/`reset`/`delete`) | `sessions-*.ts` | `session-bridge.ts` is local-only | Medium | Session sync & isolation tests |
| **P1** | Channel Pairing & Outbound Composer UI | `channel-pairing.ts` | `sendChannelMessage` unused in UI; no pairing routes | Medium | Mocked + live channel tests |
| **P1** | Device Pairing Approve/Reject & `tools.invoke` Routes/UI | `devices.ts`, `tools-invoke.ts` | Bridge methods unexposed in `openclaw.ts` | Low | Permission-gated route tests |
| **P1** | Automation Create Form & Skills/Plugins Install/Uninstall UI | `cron.ts`, `skills-install.ts`, `plugins` | `createAutomation` & `installSkill`/`installPlugin` unexposed in UI | Low | UI + route tests |
| **P2** | Live Gateway Event Stream (SSE/WS push to UI) | `gateway/server-methods/*` | UI polls status/logs instead of subscribing to events | Medium | SSE/WS reconnect tests |
| **P2** | Memory File Viewer & Dreaming/Repair Actions | `doctor.ts`, `memory-host-sdk` | `getMemoryFile` unexposed; no repair UI | Low | Bridge + route tests |
| **P2** | Backup Preview/Delete & Upstream Rollback/Uninstall UI | `backup-manager.ts`, `update-manager.ts` | APIs exist in `api.ts`, no buttons in `screen.tsx` | Low | UI interaction tests |
| **P2** | Usage & Cost Analytics (`usage.status`, `usage.cost`) | `usage.ts` | Not integrated | Medium | Route + UI chart tests |
| **P3** | Canvas / A2UI Document Preview | `canvas.ts`, `extensions/canvas` | Not integrated | High | Rendering + sandbox tests |
| **P3** | Voicewake, Talk-Voice & Multimodal Generation | `voicewake.ts`, `tts.ts`, `*-generation` | Not integrated | High | Hardware/API tests |
| **P3** | Git Worktree & Sandbox Environment Sessions (`worktrees.*`, `environments.*`) | `worktrees.ts`, `environments.session.ts` | CodeForge already has native workspace/worktree handling | High | Isolation tests |

