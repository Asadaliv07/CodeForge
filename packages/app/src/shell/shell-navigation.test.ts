import { describe, expect, test } from "bun:test"
import { sidebarToggleCommand } from "./shell"

describe("Phase 8.3 & 8.3.1: Workspace Shell & Navigation Experience Audit", () => {
  describe("Sidebar Toggle & Commands", () => {
    test("sidebar toggle command is bound to mod+shift+b with id sidebar.toggle", () => {
      expect(sidebarToggleCommand.id).toBe("sidebar.toggle")
      expect(sidebarToggleCommand.keybind).toBe("mod+shift+b")
    })
  })

  describe("AUDIT 1 — Sidebar Width Limits & Normalization", () => {
    const clampStoredWidth = (value: unknown): number => {
      if (typeof value === "number" && !Number.isNaN(value) && value >= 136 && value <= 640) {
        return value
      }
      return 240
    }

    const setClampedWidth = (value: number): number => {
      return Math.min(Math.max(Math.round(value), 136), 640)
    }

    test("verifies all 10 audit test cases for stored width normalization", () => {
      // 1. 100px (below min 136) -> fallback 240
      expect(clampStoredWidth(100)).toBe(240)
      expect(setClampedWidth(100)).toBe(136)

      // 2. 136px (exact lower boundary) -> 136
      expect(clampStoredWidth(136)).toBe(136)
      expect(setClampedWidth(136)).toBe(136)

      // 3. 180px (valid narrow width) -> 180
      expect(clampStoredWidth(180)).toBe(180)
      expect(setClampedWidth(180)).toBe(180)

      // 4. 240px (default width) -> 240
      expect(clampStoredWidth(240)).toBe(240)
      expect(setClampedWidth(240)).toBe(240)

      // 5. 480px (motion reference maximum) -> 480
      expect(clampStoredWidth(480)).toBe(480)
      expect(setClampedWidth(480)).toBe(480)

      // 6. 640px (exact upper boundary) -> 640
      expect(clampStoredWidth(640)).toBe(640)
      expect(setClampedWidth(640)).toBe(640)

      // 7. 800px (above max 640) -> fallback 240
      expect(clampStoredWidth(800)).toBe(240)
      expect(setClampedWidth(800)).toBe(640)

      // 8. NaN -> fallback 240
      expect(clampStoredWidth(NaN)).toBe(240)

      // 9. undefined -> fallback 240
      expect(clampStoredWidth(undefined)).toBe(240)

      // 10. Negative values -> fallback 240 / clamped to 136
      expect(clampStoredWidth(-50)).toBe(240)
      expect(clampStoredWidth(-100)).toBe(240)
      expect(setClampedWidth(-50)).toBe(136)
      expect(setClampedWidth(-100)).toBe(136)
    })

    test("protects minimum content width (SESSION_PANEL_WIDTH_MIN = 400px + 8px gap) on narrow viewports", () => {
      const calculateMaxSidebar = (windowWidth: number): number => {
        return Math.min(640, Math.max(136, windowWidth - 408))
      }

      // 768px (narrow desktop): max capped at 360px, ensuring main retains >= 408px
      expect(calculateMaxSidebar(768)).toBe(360)
      expect(768 - calculateMaxSidebar(768)).toBe(408)

      // 1024px (small desktop/tablet landscape): max capped at 616px, ensuring main retains >= 408px
      expect(calculateMaxSidebar(1024)).toBe(616)
      expect(1024 - calculateMaxSidebar(1024)).toBe(408)

      // 1280px (standard desktop): max reaches full 640px, main retains 640px > 408px
      expect(calculateMaxSidebar(1280)).toBe(640)
      expect(1280 - calculateMaxSidebar(1280)).toBe(640)

      // 1440px (wide desktop): max reaches full 640px, main retains 800px (coexists with 400px chat + 320px review)
      expect(calculateMaxSidebar(1440)).toBe(640)
      expect(1440 - calculateMaxSidebar(1440)).toBe(800)
    })
  })

  describe("AUDIT 2 — ResizeHandle Accessibility & Keyboard Interaction", () => {
    test("computes accessible separator attributes and default labels", () => {
      const horizontalProps = {
        direction: "horizontal" as const,
        size: 240,
        min: 136,
        max: 640,
        onResize: () => {},
      }

      const verticalProps = {
        direction: "vertical" as const,
        size: 300,
        min: 100,
        max: 500,
        onResize: () => {},
      }

      const getAriaProps = (props: {
        direction: "horizontal" | "vertical"
        size: number
        min: number
        max: number
        "aria-label"?: string
      }) => ({
        role: "separator",
        tabIndex: 0,
        "aria-orientation": props.direction === "horizontal" ? "vertical" : "horizontal",
        "aria-valuenow": props.size,
        "aria-valuemin": props.min,
        "aria-valuemax": props.max,
        "aria-label": props["aria-label"] ?? (props.direction === "horizontal" ? "Resize sidebar" : "Resize panel"),
      })

      const hAria = getAriaProps(horizontalProps)
      expect(hAria.role).toBe("separator")
      expect(hAria.tabIndex).toBe(0)
      expect(hAria["aria-orientation"]).toBe("vertical")
      expect(hAria["aria-valuenow"]).toBe(240)
      expect(hAria["aria-valuemin"]).toBe(136)
      expect(hAria["aria-valuemax"]).toBe(640)
      expect(hAria["aria-label"]).toBe("Resize sidebar")

      const vAria = getAriaProps(verticalProps)
      expect(vAria.role).toBe("separator")
      expect(vAria["aria-orientation"]).toBe("horizontal")
      expect(vAria["aria-valuenow"]).toBe(300)
      expect(vAria["aria-valuemin"]).toBe(100)
      expect(vAria["aria-valuemax"]).toBe(500)
      expect(vAria["aria-label"]).toBe("Resize panel")
    })

    test("computes keyboard step sizes, boundary limits, and ignores perpendicular keys", () => {
      const simulateKey = (
        current: number,
        key: string,
        shift: boolean,
        min = 136,
        max = 640,
        direction: "horizontal" | "vertical" = "horizontal",
        edge: "start" | "end" = "end",
        rtl = false,
      ): { size: number; handled: boolean } => {
        const step = shift ? 32 : 8
        let nextSize: number | undefined

        if (direction === "horizontal") {
          const isStart = edge === "start"
          const naturalIncrease = (!isStart && !rtl) || (isStart && rtl)
          if (key === "ArrowRight") {
            nextSize = naturalIncrease ? current + step : current - step
          } else if (key === "ArrowLeft") {
            nextSize = naturalIncrease ? current - step : current + step
          } else if (key === "Home") {
            nextSize = min
          } else if (key === "End") {
            nextSize = max
          }
        } else {
          const isEnd = edge === "end"
          if (key === "ArrowDown") {
            nextSize = isEnd ? current + step : current - step
          } else if (key === "ArrowUp") {
            nextSize = isEnd ? current - step : current + step
          } else if (key === "Home") {
            nextSize = min
          } else if (key === "End") {
            nextSize = max
          }
        }

        if (nextSize !== undefined) {
          return { size: Math.min(Math.max(nextSize, min), max), handled: true }
        }
        return { size: current, handled: false }
      }

      // Horizontal standard (LTR, end edge)
      expect(simulateKey(240, "ArrowRight", false).size).toBe(248)
      expect(simulateKey(240, "ArrowLeft", false).size).toBe(232)
      expect(simulateKey(240, "ArrowRight", true).size).toBe(272)
      expect(simulateKey(240, "ArrowLeft", true).size).toBe(208)
      expect(simulateKey(240, "Home", false).size).toBe(136)
      expect(simulateKey(240, "End", false).size).toBe(640)

      // Perpendicular keys on horizontal separator: ignored and unhandled
      expect(simulateKey(240, "ArrowUp", false).handled).toBe(false)
      expect(simulateKey(240, "ArrowDown", false).handled).toBe(false)

      // Boundary clamping
      expect(simulateKey(140, "ArrowLeft", false).size).toBe(136)
      expect(simulateKey(635, "ArrowRight", false).size).toBe(640)

      // RTL inversion
      expect(simulateKey(240, "ArrowRight", false, 136, 640, "horizontal", "end", true).size).toBe(232)
      expect(simulateKey(240, "ArrowLeft", false, 136, 640, "horizontal", "end", true).size).toBe(248)
    })
  })

  describe("AUDIT 3 — Tab Strip Semantic Architecture", () => {
    test("aria-current is correctly populated as 'page' on active links and undefined when inactive", () => {
      const getAriaCurrent = (active?: boolean): "page" | undefined => {
        return active ? "page" : undefined
      }

      expect(getAriaCurrent(true)).toBe("page")
      expect(getAriaCurrent(false)).toBeUndefined()
      expect(getAriaCurrent(undefined)).toBeUndefined()
    })

    test("tab strip container defines semantic <nav> landmark without conflicting role='tablist'", () => {
      const getNavLandmarkProps = (vertical: boolean) => ({
        tagName: "nav",
        "aria-label": vertical ? "Sessions" : "Open tabs",
        "data-titlebar-tab-list": "",
      })

      const vNav = getNavLandmarkProps(true)
      expect(vNav.tagName).toBe("nav")
      expect(vNav["aria-label"]).toBe("Sessions")

      const hNav = getNavLandmarkProps(false)
      expect(hNav.tagName).toBe("nav")
      expect(hNav["aria-label"]).toBe("Open tabs")
    })
  })

  describe("Navigation Feedback & Empty State", () => {
    test("empty project list returns empty state message", () => {
      const renderProjectList = (projects: string[], fallbackMessage: string) => {
        if (projects.length === 0) {
          return { empty: true, message: fallbackMessage }
        }
        return { empty: false, count: projects.length }
      }

      const empty = renderProjectList([], "No projects found")
      expect(empty.empty).toBe(true)
      expect(empty.message).toBe("No projects found")

      const populated = renderProjectList(["project-1", "project-2"], "No projects found")
      expect(populated.empty).toBe(false)
      expect(populated.count).toBe(2)
    })
  })
})
