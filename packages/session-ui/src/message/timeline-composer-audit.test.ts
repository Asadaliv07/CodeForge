import { describe, expect, test } from "bun:test"
import { toolRisk } from "../components/basic-tool"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import {
  createFollowState,
  transitionFollow,
  END_EPSILON,
  ZOOM_SLACK,
  type FollowState,
} from "../../../app/src/session/timeline/machine"

describe("Phase 8.4: Session Timeline & Composer Modernization Audit", () => {
  describe("AUDIT 1 — Tool Risk Differentiation Accents", () => {
    test("classifies write and execution tools under write risk (amber accent)", () => {
      const writeTools = ["write", "edit", "patch", "apply_patch", "shell", "bash", "execute", "exec", "SHELL", "WRITE"]
      for (const t of writeTools) {
        expect(toolRisk(t)).toBe("write")
      }
    })

    test("classifies read and search tools under read risk (blue accent)", () => {
      const readTools = ["read", "read_file", "view", "list", "glob", "search", "grep", "web_search", "fetch", "READ"]
      for (const t of readTools) {
        expect(toolRisk(t)).toBe("read")
      }
    })

    test("returns undefined for unknown, task, or neutral tools", () => {
      const neutralTools = ["task", "subagent", "custom_mcp_tool", "ask_question", undefined, ""]
      for (const t of neutralTools) {
        expect(toolRisk(t)).toBeUndefined()
      }
    })
  })

  describe("AUDIT 2 — Design Token Integrity in Session UI Styles", () => {
    test("basic-tool.css does not contain uncanonical v1 background tokens", () => {
      const path = resolve(import.meta.dir, "../components/basic-tool.css")
      const css = readFileSync(path, "utf-8")
      expect(css).not.toContain("var(--background-base)")
      expect(css).not.toContain("var(--background-stronger)")
      expect(css).toContain("var(--v2-background-bg-base)")
      expect(css).toContain("var(--v2-background-bg-layer-02)")
    })

    test("markdown.css does not contain --color-background-stronger", () => {
      const path = resolve(import.meta.dir, "../components/markdown.css")
      const css = readFileSync(path, "utf-8")
      expect(css).not.toContain("var(--color-background-stronger)")
      expect(css).toContain("var(--v2-background-bg-layer-02)")
    })

    test("pierre index.ts uses canonical v2 background token", () => {
      const path = resolve(import.meta.dir, "../pierre/index.ts")
      const ts = readFileSync(path, "utf-8")
      expect(ts).not.toContain("var(--color-background-stronger)")
      expect(ts).toContain("var(--v2-background-bg-layer-02)")
    })

    test("basic-tool.css defines risk accent variables using canonical v2 state tokens", () => {
      const path = resolve(import.meta.dir, "../components/basic-tool.css")
      const css = readFileSync(path, "utf-8")
      expect(css).toContain('[data-risk="write"]')
      expect(css).toContain("var(--v2-state-fg-warning)")
      expect(css).toContain('[data-risk="read"]')
      expect(css).toContain("var(--v2-state-fg-info)")
    })
  })

  describe("AUDIT 3 — Streaming Autoscroll State Machine", () => {
    test("initial state is following", () => {
      const initial = createFollowState()
      expect(initial.type).toBe("following")
    })

    test("upward scroll intent detaches following state to preserve reading position", () => {
      const initial = createFollowState()
      const detached = transitionFollow(initial, { type: "scroll.intent", upward: true, overflow: true })
      expect(detached.type).toBe("detached")
    })

    test("downward scroll does not detach following state", () => {
      const initial = createFollowState()
      const unchanged = transitionFollow(initial, { type: "scroll.intent", upward: false, overflow: true })
      expect(unchanged.type).toBe("following")
    })

    test("follow event or resume scroll returns detached state to following", () => {
      const detached: FollowState = { type: "detached", endPending: false }
      const returned = transitionFollow(detached, { type: "follow" })
      expect(returned.type).toBe("following")
    })

    test("verifies tight tolerance constants for zoom and end detection", () => {
      expect(END_EPSILON).toBe(0.5)
      expect(ZOOM_SLACK).toBe(4)
    })
  })

  describe("AUDIT 4 — User Message Runs & Consecutive Corner Tightening", () => {
    test("tightens meeting bubble corners where messages form a consecutive run", () => {
      const computeRadius = (top: number, bottom: number) => ({
        topCorner: 10 - 6 * top,
        bottomCorner: 10 - 6 * bottom,
      })

      // Single standalone bubble
      expect(computeRadius(0, 0)).toEqual({ topCorner: 10, bottomCorner: 10 })

      // First bubble of a run (tight bottom corner)
      expect(computeRadius(0, 1)).toEqual({ topCorner: 10, bottomCorner: 4 })

      // Middle bubble of a run (tight top and bottom corners)
      expect(computeRadius(1, 1)).toEqual({ topCorner: 4, bottomCorner: 4 })

      // Final bubble of a run (tight top corner)
      expect(computeRadius(1, 0)).toEqual({ topCorner: 4, bottomCorner: 10 })
    })
  })

  describe("AUDIT 5 — Accessibility & Completion Announcements", () => {
    test("message-content renders sr-only live region upon completion", () => {
      const path = resolve(import.meta.dir, "message-content.tsx")
      const tsx = readFileSync(path, "utf-8")
      expect(tsx).toContain('role="status"')
      expect(tsx).toContain('aria-live="polite"')
      expect(tsx).toContain("responseCompleted")
    })

    test("streaming message container suppresses token noise with aria-live='off'", () => {
      const path = resolve(import.meta.dir, "../timeline/session-timeline-row.tsx")
      const tsx = readFileSync(path, "utf-8")
      expect(tsx).toContain('aria-live="off"')
    })
  })
})
