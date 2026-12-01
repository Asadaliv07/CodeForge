# Upstream Tracking: OpenClaw

- **Upstream Repository:** `https://github.com/openclaw/openclaw.git`
- **Location in CodeForge:** `My-AI-Coding-Agent/our-product/upstream/openclaw`
- **Imported Commit:** `4259c738dd7588f9c868dc58179fe1c76135af51` (`main`, `v2026.11.10`)
- **Upstream Modifications:** **NONE (0 modified files)**. All CodeForge-specific integration code resides in `packages/codeforge-openclaw/`, `packages/protocol/`, `packages/server/`, `packages/core/src/database/migration/`, and `packages/app/`.
- **Update Procedure:**
  1. `cd upstream/openclaw && git fetch origin`
  2. Review changelog and `git diff HEAD..origin/main`
  3. `git merge --ff-only origin/main` (or rebase local patches if ever added)
  4. `pnpm install && pnpm build`
  5. Run `@opencode/codeforge-openclaw` and `@opencode/server` integration tests.
