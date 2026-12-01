# Dual-Engine Architecture Audit

## 1. Executive Summary

CodeForge (`My-AI-Coding-Agent/our-product`) and OpenClaw (`upstream/openclaw`) are complementary AI runtimes with distinct strengths and package managers:

| Dimension | CodeForge (OpenCode Engine) | OpenClaw (Assistant/Gateway Engine) |
| :--- | :--- | :--- |
| **Runtime & PM** | Bun `1.4.4`, Turbo, Effect `4.1.0` | Node.js `v26.13.1` (`>=26.1.0`), `pnpm@12.15.0` |
| **Core Architecture** | Effect `LayerNode` DI graph (`@opencode/core`) | Modular Gateway + Worker + Extension SDK (`src/`, `packages/`, `extensions/`) |
| **API & Transport** | `@effect/platform` `HttpApi` + Hono + SSE (`@opencode/server`) | WebSocket RPC (`@openclaw/gateway-protocol`) + HTTP endpoints |
| **Persistence** | SQLite via `@effect/sql-sqlite-bun` + Drizzle ORM | SQLite (`node:sqlite` + `sqlite-vec`) / Postgres (`kysely`/`pg`) + workspace files |
| **UI** | SolidJS + `@solidjs/router` + `@tanstack/solid-query` + Electron (`packages/app`, `packages/desktop`) | Built-in Control UI (`ui/`) + TUI (`src/tui/`) |
| **Primary Strength** | Deep coding sessions, LSP, PTY/terminal, file ops, MCP, model routing, permission policy | Multi-channel messaging (Telegram, Discord, WhatsApp, Slack, Signal, iMessage, Matrix), Gateway, Memory, Skills, Plugins, Cron/Heartbeat, Nodes/Devices, Voice/Media |

## 2. Process & Dependency Isolation Strategy

Because CodeForge uses **Bun (`bun@1.4.4`)** with Effect 4 and OpenClaw uses **Node.js `26.13.1` (`pnpm@12.15.0`)** with isolated `nodeLinker: isolated`, merging `node_modules` would create severe dependency conflicts (`typescript` versions, `zod`, `node:sqlite`, native bindings).

**Architectural Decision:**
- Keep `upstream/openclaw` completely isolated in its own `pnpm` workspace and `node_modules`.
- Run OpenClaw as a **supervised child process** (`node openclaw.mjs gateway run --port <port> --bind loopback --token <token> --allow-unconfigured`) managed by `@opencode/codeforge-openclaw` (`packages/codeforge-openclaw`).
- Communicate over OpenClaw's official **WebSocket RPC + HTTP API** using typed protocol contracts, with automatic health checks, crash isolation, and restart recovery.
- If OpenClaw crashes or stops, CodeForge continues operating uninterrupted; if CodeForge restarts, OpenClaw state and sessions persist independently.

## 3. Subsystem-by-Subsystem Audit

| OpenClaw Subsystem | Original Source Location | Purpose | Existing CodeForge Equivalent | Reuse / Adaptation | Complexity | Security & Testing |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Gateway** | `src/gateway/*`, `packages/gateway-client`, `packages/gateway-protocol` | WS RPC + HTTP control plane, auth, routing, health | `packages/core/src/gateway/*` (LLM provider routing only) | **Reuse directly** via supervised process + WS/HTTP bridge | Medium | Loopback bind + per-launch CSPRNG token; test startup/shutdown/crash recovery |
| **Agent Runtime & Loop** | `src/agents/*`, `packages/agent-core` | Multi-agent execution, workspaces, identity, subagents | `packages/core/src/agent.ts`, `packages/core/src/session/*` | **Dual-engine**: OpenClaw agents run natively; delegate coding tasks to CodeForge | High | Isolate agent workspaces; enforce permission broker on delegation |
| **Channels** | `src/channels/*`, `extensions/{telegram,discord,whatsapp,slack,googlechat,signal,imessage,matrix}` | Multi-platform messaging & pairing | None (CodeForge is IDE/desktop/CLI) | **Reuse directly** via Gateway RPC (`channels.*`) | Medium | Encrypt tokens in CodeForge `Credential` store; redact from logs |
| **Memory** | `src/memory/*`, `packages/memory-host-sdk`, `extensions/memory-core` | Persistent workspace memory, semantic search, indexing | `packages/core/src/context/*` (codebase context) | **Reuse directly** via Gateway RPC + file inspection | Medium | Per-agent/workspace isolation; no global cross-tenant leakage |
| **Skills** | `src/skills/*`, `skills/*` | `SKILL.md` discovery, install, enable/disable, agent binding | `packages/core/src/skill/*` | **Bridge both**: manage OpenClaw skills via Gateway, keep CodeForge skills intact | Medium | Validate skill manifests; separate lifecycle from plugins |
| **Plugins** | `src/plugins/*`, `packages/plugin-sdk`, `extensions/*` | Tools, providers, channels, hooks, extension lifecycle | `packages/core/src/plugin/*` | **Bridge both**: separate lifecycle & permission declarations | High | Explicit permission declarations; compatibility checks |
| **Automation & Cron** | `src/cron/*` | Cron jobs, heartbeat, background agent runs, retries | `packages/core/src/schedule/*`, `packages/core/src/job.ts` | **Reuse OpenClaw cron** + bridge scheduled coding tasks to CodeForge | Medium | Idempotent job keys to prevent duplicate runs on restart |
| **Tools & Browser** | `src/gateway/tools-*`, `extensions/browser`, `src/web-search/*`, `src/web-fetch/*` | Browser automation, web search/fetch, messaging, memory tools | `packages/core/src/tool/*`, `packages/core/src/websearch.ts`, `packages/core/src/mcp/*` | **Adapt & bridge**: expose CodeForge coding tools to OpenClaw via broker | High | Typed schemas, cancellation, permission broker, browser isolation |
| **Nodes, Voice & Media** | `src/node-host/*`, `src/pairing/*`, `src/tts/*`, `src/talk/*`, `src/media/*` | Device pairing, companion nodes, TTS/STT, media | `packages/core/src/voice.ts`, `packages/core/src/image/*` | **Reuse directly** with macOS capability detection | Medium | Explicit device pairing & platform capability gating |
| **Providers & Models** | `src/model-catalog/*`, `src/provider-runtime/*`, `packages/llm-core` | Multi-provider LLM catalog & runtime | `packages/core/src/provider.ts`, `packages/core/src/gateway/*`, `packages/core/src/local-models/*` | **Compatibility layer**: sync/map model IDs without breaking CodeForge providers | Medium | Never overwrite CodeForge provider configs or local LLMs |
| **Permissions & Security** | `src/security/*`, `src/gateway/approval*` | Exec approvals, channel DM policy, sandbox | `packages/core/src/permission/policy.ts`, `fs-guard.ts`, `network-guard.ts`, `shell-guard.ts` | **Authoritative Permission Broker** unifying both without bypassing either | High | Cross-engine actions require both broker + target engine approval |
