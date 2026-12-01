# OPENFORGE / CODEFORGE — UI/UX ARCHITECTURE AUDIT

**Date:** 2026-11-26  
**Repository:** `/Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product`  
**Branch:** `product/main`  
**Scope:** Phase 0 Audit (`packages/app`, `packages/ui`, `packages/session-ui`, `packages/gui-plugins`, `packages/theme`, `packages/desktop`)

> **Brand Identity Note:** The product codebase has already undergone a rebranding pass to **CodeForge** (documented in `CODEFORGE_BRANDING_TRANSFORMATION_REPORT.md`), while several newly added local-model views (`local-models.tsx`, `model-library.tsx`) and the interactive pin-board `GRID` in `pin-board.tsx` still reference **OpenForge**, and internal package names remain `@opencode/*`. Both CodeForge and OpenForge use a 9-character wordmark (`264×42` SVG viewBox, `88×14` pin grid). All redesign work will preserve the active **CodeForge** brand identity (while keeping the 9-letter `264×42` / `88×14` wordmark geometry and fixing the mismatched pin-board ASCII art or strings so the flat wordmark and 3D pin-board match seamlessly).

---

## 1. Existing Frontend Architecture

### 1.1 Stack & Dependencies (`packages/app/package.json`, `packages/ui/package.json`)
- **Framework:** `solid-js` (workspace catalog), `@solidjs/router`, `@solidjs/meta`
- **Build & Tooling:** `vite` (`8.2.4` in app / `7.3.7` catalog), `vite-plugin-solid` (`2.11.14`), `vite-plugin-pwa`, `@tailwindcss/vite` (`4.3.3` / `4.1.11`), `tw-animate-css` (`1.4.0`), `bun` (`1.4.4`), `turbo`
- **UI Primitives & Accessibility:** `@kobalte/core` (`0.13.13`), `@corvu/drawer` (`0.2.4`), `@dnd-kit/solid` / `@dnd-kit/dom` / `@dnd-kit/abstract` (`0.5.0`)
- **Data & Virtualization:** `@tanstack/solid-query` (`5.91.4`), `@tanstack/solid-virtual`, `effect` (`4.1.0`), `fuzzysort` (`3.1.0`)
- **Code, Markdown & Terminal:** `@pierre/highlights`, `@pierre/trees`, `@pierre/diffs`, `marked`, `marked-shiki`, `shiki`, `dompurify`, `ghostty-web`
- **Motion:** Internal `@opencode/ui/motion` (spring physics, WAAPI helpers, frame loop, reduced-motion DOM sync via `syncReducedMotionToDom()` and `data-motion="reduce"`), plus `@kitlangton/solid-motion` in `packages/session-ui`
- **Desktop Integration:** Custom desktop host in `packages/desktop` (window controls, traffic lights positioning via `platform.setTrafficLightsPosition`, `data-tauri-drag-region`, native file pickers, IPC handlers, embedded Chromium browser views via `packages/plugin-browser` & `packages/gui-plugins/src/browser`)

### 1.2 Entry Points & Routing (`packages/app/src/app.tsx`, `packages/app/src/shell/routes/routes.tsx`)
- `AppBaseProviders`: wraps `<MetaProvider>`, `<Title>CodeForge</Title>`, `<Font />`, `<ThemeProvider>`, `<LanguageProvider>`, `<UiI18nBridge>`, `<ErrorBoundary>`, `<QueryProvider>`, `<DialogProvider>`, `<PluginRoot>`, `<FileComponentProvider>`.
- `AppInterface`: mounts `<ServersProvider>`, `<SettingsProvider>`, and `<Router root={Root}>` with `<TabsProvider>`, `<GlobalProvider>`, `<ProjectIconsProvider>`, `<CommandProvider>`, `<DesktopCommands>`, `<VoiceProvider>`, `<VoiceOverlay>`.
- **Routes (`AppRoutes`):**
  - `/` → `Home` (`src/home/route.tsx`)
  - `/settings` → `SettingsScreen` (`src/settings/shell.tsx`, lazy)
  - `/server/:serverKey/session/:id` → `TargetSessionRouteContent` (`src/session/route.tsx`, lazy)
  - `/new-session` → `DraftRoute` (`src/new-session/route.tsx`, lazy)
  - `/components` → `ComponentsLab` (dev/beta only)
  - Fallback when no server / unauthorized single server → `ConnectServerScreen` (`src/servers/connect/screen.tsx`, lazy)
