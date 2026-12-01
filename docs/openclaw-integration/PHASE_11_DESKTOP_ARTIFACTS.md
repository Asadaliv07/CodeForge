# Phase 11 — Desktop Release Artifacts

**Date:** 2026-11-29  
**Packaging Config:** `packages/desktop/electron-builder.config.ts` (`electron-builder@26.15.7`, `electron@44.9.1`)

## 1. Configured Targets in `electron-builder.config.ts`

- **macOS (`mac`):** `dmg`, `zip` (channels: `dev` = `ai.codeforge.desktop.dev`, `beta` = `ai.codeforge.desktop.beta`, `prod` = `ai.codeforge.desktop`)
- **Windows (`win`):** `nsis` (per-user one-click installer)
- **Linux (`linux`):** `AppImage`, `deb`, `rpm`

## 2. Built Release Artifact (Local Host: `Darwin arm64`)

Executed `OPENCODE_CHANNEL=beta bun run --cwd packages/desktop pack` (exited `0`):

| Field | Value |
|---|---|
| **Filename** | `dist/desktop/codeforge-desktop-mac-arm64.app.tar` |
| **Platform** | `darwin` (macOS) |
| **Architecture** | `arm64` |
| **File Size** | `729M` |
| **SHA-256** | `aa459e9da4ea498de1091b3aa53b1f481738570c1db165bfe067e2a612dd5973` |
| **Packaging Result** | Succeeded (`electron-builder --mac --arm64 --dir -c.mac.identity=null` + tar archive) |
| **Included Runtime Resources** | `app.asar` (`241,265,576` B), `app.asar.unpacked`, `app-update.yml`, `icon.icns`, `opencode-cli` (`218,487,824` B), `opencode-cli.version` |
| **External Prerequisites** | Apple Developer ID signing & notarization for `.dmg`/`.zip` distribution; host `node >= 20` & `pnpm` for OpenClaw runtime if not pre-installed |

## 3. Unbuilt / Unverified Targets

- **macOS Intel (`x64`), Windows (`nsis`), Linux (`AppImage`/`deb`/`rpm`):** Not built or installed on clean VMs in this environment (`BLK-04`).
- **Clean-Machine Installation:** Not claimed; `codeforge-desktop-mac-arm64.app.tar` is an unsigned local beta artifact.

