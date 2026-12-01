# OpenClaw Parity Implementation Roadmap

**Date:** 2026-11-29  
**Goal:** Close P0/P1 parity gaps cleanly without modifying `upstream/openclaw` or breaking existing CodeForge features.

---

## Phase A — Release Gate Closure (P0)
1. **Live Provider Auth & Inference (`BLK-03`):**
   - Wire `models.authStatus`, `models.authSetApiKey`, `models.authLogout` in `provider-bridge.ts`, `openclaw.ts`, and `screen.tsx`.
   - Execute live completion smoke tests with Anthropic, OpenAI, and Gemini keys (`inferenceVerified: true`).
2. **Multi-Platform Clean-Machine Installers (`BLK-04`):**
   - Build & sign installers on Windows (`nsis`), Linux (`AppImage`, `deb`, `rpm`), and macOS (`arm64` + `x64` `.dmg`/`.zip`) and verify clean-VM install → Gateway boot → uninstall.

## Phase B — Surface Existing Backend Bridges in Protocol & UI (P1, High ROI)
1. **Agent & Chat Controls:** Expose `updateAgent`, `deleteAgent`, `abortChat`, `getHistory` in `openclaw.ts` + `OpenClawHandler`; add create/edit/delete/abort/history UI in `screen.tsx`.
2. **Device Pairing & Tool Invocation:** Expose `listPairingRequests`, `approvePairing`, and `invokeTool` (permission-gated) in `openclaw.ts` + `screen.tsx`.
3. **Skills, Plugins & Automation UI:** Expose `installSkill`, `installPlugin`, `uninstallPlugin`, `reloadPlugin` and wire `createAutomation`, `delegateCoding`, `sendChannelMessage`, `previewBackup`, `deleteBackup`, `setUpstreamChannel`, `rollbackUpstream`, `uninstallInstall` in `screen.tsx`.

## Phase C — Session Sync & Channel Onboarding (P1)
1. **Upstream Session Lifecycle:** Connect `session-bridge.ts` to `sessions.create`, `sessions.patch`, `sessions.reset`, and `sessions.delete`.
2. **Channel Pairing & QR/Auth Flows:** Wire `channels.pairing.list/approve/dismiss` and `channels.logout` in `channel-bridge.ts`, `openclaw.ts`, and `screen.tsx`.

## Phase D — Real-Time UX & Analytics (P2)
1. **SSE Event Push:** Stream Gateway state transitions, chat deltas, and pending approval prompts from `OpenClawHandler` to `screen.tsx`.
2. **Memory & Usage Insights:** Expose `getMemoryFile`, `doctor.memory.status`, `usage.status`, and `usage.cost`.

## Phase E — Optional / Niche Capabilities (P3, Defer Until Needed)
- Canvas / A2UI document preview (`canvas.*`), Voicewake/TTS (`voicewake.*`, `tts.ts`), and upstream `worktrees.*` (CodeForge already provides native workspace/worktree management).

