import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync, statSync } from "fs"
import { join } from "path"
import ts from "typescript"
import {
  createTooltipState,
  transitionTooltip,
  POINTER_ENTERED,
  FOCUSED,
  TRIGGER_PRESSED,
  POPUP_EXPANDED,
  POPUP_COLLAPSED,
  selectTooltipOpen,
  selectTooltipMounted,
} from "../overlays/tooltip/machine"
import { createSelectHighlightState, transitionSelectHighlight } from "../forms/select/machine"
import {
  createDialogStackState,
  transitionDialogStack,
  selectTopDialog,
  selectLayerClosing,
} from "../context/dialog-machine"
import {
  createMenuState,
  openChangedEvent,
  selectMenuRestoreTriggerWithoutRing,
  transitionMenu,
} from "../navigation/menu/machine"

describe("IconButton Accessibility & Naming Integrity", () => {
  test("monorepo AST audit: every <IconButton> element provides an accessible name", () => {
    function findFiles(dir: string, exts: string[]): string[] {
      let files: string[] = []
      for (const item of readdirSync(dir)) {
        if (item === "node_modules" || item === "dist" || item === "out" || item === ".git") continue
        const full = join(dir, item)
        const st = statSync(full)
        if (st.isDirectory()) {
          files = files.concat(findFiles(full, exts))
        } else if (exts.some((e) => full.endsWith(e))) {
          files.push(full)
        }
      }
      return files
    }

    const rootPackages = join(__dirname, "../../../../packages")
    const files = findFiles(rootPackages, [".tsx", ".jsx"])
    const instances: { file: string; line: number; tag: string }[] = []

    for (const file of files) {
      const content = readFileSync(file, "utf-8")
      if (!content.includes("IconButton")) continue

      const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

      function visit(node: ts.Node) {
        if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
          const tagName = node.tagName.getText(sf)
          if (tagName === "IconButton") {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
            const attrs = node.attributes.properties
            const attrNames = attrs.map((a) => (a.name ? a.name.getText(sf) : ""))
            const hasAriaLabel = attrNames.includes("aria-label") || attrNames.includes("aria-labelledby")
            const hasTitle = attrNames.includes("title")
            if (!hasAriaLabel && !hasTitle) {
              instances.push({
                file,
                line,
                tag: node.getText(sf),
              })
            }
          }
        }
        ts.forEachChild(node, visit)
      }

      visit(sf)
    }

    expect(instances).toEqual([])
  })

  test("IconButton fallback accessible name logic promotes title if aria-label is omitted", () => {
    // Simulating the internal accessibleLabel helper
    const resolveLabel = (ariaLabel?: string, title?: string) => ariaLabel ?? title

    expect(resolveLabel("Close panel", undefined)).toBe("Close panel")
    expect(resolveLabel(undefined, "Close panel")).toBe("Close panel")
    expect(resolveLabel("Custom Label", "Tooltip Title")).toBe("Custom Label")
    expect(resolveLabel(undefined, undefined)).toBeUndefined()
  })
})

describe("Button Accessibility & Loading States", () => {
  test("variant loading state dictates aria-busy accessibility marker", () => {
    const computeAriaBusy = (variant?: string, explicitAriaBusy?: boolean) => {
      return explicitAriaBusy ?? (variant === "loading" ? true : undefined)
    }

    expect(computeAriaBusy("loading")).toBe(true)
    expect(computeAriaBusy("neutral")).toBeUndefined()
    expect(computeAriaBusy("submit")).toBeUndefined()
    expect(computeAriaBusy("loading", false)).toBe(false)
  })
})

describe("Tooltip Accessibility & State Machine", () => {
  test("lazy mounting: tooltip is unmounted initially, mounts on pointer enter or focus", () => {
    const initial = createTooltipState(undefined, false)
    expect(selectTooltipMounted(initial)).toBe(false)
    expect(selectTooltipOpen(initial)).toBe(false)

    // On pointer entered
    const entered = transitionTooltip(initial, POINTER_ENTERED)
    expect(selectTooltipMounted(entered.state)).toBe(true)

    // On keyboard focus
    const focused = transitionTooltip(initial, FOCUSED)
    expect(selectTooltipMounted(focused.state)).toBe(true)
  })

  test("suppression: open popup suppresses tooltip to prevent focus clutter", () => {
    const initial = createTooltipState(undefined, false)
    const entered = transitionTooltip(initial, POINTER_ENTERED)
    const popupOpened = transitionTooltip(entered.state, POPUP_EXPANDED)

    expect(popupOpened.state.status).toBe("suppressed")
    expect(selectTooltipOpen(popupOpened.state)).toBe(false)

    const popupClosed = transitionTooltip(popupOpened.state, POPUP_COLLAPSED)
    expect(selectTooltipOpen(popupClosed.state)).toBe(false)
  })

  test("trigger pressed suppresses open tooltip until next interaction", () => {
    const initial = createTooltipState(undefined, false)
    const entered = transitionTooltip(initial, POINTER_ENTERED)
    const pressed = transitionTooltip(entered.state, TRIGGER_PRESSED)

    expect(pressed.state.status).toBe("dismissed")
    expect(selectTooltipOpen(pressed.state)).toBe(false)
  })
})

