import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { dict } from "@opencode/ui/i18n/en"
import en from "@/runtime/i18n/en"
import { settingsSearchIndex, type SettingsSearchServer } from "./search-index"
import { rankSettings } from "./search-results"
import { clientSettings, serverSettings } from "./search-catalog"

const strings = new Map(Object.entries({ ...dict, ...en }))
const translate = (key: string) => strings.get(key) ?? key

const project = { id: "proj_codeforge", name: "CodeForge", worktree: "/projects/codeforge" }
const servers: SettingsSearchServer[] = [{ key: "local", name: "Local Server", connected: true, projects: [project] }]

function createTestIndex() {
  return settingsSearchIndex({
    servers,
    selected: "local",
    desktop: true,
    browser: true,
    mobile: true,
    translate,
  })
}

describe("Phase 8.5: Settings & Configuration Modernization Audit", () => {
  describe("AUDIT 1 — Form Accessibility & Switch Accessible Names", () => {
    test("general.tsx source assigns explicit accessible aria-label to all configuration switches", () => {
      const generalSource = readFileSync(join(import.meta.dir, "general/general.tsx"), "utf8")

      // Extract all <Switch> blocks in general.tsx
      const switchBlocks = generalSource.match(/<Switch[\s\S]*?\/>/g) ?? []
      expect(switchBlocks.length).toBeGreaterThan(0)

      switchBlocks.forEach((block) => {
        expect(block).toMatch(/aria-label=/)
      })
    })

    test("notifications.tsx source assigns accessible names (aria-label or label children) to all switches", () => {
      const notificationsSource = readFileSync(join(import.meta.dir, "notifications/notifications.tsx"), "utf8")
      const switchBlocks = notificationsSource.match(/<Switch\b[\s\S]*?(?:\/>|<\/Switch>)/g) ?? []
      expect(switchBlocks.length).toBe(5)

      switchBlocks.forEach((block) => {
        const hasAriaLabel = /aria-label=/.test(block)
        const hasLabelChild = /hideLabel[\s\S]*?>[\s\S]*?\{language\.t/.test(block)
        expect(hasAriaLabel || hasLabelChild).toBe(true)
      })
    })

    test("experimental.tsx source assigns accessible names to all experimental toggle switches", () => {
      const experimentalSource = readFileSync(join(import.meta.dir, "experimental/experimental.tsx"), "utf8")
      const switchBlocks = experimentalSource.match(/<Switch\b[\s\S]*?(?:\/>|<\/Switch>)/g) ?? []
      expect(switchBlocks.length).toBe(4)

      switchBlocks.forEach((block) => {
        const hasAriaLabel = /aria-label=/.test(block)
        const hasLabelChild = /hideLabel[\s\S]*?>[\s\S]*?\{language\.t/.test(block)
        expect(hasAriaLabel || hasLabelChild).toBe(true)
      })
    })
  })

  describe("AUDIT 2 — Design Token Integrity in Settings CSS", () => {
    test("settings.css does not contain uncanonical legacy v1 text tokens", () => {
      const css = readFileSync(join(import.meta.dir, "settings.css"), "utf8")
      expect(css).not.toContain("var(--text-strong)")
      expect(css).not.toContain("var(--background-base)")
      expect(css).not.toContain("var(--color-background-")
    })

    test("project.css does not contain uncanonical legacy v1 text tokens", () => {
      const css = readFileSync(join(import.meta.dir, "workspaces/project.css"), "utf8")
      expect(css).not.toContain("var(--text-strong)")
      expect(css).not.toContain("var(--background-base)")
    })

    test("settings.css uses canonical v2 design tokens for elevation and surfaces", () => {
      const css = readFileSync(join(import.meta.dir, "settings.css"), "utf8")
      expect(css).toContain("var(--v2-background-bg-base)")
      expect(css).toContain("var(--v2-elevation-raised)")
      expect(css).toContain("var(--v2-border-border-focus)")
    })
  })

  describe("AUDIT 3 — Settings Search Discoverability & Keyword Matching", () => {
    test("matches 'llm' and 'ai' queries to Providers and Models", () => {
      const index = createTestIndex()
      const llmMatches = rankSettings("llm", index)
      expect(llmMatches.length).toBeGreaterThanOrEqual(2)
      const tabs = llmMatches.map((m) => m.view.tab)
      expect(tabs).toContain("providers")
      expect(tabs).toContain("models")

      const aiMatches = rankSettings("ai", index)
      expect(aiMatches.map((m) => m.view.tab)).toContain("providers")
    })

    test("matches 'shortcut' and 'shortcuts' queries to Keyboard Shortcuts", () => {
      const index = createTestIndex()
      const matchesSingular = rankSettings("shortcut", index)
      expect(matchesSingular.length).toBeGreaterThan(0)
      expect(matchesSingular[0].view.tab).toBe("shortcuts")

      const matchesPlural = rankSettings("shortcuts", index)
      expect(matchesPlural.length).toBeGreaterThan(0)
      expect(matchesPlural[0].view.tab).toBe("shortcuts")
    })

    test("matches 'token' query to providers and models", () => {
      const index = createTestIndex()
      const matches = rankSettings("token", index)
      expect(matches.length).toBeGreaterThanOrEqual(1)
      const tabs = matches.map((m) => m.view.tab)
      expect(tabs.some((t) => t === "providers" || t === "models")).toBe(true)
    })

    test("matches 'font' and 'dark mode' reliably", () => {
      const index = createTestIndex()
      const fontMatches = rankSettings("font", index)
      expect(fontMatches.length).toBeGreaterThanOrEqual(3)

      const darkModeMatches = rankSettings("dark mode", index)
      expect(darkModeMatches.length).toBeGreaterThan(0)
      expect(darkModeMatches[0].view.target).toBe("settings-color-scheme")
    })
  })

  describe("AUDIT 4 — Sensitive Settings & Secrets Safety Invariant", () => {
    test("search catalog excludes sensitive values, tokens, or credentials", () => {
      const index = createTestIndex()

      index.forEach((item) => {
        // Assert no item titles or descriptions contain sensitive API key patterns
        expect(item.title).not.toMatch(/sk-[a-zA-Z0-9]{20,}/)
        expect(item.description).not.toMatch(/sk-[a-zA-Z0-9]{20,}/)
        expect(item.keywords).not.toMatch(/sk-[a-zA-Z0-9]{20,}/)
        expect(item.title).not.toMatch(/ghp_[a-zA-Z0-9]{20,}/)
        expect(item.keywords).not.toContain("password")
      })
    })

    test("clientSettings and serverSettings catalogs have static keys and localized labels only", () => {
      clientSettings.forEach((entry) => {
        expect(entry.tab).toBeDefined()
        expect(entry.label).toBeDefined()
        expect(typeof entry.label).toBe("string")
      })

      serverSettings.forEach((entry) => {
        expect(entry.tab).toBeDefined()
        expect(entry.label).toBeDefined()
        expect(typeof entry.label).toBe("string")
      })
    })
  })

  describe("AUDIT 5 — Navigation Structure & Accessibility", () => {
    test("settings navigation defines back button with focus-visible styling", () => {
      const navSource = readFileSync(join(import.meta.dir, "navigation.tsx"), "utf8")
      expect(navSource).toContain("settings-back")
      expect(navSource).toContain("backLabel")

      const css = readFileSync(join(import.meta.dir, "settings.css"), "utf8")
      expect(css).toMatch(/\.settings-back:focus-visible/)
      expect(css).toContain("var(--v2-border-border-focus)")
    })

    test("settings screen uses -1 tabIndex for keyboard focus handling without natural tab stops", () => {
      const shellSource = readFileSync(join(import.meta.dir, "shell.tsx"), "utf8")
      expect(shellSource).toContain('data-testid="settings-screen"')
      expect(shellSource).toContain("tabIndex={-1}")
    })
  })
})
