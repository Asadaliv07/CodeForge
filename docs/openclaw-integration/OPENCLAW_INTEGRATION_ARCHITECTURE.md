# OpenClaw Integration Architecture Audit

**Date:** 2026-11-29

## 1. End-to-End Architecture Trace

```
User Action (packages/app/src/openclaw/screen.tsx)
  → openclawApi (packages/app/src/openclaw/api.ts)
    → HttpApiEndpoint (packages/protocol/src/groups/openclaw.ts)
      → OpenClawHandler (packages/server/src/handlers/openclaw.ts + SQLite m60-m62)
        → CodeForgeOpenClawBridge (packages/codeforge-openclaw/src/index.ts)
          → CrossEnginePermissionBroker / UnifiedModeOrchestrator
            → OpenClawGatewayManager → OpenClawGatewayClient (WS v4)
              → OpenClawProcessSupervisor → upstream/openclaw (openclaw.mjs)
```

---

## 2. Architectural Findings

### A. Unexposed Bridge Methods (Dead/Orphaned Backend Surface)
Several real bridge methods exist in `packages/codeforge-openclaw/src/` but are never exposed in `packages/protocol/src/groups/openclaw.ts` or `packages/server/src/handlers/openclaw.ts`:
- `agent-bridge.ts`: `updateAgent()`, `deleteAgent()`, `abortChat()`, `getHistory()`
- `channel-bridge.ts`: `logoutChannel()`
- `device-bridge.ts`: `listPairingRequests()`, `approvePairing()`, `getPlatformCapabilities()`
- `memory-bridge.ts`: `getMemoryFile()`, `getStatus()`
- `plugin-bridge.ts`: `reloadPlugin()`, `installPlugin()`, `uninstallPlugin()`
- `skill-bridge.ts`: `installSkill()`
- `tool-bridge.ts`: `invokeTool()`

### B. Unused Protocol/API Methods in UI (`screen.tsx`)
These endpoints are wired end-to-end in `protocol` + `server` + `api.ts` but have **no UI triggers** in `packages/app/src/openclaw/screen.tsx`:
- `openclawApi.createAgent`
- `openclawApi.createAutomation`
- `openclawApi.sendChannelMessage`
- `openclawApi.delegateCoding`
- `openclawApi.previewBackup` & `openclawApi.deleteBackup`
- `openclawApi.setUpstreamChannel` & `openclawApi.rollbackUpstream`
- `openclawApi.uninstallInstall`

### C. Duplicate / Bypassed Upstream Implementations
1. **Plugin Discovery (`plugin-bridge.ts`):** `listPlugins()` scans `upstream/openclaw/extensions/*/package.json` directly on disk and hardcodes `enabled: false` instead of querying live Gateway plugin state.
2. **Memory Listing (`memory-bridge.ts`):** `listMemoryEntries()` scans local workspace `.md` files directly instead of querying upstream memory index state.
3. **Provider Validation (`provider-validator.ts`):** Uses custom `fetch` probing instead of upstream `models.authStatus` / `models.authSetApiKey`.
4. **Session Bridge (`session-bridge.ts`):** Synchronous local link store only; does not propagate lifecycle mutations (`sessions.create`, `sessions.patch`, `sessions.delete`, `sessions.reset`) to upstream OpenClaw.

### D. Polling vs. Event Streaming
- `OpenClawGatewayClient` receives WS v4 events, and `OpenClawHandler` has process logs, but `screen.tsx` relies on manual `refreshAll()` calls rather than an SSE/WebSocket push stream for live Gateway status, chat chunks, and pending approval prompts.

### E. Packaging Boundary (`packages/desktop`)
- `electron-builder.config.ts` bundles `opencode-cli` via `extraResources` but does not bundle `upstream/openclaw`. Packaged desktop users rely on `OpenClawRuntimeDetector` / `OpenClawInstallationManager` finding or installing OpenClaw on the host (`node >= 20` + `pnpm`).

---

## 3. Recommended Architectural Improvements (No Implementation in Phase 12)

1. **Expose existing bridge methods** in `protocol` + `server` + `screen.tsx` before adding any new bridges (highest ROI, zero upstream risk).
2. **Connect `session-bridge.ts` to `sessions.*` Gateway RPCs** so session deletion/reset/model-patching stays consistent across both engines.
3. **Replace disk-only `plugin-bridge.listPlugins()`** with a Gateway RPC status query merged with extension metadata.
4. **Add SSE event push** from `OpenClawHandler` to `screen.tsx` for real-time approval prompts, Gateway state transitions, and chat streaming.

