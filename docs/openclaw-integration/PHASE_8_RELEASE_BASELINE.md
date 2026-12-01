# Phase 8: Release Baseline

## 1. Version & Environment Baseline

| Component | Version / Value |
| :--- | :--- |
| **CodeForge (`our-product`)** | `2.3.0` |
| **`@opencode/codeforge-openclaw`** | `2.3.0` |
| **OpenClaw Upstream (`upstream/openclaw`)** | `2026.11.10` |
| **OpenClaw Upstream Commit** | `4259c738dd7588f9c868dc58179fe1c76135af51` (`main`, clean working tree, `0` modifications) |
| **Database Migration Head** | `m62` (`20261129175000_openclaw_grant_scope`) |
| **Host OS / Architecture** | `Darwin arm64` (macOS Apple Silicon) |
| **Node.js / Bun / pnpm** | `v26.13.1` / `1.4.4` / `12.15.0` |

## 2. Supported Platforms & Verification Status

| Platform | CodeForge Infrastructure | Phase 8 Verification Status |
| :--- | :--- | :--- |
| **macOS (`darwin arm64`)** | Supported | **Verified locally in isolated temp environments** (not a separate clean VM) |
| **macOS (`darwin x64`)** | Configured in `package.json` | **Unverified** (not tested in Phase 8) |
| **Linux (`x64` / `arm64`)** | Configured in `package.json` | **Unverified** (not tested in Phase 8) |
| **Windows (`x64` / `arm64`)** | Configured in `package.json` | **Unverified** (not tested in Phase 8) |

## 3. Known Limitations at Baseline

- Live LLM agent inference turns and `agentTurn` cron jobs require user-supplied provider API keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, etc.).
- Live external channel delivery (Telegram, Discord, Slack, etc.) requires user-supplied bot tokens.
- In-flight permission revocation blocks all subsequent matching operations immediately; already-running child processes are not mid-stream killed unless cancelled explicitly.

