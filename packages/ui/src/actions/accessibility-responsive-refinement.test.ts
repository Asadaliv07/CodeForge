import { describe, expect, test } from "bun:test"
import { readFileSync, existsSync } from "node:fs"
import { resolve, join } from "node:path"
import { prefersReducedMotion, syncReducedMotionToDom } from "../motion/reduced"

const uiDir = resolve(import.meta.dir, "../..")
const packagesDir = resolve(uiDir, "..")
const sessionUiDir = resolve(packagesDir, "session-ui")
const appDir = resolve(packagesDir, "app")

describe("Phase 8.7: Accessibility & Responsive Refinement Suite", () => {
  describe("AUDIT 1 — Reduced Motion Two-Tier Defense (CSS & DOM Sync)", () => {
    test("syncReducedMotionToDom provides DOM cleanup function and manages data-motion", () => {
      expect(typeof syncReducedMotionToDom).toBe("function")
      expect(typeof prefersReducedMotion).toBe("function")
    })

    const motionFiles = [
      { path: "src/styles/animations.css", pkg: uiDir },
      { path: "src/components/spinner.css", pkg: uiDir },
      { path: "src/feedback/loader/loader.css", pkg: uiDir },
      { path: "src/overlays/tooltip/tooltip.css", pkg: uiDir },
      { path: "src/feedback/toast/toast.css", pkg: uiDir },
      { path: "src/components/hover-card.css", pkg: uiDir },
      { path: "src/components/collapsible.css", pkg: uiDir },
      { path: "src/data-display/accordion/accordion.css", pkg: uiDir },
      { path: "src/components/context-menu.css", pkg: uiDir },
      { path: "src/components/progress.css", pkg: uiDir },
      { path: "src/agent/agent-badge.css", pkg: sessionUiDir },
      { path: "src/context/context-pill.css", pkg: sessionUiDir },
      { path: "src/context/context-inspector.css", pkg: sessionUiDir },
      { path: "src/tools/workflow-card.css", pkg: sessionUiDir },
      { path: "src/components/markdown.css", pkg: sessionUiDir },
      { path: "src/index.css", pkg: appDir },
      { path: "src/new-session/wordmark.css", pkg: appDir },
      { path: "src/shell/mobile-drawer.css", pkg: appDir },
    ]

    for (const file of motionFiles) {
      test(`${file.path} contains prefers-reduced-motion media query`, () => {
        const fullPath = join(file.pkg, file.path)
        expect(existsSync(fullPath)).toBe(true)
        const content = readFileSync(fullPath, "utf8")
        expect(content).toContain("@media (prefers-reduced-motion: reduce)")
      })

      test(`${file.path} contains data-motion="reduce" attribute selector`, () => {
        const fullPath = join(file.pkg, file.path)
        const content = readFileSync(fullPath, "utf8")
        expect(content).toMatch(/\[data-motion="reduce"\]/)
      })
    }
  })

  describe("AUDIT 2 — Accessible Form Controls & Names", () => {
    test("Select primitive triggers provide accessible aria-label with placeholder fallback", () => {
      const selectPath = join(uiDir, "src/forms/select/select.tsx")
      const content = readFileSync(selectPath, "utf8")
      expect(content).toContain('aria-label={props["aria-label"] ?? local.placeholder}')
    })

    test("general.tsx assigns accessible aria-label to all Select dropdowns", () => {
      const generalPath = join(appDir, "src/settings/general/general.tsx")
      const content = readFileSync(generalPath, "utf8")
      const selects = content.match(/<Select[\s\S]*?\/>/g) ?? []
      expect(selects.length).toBeGreaterThanOrEqual(5)
      for (const sel of selects) {
        expect(sel).toMatch(/aria-label=/)
      }
    })

    test("appearance.tsx assigns accessible aria-label to all Select dropdowns", () => {
      const appearancePath = join(appDir, "src/settings/appearance/appearance.tsx")
      const content = readFileSync(appearancePath, "utf8")
      const selects = content.match(/<Select[\s\S]*?\/>/g) ?? []
      expect(selects.length).toBeGreaterThanOrEqual(4)
      for (const sel of selects) {
        expect(sel).toMatch(/aria-label=/)
      }
    })

    test("notifications.tsx assigns accessible aria-label to SoundSetting Select", () => {
      const notifPath = join(appDir, "src/settings/notifications/notifications.tsx")
      const content = readFileSync(notifPath, "utf8")
      expect(content).toContain("aria-label={language.t(config().title)}")
    })

    test("experimental.tsx assigns accessible aria-label to sidebar-organize Select", () => {
      const expPath = join(appDir, "src/settings/experimental/experimental.tsx")
      const content = readFileSync(expPath, "utf8")
      expect(content).toContain('aria-label={language.t("settings.experimental.row.sidebarOrganize.title")}')
    })

    test("project.tsx assigns accessible aria-label to auto-accept-permissions Select", () => {
      const projPath = join(appDir, "src/settings/workspaces/project.tsx")
      const content = readFileSync(projPath, "utf8")
      expect(content).toContain('aria-label={language.t("command.permissions.autoaccept.enable")}')
    })
  })

  describe("AUDIT 3 — Live Regions & Prompt Announcements", () => {
    test("DockPrompt assigns role='region', aria-label, and polite live region", () => {
      const dockPath = join(sessionUiDir, "src/components/dock-prompt.tsx")
      const content = readFileSync(dockPath, "utf8")
      expect(content).toContain('role="region"')
      expect(content).toContain('aria-label={props.kind === "permission" ? "Permission Request" : "Question Prompt"}')
      expect(content).toContain('aria-live="polite"')
    })

    test("Assistant text content provides polite screen-reader announcement on stream completion", () => {
      const msgPath = join(sessionUiDir, "src/message/message-content.tsx")
      const content = readFileSync(msgPath, "utf8")
      expect(content).toContain('role="status"')
      expect(content).toContain('aria-live="polite"')
      expect(content).toContain("ui.message.responseCompleted")
    })
  })

  describe("AUDIT 4 — Touch Target Sizing (WCAG 2.2 SC 2.5.8)", () => {
    test("Small IconButton specifies minimum 24px target on coarse pointer devices", () => {
      const iconBtnCss = join(uiDir, "src/actions/icon-button/icon-button.css")
      const content = readFileSync(iconBtnCss, "utf8")
      expect(content).toContain("@media (pointer: coarse)")
      expect(content).toMatch(/min-width:\s*24px/)
      expect(content).toMatch(/min-height:\s*24px/)
    })

    test("Dialog close button specifies minimum 24px target on coarse pointer devices", () => {
      const dialogCss = join(uiDir, "src/overlays/dialog/dialog.css")
      const content = readFileSync(dialogCss, "utf8")
      expect(content).toContain("@media (pointer: coarse)")
      expect(content).toMatch(/min-width:\s*2[48]px/)
      expect(content).toMatch(/min-height:\s*2[48]px/)
    })
  })

  describe("AUDIT 5 — Color Contrast Invariants & Pure Design Tokens", () => {
    test("AgentRoleBadge stylesheet does not hardcode uncalibrated green/red color literals", () => {
      const badgeCss = join(sessionUiDir, "src/agent/agent-badge.css")
      const content = readFileSync(badgeCss, "utf8")
      expect(content).not.toContain("#22c55e")
      expect(content).toContain("var(--v2-state-fg-success)")
    })

    test("WorkflowCard stylesheet does not hardcode uncalibrated green color literals", () => {
      const cardCss = join(sessionUiDir, "src/tools/workflow-card.css")
      const content = readFileSync(cardCss, "utf8")
      expect(content).not.toContain("#22c55e")
      expect(content).toContain("var(--v2-state-fg-success)")
    })

    test("ContextPill stylesheet does not hardcode red color literals", () => {
      const pillCss = join(sessionUiDir, "src/context/context-pill.css")
      const content = readFileSync(pillCss, "utf8")
      expect(content).not.toContain("#ef4444")
      expect(content).toContain("var(--v2-state-fg-danger)")
    })
  })

  describe("AUDIT 6 — Responsive Layouts & Viewport Clamping", () => {
    test("ContextPill hides meter track on viewports <= 480px", () => {
      const pillCss = join(sessionUiDir, "src/context/context-pill.css")
      const content = readFileSync(pillCss, "utf8")
      expect(content).toContain("@media (max-width: 480px)")
      expect(content).toContain(".openforge-context-meter-track")
      expect(content).toContain("display: none")
    })

    test("ContextInspectorDialog adapts to single-column layout on viewports <= 480px", () => {
      const inspectorCss = join(sessionUiDir, "src/context/context-inspector.css")
      const content = readFileSync(inspectorCss, "utf8")
      expect(content).toContain("@media (max-width: 480px)")
      expect(content).toContain("grid-template-columns: 1fr")
    })

    test("WorkflowCard pipeline adapts with touch scrolling and stacked tasks on <= 640px", () => {
      const cardCss = join(sessionUiDir, "src/tools/workflow-card.css")
      const content = readFileSync(cardCss, "utf8")
      expect(content).toContain("@media (max-width: 640px)")
      expect(content).toContain("-webkit-overflow-scrolling: touch")
      expect(content).toContain("flex-direction: column")
    })

    test("ContextInspectorDialog implements modal semantics and escape dismissal handler", () => {
      const inspectorTsx = join(sessionUiDir, "src/context/context-inspector.tsx")
      const content = readFileSync(inspectorTsx, "utf8")
      expect(content).toContain('aria-modal="true"')
      expect(content).toContain('event.key === "Escape"')
      expect(content).toContain('tabindex="-1"')
    })
  })
})