- `AppLayout` wraps all routes in `<LayoutProvider>`, `<SettingsSurfaceProvider>`, `<PluginAttachment>`, and `<Shell>` (`src/shell/shell.tsx`).

### 1.3 Design System, Styling & Theme Architecture
- **CSS Layering (`packages/app/src/index.css`):** Imports `@opencode/ui/styles/tailwind`, `@opencode/session-ui/styles`, `@opencode/ui/styles/tokens`, `tw-animate-css`.
- **Fonts (`packages/app/src/index.css`):** `Inter` (variable `100..900`), `IBM Plex Mono` (`Text`, `Bold`, `TextItalic`), `JetBrainsMono Nerd Font Mono` (terminal canvas).
- **Token System (`packages/ui/src/styles/tokens/colors.css`, `theme.css`):**
  - Primitive scales: `--v2-grey-50..1200`, `--v2-alpha-dark-*`, `--v2-alpha-light-*`, `--v2-red-*`, `--v2-orange-*`, `--v2-yellow-*`, `--v2-green-*`, `--v2-cyan-*`, `--v2-blue-*`, `--v2-purple-*`, `--v2-pink-*`.
  - Semantic v2 tokens: `--v2-background-bg-*` (`base`, `deep`, `layer-01..04`, `inverse`, `contrast`, `accent`, `code-path`), `--v2-text-text-*` (`base`, `muted`, `faint`, `inverse`, `contrast`, `accent`, `accent-hover`, `code-accent`, `code-path`), `--v2-icon-icon-*`, `--v2-border-border-*` (`muted`, `base`, `strong`, `inverse`, `focus`), `--v2-overlay-*`, `--v2-state-*` (`success`, `warning`, `danger`, `info`), `--v2-agent-*`, `--v2-avatar-*`, `--v2-elevation-*`.
- **Runtime Theme Engine (`packages/ui/src/theme/context.tsx`):**
  - Supports 36 bundled themes in `packages/ui/src/theme/themes/*.json` (default `oc-2`), plus `light` / `dark` / `system` schemes.
  - Compiles both v1 (`resolveThemeVariant`) and v2 (`resolveThemeVariantV2`) CSS custom properties into `<style id="oc-theme">` on `:root`, sets `data-theme` and `data-color-scheme`, and caches CSS strings in `localStorage`.
  - **Enforced Test Invariants (`packages/ui/src/theme/token-integrity.test.ts`):** All 36 themes must compile cleanly and pass WCAG 2.2 AA contrast (`>= 4.5:1` base text in light/dark, `>= 4.5:1` muted text in light, `>= 3.0:1` muted text in dark).

---

## 2. Existing Screen, Panel & Modal Inventory