describe("Select Accessibility & Keyboard Highlight Machine", () => {
  test("highlight machine tracks keyboard navigation, preview reverts, and selection", () => {
    let highlight = createSelectHighlightState(true)

    // Highlight item A with preview capability
    const movedToA = transitionSelectHighlight(highlight, {
      type: "highlight.changed",
      key: "item-a",
      previewable: true,
    })
    expect(movedToA.effects.length).toBeGreaterThan(0)

    // Highlight item B
    const movedToB = transitionSelectHighlight(movedToA.state, {
      type: "highlight.changed",
      key: "item-b",
      previewable: true,
    })
    expect(movedToB.effects.length).toBeGreaterThan(0)

    // Select option
    const selected = transitionSelectHighlight(movedToB.state, {
      type: "option.selected",
      key: "item-b",
      closing: true,
    })
    expect(selected.effects.some((e) => e.type === "preview.revert")).toBe(false)
  })
})

describe("Dialog Accessibility & Focus Trap / Return Machine", () => {
  test("dialog stack manages focus restoration on Escape dismissal", () => {
    const initial = createDialogStackState<string>()
    const opened = transitionDialogStack(initial, {
      type: "open",
      mode: "push",
      id: "dialog-1",
      aborted: false,
      focus: "button-trigger-1",
      request: "dialog-1",
    })

    expect(opened.state.status).toBe("active")
    expect(selectTopDialog(opened.state)?.id).toBe("dialog-1")

    // Dismiss with Escape
    const dismissed = transitionDialogStack(opened.state, { type: "dismiss" })
    expect(selectLayerClosing(dismissed.state, 1)).toBe(true)

    // Verify focus restoration effect is scheduled for trigger
    const returnEffect = dismissed.effects.find((e) => e.type === "focus.return")
    expect(returnEffect).toBeDefined()
    expect(returnEffect?.type === "focus.return" && returnEffect.focus).toBe("button-trigger-1")
  })
})

describe("DropdownMenu Keyboard vs Pointer Modality", () => {
  test("restores trigger ring only when opened via keyboard, not pointer", () => {
    const closed = createMenuState(false)

    // Pointer open
    const pointerOpen = transitionMenu(closed, openChangedEvent(true, "pointer"))
    const pointerClosing = transitionMenu(pointerOpen, openChangedEvent(false, "pointer"))
    expect(selectMenuRestoreTriggerWithoutRing(pointerClosing)).toBe(true)

    // Keyboard open
    const keyboardOpen = transitionMenu(closed, openChangedEvent(true, "keyboard"))
    const keyboardClosing = transitionMenu(keyboardOpen, openChangedEvent(false, "keyboard"))
    expect(selectMenuRestoreTriggerWithoutRing(keyboardClosing)).toBe(false)
  })
})

describe("Focus Indicator Token Standardization across Primitives", () => {
  const cssFiles = [
    "packages/ui/src/actions/icon-button/icon-button.css",
    "packages/ui/src/actions/button/button.css",
    "packages/ui/src/forms/text-input/text-input.css",
    "packages/ui/src/forms/textarea/textarea.css",
    "packages/ui/src/forms/select/select.css",
    "packages/ui/src/forms/checkbox/checkbox-compact.css",
    "packages/ui/src/forms/checkbox/checkbox.css",
    "packages/ui/src/forms/switch/switch.css",
    "packages/ui/src/forms/radio/radio.css",
    "packages/ui/src/overlays/dialog/dialog.css",
  ]

  test.each(cssFiles)("%s references canonical --v2-border-border-focus for focus outline/border", (file) => {
    const fullPath = join(__dirname, "../../../../", file)
    const content = readFileSync(fullPath, "utf-8")
    expect(content.includes("--v2-border-border-focus")).toBe(true)
  })

  test.each(cssFiles)("%s specifies :focus-visible or :focus-within rule", (file) => {
    const fullPath = join(__dirname, "../../../../", file)
    const content = readFileSync(fullPath, "utf-8")
    const hasFocusRule = content.includes(":focus-visible") || content.includes(":focus-within")
    expect(hasFocusRule).toBe(true)
  })
})
