# Phase 9: Release Reproducibility Report

## 1. Baseline & Lockfiles

- **CodeForge Version:** `2.3.0` (`bun@1.4.4`, `bun.lock` intact)
- **OpenClaw Upstream Commit:** `4259c738dd7588f9c868dc58179fe1c76135af51` (`v2026.11.10`, `pnpm@12.15.0`, `pnpm-lock.yaml` intact, `0` modified upstream files)
- **Cryptographic Signing:** Not performed (no signing certificates configured in this environment).

## 2. Consecutive Build Reproducibility (`packages/app build`)

Two consecutive production builds (`bun run --cwd packages/app build`) from the same clean source produced **byte-for-byte identical SHA-256 hashes**:

- **Build 1 & Build 2 (`packages/app/dist/index.html`):**
  `1c5328df029b491e6a4fe6aef6c050309f885692ab1364f0f967d137dffd5053`
- **Build 1 & Build 2 (`packages/app/dist/sw.js`):**
  `f149f496f5e330b56eed02585e42ad4fa8528b718b89afd66ce4f35436d83079`

