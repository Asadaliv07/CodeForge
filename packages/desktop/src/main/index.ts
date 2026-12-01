delete process.env.ELECTRON_RUN_AS_NODE
// Imported first so its evaluation stamps the moment Electron handed control to this module.
import { marks } from "./lifecycle/marks"
import { app, dialog } from "electron"
import log from "electron-log/main.js"
import { redactString } from "@opencode/util/redact"
import { acquireApplicationLock, configureApplication } from "./lifecycle/configure"
import { startSidecarProbe } from "./service/sidecar-probe"
import { registerStorageSnapshotHandler } from "./storage/snapshot"
import { createEarlyWindow, earlyWindowClosed } from "./windows/early"
import { rendererAssetsServed } from "./windows/protocol"
import { registerRendererScheme } from "./windows/scheme"

// Top-level crash guards for main process uncaught exceptions and unhandled rejections
process.on("uncaughtException", (error) => {
  try {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
    log.error("Fatal uncaughtException in main process:", redactString(message))
    if (app.isReady()) {
      dialog.showErrorBox(
        "CodeForge Error",
        `An unexpected error occurred in the main process:\n\n${redactString(error instanceof Error ? error.message : String(error))}`,
      )
    }
  } catch {
    // Defensive: prevent recursive exceptions inside crash handler
  }
})

process.on("unhandledRejection", (reason) => {
  try {
    const message = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)
    log.error("Unhandled promise rejection in main process:", redactString(message))
  } catch {
    // Defensive: prevent recursive exceptions inside rejection handler
  }
})

// This module stays small on purpose. Electron holds the ready event until the entry module has
// finished, and the first window should be on screen before the rest of the main process — a few
// hundred milliseconds of module evaluation and layers — loads. Configuration and the scheme must
// precede ready; the window is created the moment ready fires; everything else is imported after.
configureApplication()

if (acquireApplicationLock()) {
  registerRendererScheme()
  // Window first, then the bundle: starting the import before ready delays ready itself, because the
  // module graph evaluates on the same thread Chromium needs to finish initialising.
  void app.whenReady().then(async () => {
    marks.ready = Date.now()
    registerStorageSnapshotHandler()
    createEarlyWindow()
    marks.window = Date.now()
    startSidecarProbe()

    // The window's renderer is already loading. Its HTML and preloaded chunks are served from this
    // thread, so the bundle waits for that burst to be answered (or a cap) before it evaluates.
    if (!process.env.ELECTRON_RENDERER_URL) await rendererAssetsServed({ quietMs: 40, capMs: 400 })
    marks.served = Date.now()

    // Closing the first window before now quit the app; loading the layers would only start work it interrupts.
    if (earlyWindowClosed()) return

    return import("./desktop")
  })
}
