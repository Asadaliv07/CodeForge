import { describe, expect, test } from "bun:test"
import fs from "fs"
import path from "path"
import { contrastRatio, ensureContrast } from "./color"
import { resolveThemeVariant } from "./resolve"
import { resolveThemeV2, resolveThemeVariantV2 } from "./v2/resolve"
import type { DesktopTheme, HexColor } from "./types"

const themesDir = path.join(import.meta.dir, "themes")
const themeFiles = fs
  .readdirSync(themesDir)
  .filter((f) => f.endsWith(".json"))
  .sort()

describe("Theme System Integrity & Catalog Validation", () => {
  test("all 36 bundled themes exist and conform to schema", () => {
    expect(themeFiles.length).toBe(36)

    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      expect(theme.name).toBeTypeOf("string")
      expect(theme.name.length).toBeGreaterThan(0)
      expect(theme.id).toBeTypeOf("string")
      expect(/^[a-z0-9-]+$/.test(theme.id)).toBe(true)
      expect(theme.light).toBeTypeOf("object")
      expect(theme.dark).toBeTypeOf("object")
      expect(Boolean(theme.light.palette || theme.light.seeds)).toBe(true)
      expect(Boolean(theme.dark.palette || theme.dark.seeds)).toBe(true)
    }
  })

  test("all 36 themes compile cleanly without runtime errors in v1 and v2", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      expect(() => {
        resolveThemeV2(theme)
        resolveThemeVariant(theme.light, false)
        resolveThemeVariant(theme.dark, true)
      }).not.toThrow()
    }
  })

  test("all 36 themes provide consistent font-family tokens", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      const resolved = resolveThemeV2(theme)

      for (const mode of ["light", "dark"] as const) {
        const tokens = resolved[mode]
        expect(tokens["v2-font-family-sans"]).toBe("var(--font-family-sans)")
        expect(tokens["v2-font-family-code"]).toBe("var(--font-family-mono)")
      }
    }
  })
})

describe("WCAG 2.2 AA Color Contrast Compliance", () => {
  const resolveTokenRef = (tokens: Record<string, string>, val: string): string => {
    if (typeof val === "string" && val.startsWith("var(--")) {
      const inner = val.slice(6, -1)
      return resolveTokenRef(tokens, tokens[inner] ?? "")
    }
    return val
  }

  test("all 36 themes satisfy WCAG AA (>= 4.5:1) for base text in light and dark modes", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      const resolved = resolveThemeV2(theme)

      for (const mode of ["light", "dark"] as const) {
        const tokens = resolved[mode]
        const bg = resolveTokenRef(tokens, tokens["v2-background-bg-base"]) as HexColor
        const fg = resolveTokenRef(tokens, tokens["v2-text-text-base"]) as HexColor
        const ratio = contrastRatio(fg, bg)
        expect(ratio).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  test("all 36 themes satisfy WCAG AA (>= 4.5:1) for muted text in light mode", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      const tokens = resolveThemeV2(theme).light
      const bg = resolveTokenRef(tokens, tokens["v2-background-bg-base"]) as HexColor
      const fg = resolveTokenRef(tokens, tokens["v2-text-text-muted"]) as HexColor
      const ratio = contrastRatio(fg, bg)
      expect(ratio).toBeGreaterThanOrEqual(4.5)
    }
  })

  test("all 36 themes satisfy WCAG UI/Large threshold (>= 3.0:1) for muted text in dark mode", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      const tokens = resolveThemeV2(theme).dark
      const bg = resolveTokenRef(tokens, tokens["v2-background-bg-base"]) as HexColor
      const fg = resolveTokenRef(tokens, tokens["v2-text-text-muted"]) as HexColor
      const ratio = contrastRatio(fg, bg)
      expect(ratio).toBeGreaterThanOrEqual(3.0)
    }
  })

  test("v1 text-weak satisfies WCAG AA (>= 4.5:1) in all light themes", () => {
    for (const file of themeFiles) {
      const theme: DesktopTheme = JSON.parse(fs.readFileSync(path.join(themesDir, file), "utf8"))
      const v1 = resolveThemeVariant(theme.light, false)
      const bg = v1["background-base"]
      const weak = v1["text-weak"]

      if (weak && bg && weak.startsWith("#") && bg.startsWith("#")) {
        const ratio = contrastRatio(weak as HexColor, bg as HexColor)
        expect(ratio).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe("Custom Theme Compatibility & Fallback Guarantees", () => {
  const customPaletteTheme: DesktopTheme = {
    name: "Custom Dev Theme",
    id: "custom-dev",
    light: {
      palette: {
        neutral: "#ffffff",
        ink: "#111111",
        primary: "#0066cc",
        success: "#00aa44",
        warning: "#ee8800",
        error: "#dd2222",
        info: "#7733cc",
      },
    },
    dark: {
      palette: {
        neutral: "#121212",
        ink: "#eeeeee",
        primary: "#3399ff",
        success: "#33cc66",
        warning: "#ffaa33",
        error: "#ff4444",
        info: "#9955ee",
      },
    },
  }

  test("custom palette themes resolve with full token sets and accessible contrast", () => {
    const resolved = resolveThemeV2(customPaletteTheme)
    expect(resolved.light["v2-text-text-base"]).toBeDefined()
    expect(resolved.light["v2-font-family-code"]).toBe("var(--font-family-mono)")
    expect(resolved.dark["v2-font-family-code"]).toBe("var(--font-family-mono)")

    const lightBg = resolved.light["v2-grey-50"] as HexColor
    const lightText = resolved.light["v2-text-text-base"] as HexColor
    expect(contrastRatio(lightText, lightBg)).toBeGreaterThanOrEqual(4.5)
  })

  test("custom themes with low-contrast overrides are automatically elevated to WCAG AA", () => {
    const customWithLowContrast: DesktopTheme = {
      ...customPaletteTheme,
      light: {
        ...customPaletteTheme.light,
        overrides: {
          "text-weak": "#a0a0a0", // ~2.4:1 contrast on #ffffff
        },
      },
    }

    const resolved = resolveThemeVariantV2(customWithLowContrast.light, false)
    const bg = resolved["v2-grey-50"] as HexColor
    const muted = resolved["v2-text-text-muted"] as HexColor

    expect(contrastRatio(muted, bg)).toBeGreaterThanOrEqual(4.5)
  })
})

describe("ensureContrast pure mathematical utility", () => {
  test("returns original color untouched when contrast already exceeds minRatio", () => {
    const result = ensureContrast("#000000", "#ffffff", 4.5, false)
    expect(result).toBe("#000000")
  })

  test("adjusts light foreground down to reach 4.5:1 in light mode", () => {
    const initial = "#a0a0a0"
    const bg = "#ffffff"
    expect(contrastRatio(initial, bg)).toBeLessThan(4.5)

    const adjusted = ensureContrast(initial, bg, 4.5, false)
    expect(contrastRatio(adjusted, bg)).toBeGreaterThanOrEqual(4.5)
  })

  test("adjusts dark foreground up to reach 4.5:1 in dark mode", () => {
    const initial = "#404040"
    const bg = "#101010"
    expect(contrastRatio(initial, bg)).toBeLessThan(4.5)

    const adjusted = ensureContrast(initial, bg, 4.5, true)
    expect(contrastRatio(adjusted, bg)).toBeGreaterThanOrEqual(4.5)
  })
})