| Area | Location | Purpose & Key Components |
| --- | --- | --- |
| **Application Shell & Navigation** | `src/shell/shell.tsx`, `src/shell/titlebar/titlebar.tsx` | Outer frame (`bg-v2-background-bg-deep`, `8px` shell insets), `Titlebar` (horizontal tab strip vs. portaled vertical sidebar), `SidebarToggle`, `createSidebarPeek`, `SidebarInbox`, `SidebarOrganized`, `SidebarCustomized`, `RecentSessions`, `TitlebarTabStrip`, `RecentlyClosedTabsMenu`, `MobileDrawer`, `ToastRegion`. |
| **Home Screen** | `src/home/route.tsx`, `src/home/projects/*`, `src/home/sessions/*` | Two-column centered dashboard (`280px` project list + `720px` session history/search) inside a `rounded-[10px]` `bg-v2-background-bg-base` panel; utility links for Settings and Help. |
| **New Session / Draft Workspace** | `src/new-session/view.tsx`, `src/new-session/screen.tsx` | Centered workspace with `NewSessionWordmark` (plus companion/pin-board/brick-breaker), `Composer`, `NewSessionLocation` (worktree/branch selector), `NewSessionAgentReadiness` (agent role switcher), `PromptProjectAddButton`, `NewSessionTips`. |
| **Active Agent Session Workspace** | `src/session/screen.tsx`, `src/session/route.tsx`, `src/session/session-identity-header.tsx` | Split multi-pane layout: primary chat panel (`MessageTimeline`, `TimelineSearchBar`, `TimelineQuote`, `ActiveSessionComposerRegion`, `SessionTitleHeader`), collapsible right side region (`SideRegion` / `PaneTabs`), collapsible bottom pane (`#bottom-panel` / `PaneTabs`), `ResizeHandle`s, `PreparingSession`, `SessionNotFoundPanel`, `ServerUnavailablePanel`. |
| **Timeline & Tool Execution** | `src/session/timeline/*`, `packages/session-ui/src/timeline/*`, `packages/session-ui/src/tools/*` | Virtualized message timeline, `SessionUserMessage`, `SessionAssistantContent`, `AssistantReasoningContent`, `SessionReadToolGroup`, `SessionFileToolGroup`, `SessionContextToolGroup`, `BasicTool` / `GenericTool`, `WorkflowCard`, `SessionProgressIndicatorV2`, `SessionRetry`, `SessionError`, `DockPrompt` (permissions & questions). |
| **Prompt Composer & Context** | `src/composer/composer.tsx`, `src/composer/editor/editor.tsx`, `packages/session-ui/src/context/*` | Contenteditable rich prompt editor, file/image/quote attachments, `@` / `/` suggestion popovers, `ComposerModelControl`, `OcieContextPill` + `ContextInspectorDialog`, shell mode toggle, voice input (`VoiceOverlay`). |
| **Model & Provider Management** | `src/providers/models/select-dialog.tsx`, `src/providers/connect/dialog.tsx`, `src/settings/providers/providers.tsx`, `src/settings/models/*` | Model picker dialog/drawer, provider connection wizard (OAuth, API key, Console, accounts), `SettingsProviders`, `SettingsModels`, `LocalModelsSection` (GGUF import/load/unload/relink), `ModelLibrarySection` (Discover/My Models/Downloads/External Providers/Storage), `ImportModelModal`, `DialogSelectModelUnpaid`. |
| **Skills, MCP & Plugins** | `src/settings/providers/extensions.tsx`, `src/settings/workspaces/project-extensions.tsx`, `src/providers/connect/mcp-dialog.tsx` | `SettingsExtensions` (subtabs: MCPs, Plugins, Skills), project-scoped extensions, `DialogMcp`, `ExtensionPlugins`. |
| **Settings Screen** | `src/settings/shell.tsx`, `src/settings/navigation.tsx`, `src/settings/*` | Full-screen `1048px` centered split view (`328px` sidebar + `720px` content) with search (`SettingsSearch`), 11 root tabs (`providers`, `models`, `extensions`, `projects`, `workspaces`, `general`, `appearance`, `notifications`, `shortcuts`, `experimental`, `about`), plus nested `ProjectSettings` (`general`, `workspaces`, `extensions`). |
| **Dockable Workstation Panels** | `packages/gui-plugins/src/*` | `terminal` (`ghostty-web` PTY + quote-to-composer), `file` (code viewer via `@pierre/highlights`, `@pierre/trees`, artifact preview, find bar, line comments), `review` (git diff review), `browser` (embedded Chromium/CDP pane with address bar, navigation, overlay comments, diagnostics), `details`, `debug`, `context`, `ssh`, `wsl`, `pairing`, `updater`, `microsoft-office`. |
| **Server Connect & Command Palettes** | `src/servers/connect/screen.tsx`, `src/home/start/command-palette.tsx`, `src/shell/commands/*` | `ConnectServerScreen`, `HomeCommandPalette`, `DialogCommandSearch`, `DialogSessionSearch`, `DialogNewSessionLocation`, `WorkspacePickerDialog`. |

---

## 3. Companion & Logo Destruction Investigation (`packages/app/src/new-session/`)

The interactive companion ("lodger") and logo destruction mechanic are implemented across six tightly coordinated modules in `packages/app/src/new-session/`:

1. **`wordmark-machine.ts` (Pure State Machine):**
   - States: `board` (static story mode), `hidden` (lodger tucked in final `"e"` counter), `drag` (pulling lodger out on stretchy neck), `snap` (released before `LODGER_POP = 26` logo units), `show` (pop-out chain reaction revealing 3D pin board), `idle` (lodger perched beside board at `HOME = 276, GROUND = 36`), `hop` (tap `< 4` units), `carry` (dragging lodger around screen, detects `inHole` and `over` composer), `game` (Brick Breaker active with `ballStage: "active" | "returning" | "landed"`), `return` (hopping back to perch), `pack` (reeling all pins back into `"e"`).
   - Effect: `{ type: "focus.composer" }` emitted on `game.done` when exiting `game`.
