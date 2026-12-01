# OpenClaw Upstream Import Verification

## 1. Repository Metadata

| Field | Value |
| :--- | :--- |
| **Repository URL** | `https://github.com/openclaw/openclaw.git` |
| **Local Path** | `My-AI-Coding-Agent/our-product/upstream/openclaw` |
| **Imported Commit Hash** | `4259c738dd7588f9c868dc58179fe1c76135af51` |
| **Branch** | `main` |
| **Upstream Version** | `2026.11.10` |
| **Clone Date** | `2026-11-28` |
| **Clone Mode** | Full commit history (`--filter=blob:none`, 133,550 commits) |
| **Tracked Files** | `67,874` |
| **Workspace Packages (`packages/`)** | `26` packages (`215` total workspace projects including `extensions/` and `examples/`) |
| **Extensions (`extensions/`)** | `198` extension directories |

## 2. Git History Verification

- Remote `origin` points to `https://github.com/openclaw/openclaw.git`.
- `git rev-parse HEAD` -> `4259c738dd7588f9c868dc58179fe1c76135af51`.
- `git rev-list --count HEAD` -> `133550` commits preserved.
- Recent commits verified:
  - `4259c738dd7` `test(channels): simplify bundled root cache fixtures (#207261)`
  - `c1d81770c53` `test: remove unused prompt and CLI fixtures (#207386)`
  - `e758f2e2aa5` `fix: let recurring automations start while a previous run still has work (#207148)`

## 3. Source Directory Structure

Top-level upstream directories preserved unmodified:
- `src/` (126+ core modules: `acp`, `agents`, `auto-reply`, `channels`, `cli`, `commands`, `compat`, `config`, `context-engine`, `cron`, `daemon`, `gateway`, `hooks`, `image-generation`, `infra`, `interactive`, `link-understanding`, `llm`, `logging`, `mcp`, `media`, `media-generation`, `media-understanding`, `meeting-bot`, `memory`, `memory-host-sdk`, `model-catalog`, `model-picker`, `music-generation`, `node-host`, `pairing`, `plugin-sdk`, `plugin-state`, `plugins`, `polls`, `process`, `projects`, `provider-runtime`, `proxy-capture`, `realtime-transcription`, `routing`, `secrets`, `security`, `session-cards`, `sessions`, `shared`, `skills`, `snapshot`, `state`, `status`, `storage`, `system-agent`, `talk`, `templates`, `trajectory`, `transcripts`, `tts`, `tui`, `types`, `update`, `utils`, `video-generation`, `web`, `web-fetch`, `web-search`, `wizard`, `worker`)
- `packages/` (26 workspace packages: `acp-core`, `agent-core`, `ai`, `gateway-client`, `gateway-protocol`, `llm-core`, `markdown-core`, `media-core`, `media-generation-core`, `media-understanding-common`, `memory-host-sdk`, `mermaid-renderer`, `model-catalog-core`, `net-policy`, `normalization-core`, `openclaw-id-protocol`, `plugin-package-contract`, `plugin-sdk`, `retry`, `sdk`, `session-url-contract`, `terminal-core`, `tool-call-repair`, `workboard-contract`, `worker-runtime`)
- `extensions/` (198 channel, provider, and capability extensions)
- `skills/` (bundled skills)
- `ui/` (OpenClaw Control UI)
- `apps/`, `crates/`, `docs/`, `scripts/`, `security/`, `test/`

## 4. Dependency Installation & Runtime Compatibility

- **Node.js:** `v26.13.1` (satisfies upstream `engines.node`: `>=24.16.0 <25 || >=26.1.0`)
- **Package Manager:** `pnpm@12.15.0` (isolated `nodeLinker: isolated`, `virtualStoreType: project` inside `upstream/openclaw/node_modules`)
- **CodeForge Isolation:** Zero modifications to CodeForge's `bun.lock` or `node_modules`. OpenClaw runs with isolated dependencies inside `upstream/openclaw/`.
- **Installation Status:** `pnpm install` succeeded (`1,484` resolved packages, `215` workspace projects) in `1m 2.6s` (exit code `0`).

## 5. Independent Build Verification

- **Command:** `pnpm build` (`node --import ./scripts/tsx.mjs scripts/build-all.mts`)
- **Status:** **PASSED** (exit code `0`, total duration `11m 34.9s`)
- **Phases Verified:**
  - `native-protocol`: `189ms`
  - `runtime:scripts:check`: `2.64s`
  - `plugins:assets:build`: `6.36s`
  - `tsdown-ai`: `7.55s`
  - `tsdown-packages`: `31.2s`
  - `tsdown`: `53.2s`
  - `external-plugins:local-dist` (105 plugins): `11.2s`
  - `write-unified-entry-dts`: `7m 49.3s`
  - `ui:build`: `1m 16.6s`
  - `write-build-info` & `write-cli-startup-metadata`: `6.23s`
