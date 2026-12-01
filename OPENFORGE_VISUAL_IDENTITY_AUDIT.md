# OPENFORGE / CODEFORGE — VISUAL IDENTITY, ILLUSTRATION, ICONOGRAPHY & MOTION AUDIT

> **Audit Scope:** Second-stage visual identity & motion art-direction audit across `packages/ui`, `packages/session-ui`, `packages/app`, and `packages/gui-plugins` following the Stage-1 layout/token redesign (`oc-2` Obsidian + Violet system).

---

## 1. Existing Brand Assets & Logo Inventory

| Component / File | Role & Rendering | Assessment |
| :--- | :--- | :--- |
| [packages/ui/src/components/logo.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/ui/src/components/logo.tsx) | Exports `Mark` (`16×20` two-tone geometric `C`), `Splash` (`80×100` large emblem), and `Logo` (`264×42` full geometric wordmark `CODEFORGE`). | Uses legacy `--icon-base` / `--icon-strong-base` / `--icon-weak-base` aliases instead of full `--v2-*` light/dark/monochrome/accent versatility. Lacks dedicated monochrome, dark/light-background variants, compact app emblem frame, or branded loading indicator (`BrandLoader`). |
| [packages/ui/src/typography/wordmark/wordmark.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/ui/src/typography/wordmark/wordmark.tsx) | `Wordmark` SVG (`264×42`) with `fade`, `muted`, and `outline` (stroke-draw `pathLength={1}`) props. | Solid geometric construction; can power subtle stroke-reveal brand moments cleanly without changing viewBox proportions. |
| [packages/app/src/settings/about/animated-wordmark.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/about/animated-wordmark.tsx) | Scramble-settles `"codeforge"` glyphs when hovered/active using `prefersReducedMotion()`. | Good lightweight reveal; aligns with `codeforge` identity. |
| [packages/app/src/new-session/wordmark.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/new-session/wordmark.tsx), [pin-board.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/new-session/pin-board.tsx), [brick-breaker.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/new-session/brick-breaker.tsx) | Hero `264×42` wordmark housing the interactive `"lodger"` companion in `"e"`, expandable into the `88×14` 3D `CODEFORGE` pin board (`WebGL2` / `Canvas2D`) and Brick Breaker destruction/victory game. | Preserved and must remain 100% intact. Can be subtly enhanced around idle micro-personality (gentle curiosity tilt/sparkle) and surrounding atmospheric canvas framing without blocking clicks/drags or brick-breaker bounds. |

---

## 2. Screen-by-Screen Visual & Illustration Gap Audit

| Screen / View | Source File | Current Visual State | Identified Visual & Motion Opportunities |
| :--- | :--- | :--- | :--- |
| **Welcome / New Conversation** | [new-session/view.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/new-session/view.tsx) | Large centered interactive `Wordmark` + composer + workspace selector pill + top-right `OCIE Ready` button over a uniform `--v2-background-bg-base` surface. | Background looks flat/boxy; adding subtle radial ambient lighting + hairline blueprint grid + restrained peripheral technical corner doodles (circuit traces, coordinate crosshair, bracket nodes) elevates first-impression craft **without touching the wordmark/composer playfield**. Empty no-project state lacks helpful visual framing. |
| **Home / Session History Empty State** | [home/sessions/view.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/home/sessions/view.tsx) (`HomeSessionsEmpty`) | Text-only centered heading + description + `New session` button. | Missing bespoke technical illustration (`AgentWorkspaceIllustration`) showing orchestrated timelines/nodes + subtle ambient card depth + entrance motion. |
| **Providers Settings Empty State** | [settings/providers/providers.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/providers/providers.tsx) | Single-line `.settings-provider-empty` text string when zero providers are connected. | Needs a dedicated `CloudProvidersIllustration` empty state (interconnected endpoint/API node topology) inside a crisp surface header above Popular Providers so first-run setup feels guided. |
| **Local Models Empty State** | [settings/models/local-models.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/models/local-models.tsx) & [my-models-view.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/models/model-library/my-models-view.tsx) | Small `w-10 h-10` circle with a single `<Icon name="brain">` or plain bordered message box. | Needs a custom `LocalModelArchitectureIllustration` depicting quantized weight blocks, tensor layers, and local hardware execution with subtle violet node accents. |
| **Model Library Downloads & Discover Empty** | [downloads-view.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/models/model-library/downloads-view.tsx), [discover.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/models/model-library/discover.tsx) | Bare `chevron-down` / `magnifying-glass` icon placeholder. | Replace generic icons with crisp custom vector line-art (`ModelDownloadStreamIllustration` / `ModelSearchEmptyIllustration`). |
| **Skills & MCP Settings Empty States** | [settings/providers/extensions.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/settings/providers/extensions.tsx) | Notice: `<SettingsList>` renders `<For each={mcps()}>` and `<For each={skills()}>` with **no empty fallback** at all — when 0 MCPs or 0 Skills exist, an empty padded bar renders! | Add dedicated beautiful empty states with `McpTopologyIllustration` (interconnected protocol nodes) and `SkillsModularIllustration` (snap-fit modular blocks + real `Add skills` action link) while preserving full rows when populated. |
| **Workspace Panel Launcher (`New Tab`)** | [runtime/plugin/side-region.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/runtime/plugin/side-region.tsx) (`Launchers`) | Plain vertical list of `41px` rows with zero framing header or identity context. | Add a compact technical header/doodle accent above the launcher rows + subtle staggered hover lift and icon accent highlight. |
| **Browser Onboarding / Empty State** | [packages/gui-plugins/src/browser/panel.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/gui-plugins/src/browser/panel.tsx) | Plain centered `outline-globe` icon + 2 text lines (`home.title`, `home.description`). | Upgrade with a bespoke `BrowserViewportIllustration` (minimal wireframe viewport + DOM inspect nodes + technical corner crosshairs) matching the workstation style. |
| **Terminal Failure / Loading State** | [packages/gui-plugins/src/terminal/panel.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/gui-plugins/src/terminal/panel.tsx) | Plain text loading & un-illustrated failure container. | Add branded `TerminalShellIllustration` / `BrandLoader` while loading or retrying. |
| **Server Connect Screen** | [packages/app/src/servers/connect/screen.tsx](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/app/src/servers/connect/screen.tsx) | Centered card over solid `--v2-background-bg-deep`. | Subtle radial violet ambience + fine geometric grid backdrop + crisp `Mark` / `CodeForgeEmblem` framing. |