2. **`wordmark.tsx` (`NewSessionWordmark` & `WordmarkLodger`):**
   - Renders inside `264×42` SVG `viewBox` (`LETTERS` array of 9 glyphs `C O D E F O R G E`), plus `wordmark-shimmer` `<Logo />` overlay, SVG `<line ref={neck}>`, 3D starter `<g ref={pin}>`, `<g ref={critter}>` (12×10 rounded rect body + blinking/tracking eyes), and `data-slot="wordmark-lodger-grip"` hit target.
   - **Stage 1 (Idle/Hidden):** Pointer proximity (`c.near`) peeks eyes out of `"e"` (`REST = { x: 252, y: 21 }`) and tracks gaze (`lookX`, `lookY`) with randomized blink timers.
   - **Stage 2 (Grab/Pull):** `onGrab` captures pointer on `grip`. Dragging stretches `neck` from `HOLE` (`252, 15`), pulls out the corner starter pin (`PIN_SLOT = { x: 256.5, y: 10.5 }`), tilts/squashes `critter`, and displaces letter 8 (`poses[8]`). Exceeding `LODGER_POP` (`26`) or `SLIP` (`60`) transitions to `show` and mounts `NewSessionPinBoard`.
   - **Stage 3 (Carry & Drop):** From `idle` (`HOME = 276, GROUND = 36`), dragging `lodger` over `[data-component="composer"]` curls `critter` into a ball (`c.ball → 0.85`) and triggers `[data-lodger-over]` composer compression (`wordmark.css`). Dragging back near `HOLE` (`dist < 9`) triggers `pack`, reeling all pins back into the flat wordmark.
   - Exposes `LodgerBall` API (`radius`, `at`, `place`, `blink`, `done`) for Brick Breaker physics.
3. **`pin-board.tsx`, `pin-board-machine.ts`, `pin-quads.ts` (3D Pin Wall & Destruction Physics):**
   - Renders an `88×14` grid of extruded 3D pins across two `<canvas>` layers (`back` behind composer, `front` for popped pins) using `createQuads` (WebGL2 instanced quad renderer with automatic 2D canvas path-batched fallback).
   - Supports pointer tilt (`tilt.x`, `tilt.y`), hover sink spring (`p.zv`), click/drag knockouts (`knock`) that launch pins with gravity (`2400 * dt`), spin (`p.spin`), bounce restitution (`0.34`), and physical piling on top of the composer (`piles.top`) and panel floor (`piles.floor`) before auto-reassembling (`shouldReassemble`).
   - In `game` mode (`play()`), pins become bricks; `collide()` carves circular blasts around ball impacts, launching bricks toward the viewer and off-screen (`phase = "out"`). On `restore()`, lost bricks fly up from below in a column sweep.
   - **Discrepancy Found:** `GRID` in `pin-board.tsx` (lines 20–36) still contains the `"OPENFORGE"` 88×14 bitmap (`2` = `"open"`, `3` = `"forge"`), while `wordmark.tsx` and `<Logo />` render `"CODEFORGE"`. We will update `GRID` to match the exact 9-letter `CODEFORGE` geometry (or ensure exact alignment) while keeping all 88×14 coordinates, pin physics, and WebGL2/2D rendering intact.
4. **`brick-breaker.tsx` & `brick-breaker-machine.ts` (Stage 4–5 Destruction & Victory):**
   - Dropping the curled lodger on `[data-component="composer"]` shrinks the composer box into the paddle (`enter`), spawns HUD walls aligned to the wordmark edges, score readout, and spare life bars (`BRICK_BREAKER_LIVES = 3`).
   - Mouse/trackpad and Arrow/Spacebar input steer and serve the `LodgerBall` to smash all wordmark pins; supports sub-stepped collision, paddle angle deflection, squash/stretch along velocity angle, and clean morph back into the composer (`exit`) when cleared (`win`), lost (`lose`), or escaped (`quit` via Escape).
5. **`pin-sound.ts`:** Synthesized Web Audio sound effects (`knock`, `brick`, `paddle`, `bounce`, `slot`, `sweep`) gated by `settings.sounds.interfaceEnabled`.
6. **Reduced Motion & Cleanup:** Respects `prefersReducedMotion()` (skips continuous RAF animations, snaps transitions cleanly) and cleans up all RAFs, ResizeObservers, MutationObservers, MediaQueryListeners, and PointerListeners on unmount.

---

## 4. Backend Dependency Map

