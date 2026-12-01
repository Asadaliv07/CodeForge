# Phase 8: Release Candidate Assessment

## 1. Final Release Classification

**Classification: `CONTROLLED BETA`**

### Rationale
- All local dual-engine capabilities—isolated OpenClaw runtime supervision, WS v4 RPC, `SIGKILL` crash auto-recovery, port-conflict and corrupted-metadata recovery, Permission Control Center (Scenarios A–F), SQLite schema bootstrap & migration (`m60`–`m62`), atomic Backup/Restore with SHA-256 & optional AES-256-GCM secrets, and `/openclaw` Control Center UI—are verified with **0 test failures** (`27 pass` in `@opencode/codeforge-openclaw`, `41` assertions in `@opencode/server` routes).
- **Why not `RELEASE CANDIDATE` or `GENERAL RELEASE`:**
  1. Live external LLM inference turns (`agentTurn`) and external channel delivery (Telegram, Discord, etc.) remain **Blocked** on user-supplied credentials.
  2. Clean-machine installation was verified in isolated temporary directories on `Darwin arm64`, not in separate clean VMs on macOS `x64`, Linux, or Windows.

## 2. Release Checklist & Artifact Checksums

- [x] Upstream OpenClaw (`4259c738dd7588f9c868dc58179fe1c76135af51`) clean (`0` local modifications)
- [x] Version consistency (`CodeForge 2.3.0`, `@opencode/codeforge-openclaw 2.3.0`, `OpenClaw 2026.11.10`)
- [x] Production UI build (`packages/app/dist/`) SHA-256 checksums:
  - `packages/app/dist/index.html`: `1c5328df029b491e6a4fe6aef6c050309f885692ab1364f0f967d137dffd5053`
  - `packages/app/dist/sw.js`: `f149f496f5e330b56eed02585e42ad4fa8528b718b89afd66ce4f35436d83079`
- [x] Database migrations `m60`–`m62` + fresh-DB bootstrap guard verified
- [ ] Live external provider inference & channel delivery (requires user credentials)
- [ ] Clean-VM verification on Linux / Windows / macOS `x64`