---

## 3. Iconography Audit

- **Installed Icon Library:** `@opencode/ui/icon` renders a unified SVG `<symbol>` sprite built from `packages/ui/src/icons/catalog.ts` and `new-icons.ts` (`stroke="currentColor"`, `16px` `small` / `20px` `normal` / `24px` `large`, RTL directional mirroring in `icon.css`).
- **Observed Inconsistencies:**
  - `model-library.tsx` used raw `text-blue-400` (`cube`) earlier and `discover.tsx` / `downloads-view.tsx` still rely on `chevron-down` rotated `180deg` (`rotate-180`) as a makeshift download/upload glyph.
  - `extensions.tsx` renders an empty iconless list when MCP servers are empty, and mixes row densities.
  - Several settings tabs and empty states show bare generic icons (`folder`, `globe`) without visual hierarchy or hover state choreography.
- **Strategy:** Keep `@opencode/ui/icon` as the single UI icon primitive (zero emoji UI icons, consistent `currentColor` stroke weight), supply semantic feature illustrations (`1.25px–1.5px` unified geometric line art), and keep feature icons aligned across sidebar, workspace panels, and settings.

---

## 4. Typography, Backgrounds, & Surface Depth Audit

- **Typography Hierarchy:** Section headings in settings/empty states sometimes share the same `13px` weight as body rows; secondary metadata timestamps/paths benefit from tabular numerals (`tabular-nums`) and clearer contrast separation (`--v2-text-text-base` vs `--v2-text-text-muted` / `--v2-text-text-faint`) paired with monospace (`IBM Plex Mono`) technical badges.
- **Background Treatment:** Main canvases (`new-session`, `home`, `server-connect`, empty states) look overly flat. Introducing subtle `1px` architectural grid patterns (`rgba(..., 0.03)`), ultra-soft radial violet ambient vignette (`color-mix(in srgb, var(--v2-background-bg-accent) 7%, transparent)`), and technical corner registration marks gives immediate depth without reducing legibility or causing distraction behind terminal/code blocks.

---

## 5. Motion & Micro-Interaction Audit

- **Existing Primitives (`packages/ui/src/motion/`):** Solid foundation already exists (`Spring` harmonic solver in `spring.ts`, `springStyle` & `slidingHighlight` in `solid.ts`, `frameLoop`, `waapi.ts`, and `prefersReducedMotion()` + `data-motion="reduce"` synchronization in `reduced.ts`), alongside CSS tokens in `tokens/motion.css`.
- **Underutilized Motion Surfaces:**
  - Interactive buttons (`button.css`) lack tactile micro-press scale (`active:scale-[0.98]`) and smooth surface/shadow interpolation; switches (`switch.css`) and tabs lack crisp eased state transitions using centralized tokens.
  - Settings panels and tab contents swap abruptly without subtle fade/slide entrance transitions (`@keyframes cf-panel-enter`).
  - Illustrations & decorative SVG nodes are static — adding gentle GPU-composited (`opacity` / `transform` / `stroke-dashoffset`) node-pulse and stagger reveal effects brings empty states and onboarding to life while honoring `@media (prefers-reduced-motion: reduce)` and `:root[data-motion="reduce"]`.
  - Branded startup/loading indicator (`BrandLoader`) can animate geometric `C`-block assembly instead of generic spinners in branded surfaces.
  - Companion (`wordmark.tsx`) works well and must remain untouched in its state machine/physics/destruction APIs; only safe cosmetic refinement (e.g. subtle entrance fade/glow harmony) will be verified without altering pointer hitboxes or brick-breaker gameplay.