Frontend components never call backend internals directly; all communication flows through strict context/SDK boundaries:
- **Server Registry & Discovery:** `ServersProvider` (`src/runtime/server/registry.tsx`) manages local sidecar, HTTP, and plugin servers (`ServerConnection.Any`).
- **Typed API & SSE Event Stream:** `useServerSDK()` (`src/runtime/server/client.tsx`) wraps `@opencode/client/promise` (`OpenCode.make`) with `withMediaRefs` and `createClientConnection` (16ms batched SSE flush, auto-reconnect, Basic auth).
- **Reactive Sync Store:** `useGlobal()` (`src/runtime/server/runtime.tsx`) and `useData()` (`src/runtime/server/current.tsx`) synchronize sessions, messages, parts, permissions, questions, VCS info, MCP status, skills, and project lists.
- **LLM Providers & Credentials:** `serverSdk.api.integration`, `serverSdk.api.credential`, `useProviders()`, `useIntegrations()`, `useModels()` (`src/providers/*`).
- **Local Models & Model Library:** `serverSdk.api.localModel` (`list`, `runtimeStatus`, `load`, `unload`, `remove`, `relink`, import) and `serverSdk.api.modelLibrary` (`listDownloads`, catalog, storage) in `src/settings/models/*`.
- **Agent Execution & Streaming:** `SessionModel` (`src/session/model.ts`), `createTimelineController` (`src/session/timeline/controller.ts`), `ComposerModel` (`src/composer/model.ts`), `DockPrompt` (permission/question replies).
- **Plugins, Terminal, Browser, File System:** `PluginRoot` / `PluginAttachment` (`src/runtime/plugin/*`) + `@opencode/plugin/gui` bridge `packages/gui-plugins` (`terminal` PTY, `browser` CDP/WebContentsView, `file` FS read/watch/comments, `review` git diffs).
- **Persistence:** `persisted()` (`src/runtime/persistence/storage.ts`) with Effect `Schema` validation backed by platform storage (IPC in desktop, `localStorage` in web).

---

## 5. Identified UI/UX Problems & Modernization Opportunities

1. **Broken/Unresolved Tokens in Newer Features:**
   - `local-models.tsx`, `model-library.tsx`, `discover.tsx`, `downloads-view.tsx`, `my-models-view.tsx`, `storage-settings-view.tsx`, `external-local-providers.tsx`, and `NewSessionAgentReadiness` use undefined CSS variables/classes (`bg-v2-surface-panel`, `bg-v2-surface-layer-1`, `bg-v2-surface-elevation`, `border-v2-border-subtle`, `text-v2-text-text-prominent`) and raw Tailwind colors (`bg-blue-500/10`, `text-emerald-400`), causing broken borders/backgrounds and jarring visual mismatches against the core design system.
2. **Native Browser Dialogs & Brand Leakage:**
   - `local-models.tsx` calls `window.alert()` and `window.confirm()` instead of `Dialog`/`showToast`, and still says `"OpenForge"` instead of `"CodeForge"`. `model-library.tsx` also uses `"OpenForge"` and `animate-pulse`.
   - `pin-board.tsx` `GRID` renders `OPENFORGE` pins behind a `CODEFORGE` flat wordmark.
3. **Neutral Default Aesthetic Lacks Signature Workstation Identity:**
   - Default `oc-2` dark mode uses flat `#161616` / `#080808` greys and generic `#3b5cf6` blue accents; hierarchy between deep shell, workspace panels, elevated surfaces, and interactive controls feels flat rather than crisp Linear/Cursor/Raycast precision.
4. **Shell & Header Clarity:**
   - Workspace identification, current active model/provider summary, and quick actions (command palette, terminal toggle, side panel toggle, settings) are scattered or hidden depending on horizontal vs. vertical tab mode.
   - Sidebar navigation can feel dense without clean grouping, compact icon mode / collapsed rail affordances, and clear active state indicators.
5. **Agent Execution & Composer Polish:**
   - `NewSessionAgentReadiness` sits below the location bar as a plain bordered box with raw `<code>` hints; it should feel integrated, crisp, and keyboard-first.
   - Timeline tool groups, reasoning blocks, streaming indicators, code block headers/copy/collapse, and composer focus states can be elevated to a sharper, calmer developer-grade hierarchy.
6. **Settings & Provider/Model/Extension Pages:**
   - Settings tabs (`providers`, `models`, `extensions`, `general`, etc.) mix two visual languages: native `SettingsList`/`SettingsRow` CSS in older pages vs. ad-hoc Tailwind utility divs in newer local-model/library pages.
7. **Panel & Surface Cohesion:**
   - `terminal`, `browser`, `file`, and `review` panels live inside `PaneTabs` / `SideRegion` / `#bottom-panel` and share `packages/ui` primitives—upgrading the shared design tokens, tab headers, surface layering, and micro-interactions upgrades all of them coherently without breaking plugin boundaries.

