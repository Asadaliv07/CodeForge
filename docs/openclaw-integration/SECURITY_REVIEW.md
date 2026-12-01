# Security Review: Dual-Engine OpenClaw Integration

## 1. Threat Model & Boundaries

Integrating a multi-channel AI gateway (OpenClaw) with a local coding agent (CodeForge) introduces cross-engine privilege escalation risks if not mediated:
- **Untrusted Channel Ingress:** Messages arriving from Telegram, Discord, WhatsApp, etc. must never directly execute shell commands or edit files in CodeForge without passing through both OpenClaw's channel/sender policy and CodeForge's `PermissionPolicy`.
- **Gateway Exposure:** OpenClaw Gateway MUST bind to `127.0.0.1` (`--bind loopback`) by default with a cryptographically random per-instance bearer token (`OPENCLAW_GATEWAY_TOKEN`), never exposed unauthenticated on `0.0.0.0`.
- **Credential Isolation:** Channel tokens, API keys, and pairing secrets are stored via CodeForge's `Credential` store / OpenClaw's secret store and MUST be redacted from all logs, diagnostics, and UI responses.
- **Cross-Engine Permission Broker:** Every cross-engine action (e.g., `openclaw:delegate_coding`, `codeforge:tool_invoke`, `channel:send`, `browser:navigate`, `device:exec`) is evaluated by `PermissionBroker`:
  1. Checks emergency lockdown / pause state in CodeForge `PermissionPolicy`.
  2. Checks category policy (`strict` / `balanced` / `autonomous` / `custom`) and per-agent/per-plugin grants.
  3. Records an immutable audit entry with source engine, target engine, action, decision, and timestamp.
  4. Never bypasses target-engine native guards (`FilesystemGuard`, `ShellGuard`, `NetworkGuard` in CodeForge; `exec-approvals` & `security/` in OpenClaw).

## 2. Mitigations Implemented

- Loopback-only Gateway binding + CSPRNG token authentication.
- Secret redaction in Gateway log ring-buffer and diagnostics exports.
- Workspace & session isolation between OpenClaw agents and CodeForge projects.
- Authoritative `PermissionBroker` with explicit allow/ask/deny and revocation.
