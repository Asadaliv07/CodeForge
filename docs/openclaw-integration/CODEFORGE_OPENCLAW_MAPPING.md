# CodeForge ↔ OpenClaw Subsystem Mapping

## 1. Package & Process Topology

```text
CodeForge Desktop / Web / CLI
  └── @opencode/server (Hono + Effect HttpApi)
        ├── @opencode/core (CodeForge/OpenCode Engine — Bun/Effect)
        └── @opencode/codeforge-openclaw (Integration Bridge Package)
              ├── Process Supervisor (spawns & monitors Node.js OpenClaw Gateway)
              ├── Gateway WS/HTTP Client (JSON-RPC + event stream)
              ├── Cross-Engine Delegation Broker (OpenClaw <-> CodeForge Session)
              ├── Permission Broker (CodeForge PermissionPolicy <-> OpenClaw Approvals)
              └── Subsystem Bridges (Agents, Channels, Memory, Skills, Plugins, Cron, Tools, Devices, Providers)
                    │
                    ▼ (Loopback WebSocket + HTTP + Auth Token)
              upstream/openclaw (Node.js v26.13.1, isolated pnpm workspace)
```

## 2. Exact Interface Mappings

| CodeForge Layer | Bridge Module (`packages/codeforge-openclaw/src/`) | OpenClaw Target |
| :--- | :--- | :--- |
| `GatewayLifecycle` | `lifecycle/process-supervisor.ts`, `health/health-monitor.ts` | `node openclaw.mjs gateway run --port <p> --bind loopback --token <t> --allow-unconfigured` |
| `GatewayBridge` | `gateway/gateway-client.ts`, `gateway/gateway-manager.ts` | WebSocket JSON-RPC (`connect`, `health`, `status`, `logs.tail`, etc.) |
| `AgentBridge` | `agent-bridge/agent-bridge.ts` | `agents.list`, `agents.create`, `agents.update`, `agents.delete`, `chat.send`, `chat.abort` |
| `SessionBridge` | `session-bridge/session-bridge.ts` | Maps OpenClaw `sessionKey` <-> CodeForge `Session.ID` in SQLite (`openclaw_session_links`) |
| `ChannelBridge` | `channel-bridge/channel-bridge.ts` | `channels.status`, `channels.start`, `channels.stop`, `pairing.*` |
| `MemoryBridge` | `memory-bridge/memory-bridge.ts` | `memory.*` / workspace memory files & semantic search |
| `SkillBridge` | `skill-bridge/skill-bridge.ts` | `skills.status`, `skills.install`, `skills.update` |
| `PluginBridge` | `plugin-bridge/plugin-bridge.ts` | `plugins.*`, extension catalog & lifecycle |
| `AutomationBridge` | `automation-bridge/automation-bridge.ts` | `cron.list`, `cron.add`, `cron.update`, `cron.remove`, `cron.run`, `cron.runs` |
| `ToolBridge` | `tool-bridge/tool-bridge.ts` | `tools.catalog`, `tools.effective`, `tools.invoke` + CodeForge coding delegation tool |
| `DeviceBridge` | `device-bridge/device-bridge.ts` | `node.list`, `node.pair.*`, `device.pair.*` |
| `ProviderBridge` | `provider-bridge/provider-bridge.ts` | `models.list` <-> CodeForge `Provider` & `LLMGateway` |
| `PermissionBridge` | `permission-bridge/permission-broker.ts` | `exec.approval.*` <-> CodeForge `PermissionPolicy` |
| `EventBridge` | `event-bridge/event-bridge.ts` | OpenClaw WS events -> CodeForge `Bus` & SSE `/event` |