---

## 6. Proposed New Design Identity & Implementation Phases

### Visual Direction ("CodeForge Obsidian" — Mapped onto Canonical `--v2-*` Tokens & Default `oc-2` Theme)
To preserve 100% compatibility with all 36 bundled themes, `token-integrity.test.ts`, and `accessibility-responsive-refinement.test.ts`, we will express the new design identity **through the canonical `--v2-*` token system + a centralized motion/elevation/dimension token layer**:
- **Dark Default (`oc-2` dark):**
  - Deep Frame (`--v2-background-bg-deep`): `#090B10`
  - Primary Surface (`--v2-background-bg-base`): `#0E1118`
  - Layer 01 / Elevated (`--v2-background-bg-layer-01`): `#141923`
  - Layer 02 / Interactive (`--v2-background-bg-layer-02`): `#1A2230`
  - Layer 03 / Selected (`--v2-background-bg-layer-03`): `#222B3C`
  - Borders (`--v2-border-border-muted` / `base` / `strong`): crisp `#252D3A`-calibrated slate hairlines
  - Text (`--v2-text-text-base` / `muted` / `faint`): `#F0F2F6` / `#929AAA` / `#667085` (verified >= 4.5:1 AA contrast!)
  - Primary Accent (`--v2-background-bg-accent` / `--v2-text-text-accent` / `--v2-border-border-focus`): `#8B5CF6` / `#A78BFA` (Violet Precision)
- **Light Default (`oc-2` light):** Crisp `#F8FAFC` / `#FFFFFF` / `#F1F5F9` slate-tinted surfaces with `#6D28D9` / `#7C3AED` violet accents and WCAG AA contrast.
- **All 35 other themes** continue to work seamlessly because components strictly consume semantic `--v2-*` tokens.

### Phased Execution Plan
- **Phase 1 — Design System & Tokens:** Update `oc-2.json`, `packages/ui/src/styles/tokens/theme.css`, `colors.css`, and centralize spacing/motion/radius/dimension tokens in `packages/ui/src/styles/tokens/`. Run `token-integrity.test.ts` & `check-greys.ts`.
- **Phase 2 — Application Shell, Sidebar, Header & Home:** Refine `Shell` (`shell.tsx`), `Titlebar` / vertical sidebar (`titlebar.tsx`, `tab-nav.css`, `sidebar-organized.tsx`, `sidebar-customized.tsx`), `Home` (`home/route.tsx`, `home/projects/*`, `home/sessions/*`), and `ConnectServerScreen`. Add compact icon-rail/collapse polish and clean workspace header.
- **Phase 3 — Agent Timeline, Composer & Code Presentation:** Elevate `MessageTimeline`, `SessionTitleHeader`, `BasicTool` / `WorkflowCard` / `SessionProgressIndicatorV2`, `Markdown` / code blocks, `Composer` / `ComposerEditor`, and `NewSessionView` (`NewSessionAgentReadiness`, `NewSessionLocation`, `NewSessionTips`).
- **Phase 4 — Providers, Local Models, Skills, MCP & Settings:** Unify `SettingsScreen`, `SettingsProviders`, `DialogConnectProvider`, `SettingsModels`, `LocalModelsSection` (replace `alert`/`confirm` with `Dialog`/`showToast`, fix broken `--v2-surface-*` tokens & brand copy), `ModelLibrarySection` + subviews, `SettingsExtensions`, `DialogMcp`, and `SettingsAbout`.
- **Phase 5 — Companion & Logo Destruction Preservation + Polish:** Align `pin-board.tsx` `GRID` to `CODEFORGE` (matching `wordmark.tsx` & `Logo`), verify all 5 stages (Idle → Grab → Pin-Board Pop → Brick Breaker Destruction → Victory/Reassemble), reduced-motion behavior, pointer cleanup, and subtle visual polish.
- **Phase 6 — Workstation Panels (Terminal, Browser, File Explorer, Review):** Refine `PaneTabs`, `SideRegion`, `#bottom-panel`, `terminal/panel.tsx`, `browser/panel.tsx`, `file/view.tsx`, `review/panel.tsx` styling and surface tokens while preserving all plugin APIs.
- **Phase 7 — Validation & Final Report:** Run `bun run lint`, `bun run typecheck`, package unit tests (`packages/ui`, `packages/session-ui`, `packages/app`), `vite build`, and produce `OPENFORGE_UIUX_REDESIGN_REPORT.md`.

