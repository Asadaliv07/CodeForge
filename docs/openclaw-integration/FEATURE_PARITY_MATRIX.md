# Feature Parity Matrix: CodeForge vs. OpenClaw

| Capability | CodeForge (OpenCode) | OpenClaw (`2026.11.10`) | Unified Target State |
| :--- | :--- | :--- | :--- |
| **Coding Agents & Sessions** | Native (`@opencode/core` Session + Agent) | ACP / Coding worker support | CodeForge remains primary coding engine; OpenClaw delegates coding tasks to CodeForge |
| **LSP, Terminal (PTY), File Edits** | Native (`pty`, `persistent-pty`, `filesystem`, LSP) | `terminal-core`, `fs-safe` | Preserved in CodeForge; exposed to OpenClaw via permission-gated tool bridge |
| **Personal AI Assistant** | Partial (`voice`, `home`) | Native (`gateway`, `chat`, `agents`, `talk`) | Full OpenClaw assistant integrated as Personal Assistant workspace in CodeForge UI |
| **Messaging Channels** | None | Telegram, Discord, WhatsApp, Slack, Google Chat, Signal, iMessage, Matrix, Nostr, etc. | Managed in CodeForge Channels UI backed by OpenClaw Gateway |
| **Multi-Agent Routing** | Intelligence orchestrator | `src/routing/bindings.ts`, channel-to-agent bindings | Unified Agent Manager + channel bindings + cross-engine delegation |
| **Persistent Memory** | Codebase context & KV | `memory-core`, `memory-host-sdk`, `sqlite-vec` | Memory Center UI inspecting/searching OpenClaw workspace & agent memory |
| **Skills (`SKILL.md`)** | `packages/core/src/skill` | `src/skills/*`, `skills/*` | Unified Skills Manager with separate engine scopes |
| **Plugins & SDK** | `packages/plugin`, `SdkPlugins` | `src/plugins/*`, `packages/plugin-sdk`, 198 extensions | Extension/Plugin Marketplace with permission declarations |
| **Automation & Heartbeat** | `packages/core/src/schedule`, `job.ts` | `src/cron/*`, heartbeat | Automation Center supporting cron jobs, heartbeat, and CodeForge delegation |
| **Browser & Web Tools** | `websearch.ts`, MCP | `extensions/browser`, `web-search`, `web-fetch` | Isolated browser & web tools bridged with Permission Broker |
| **Nodes, Devices, Voice, Media** | `voice.ts`, `image/` | `node-host`, `pairing`, `tts`, `talk`, `media` | Device Manager & Voice/Media controls gated by macOS platform checks |
| **Permissions & Security** | `PermissionPolicy` (`strict`/`balanced`/`autonomous`) | `exec-approvals`, `security/audit-*` | Unified Permission Center + Cross-Engine Permission Broker |
