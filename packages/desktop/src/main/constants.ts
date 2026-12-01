import { app } from "electron"

type Channel = "local" | "dev" | "beta" | "prod"

const raw = import.meta.env.OPENCODE_CHANNEL

export const CHANNEL: Channel = raw === "local" || raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

export const VERSION = app.isPackaged ? app.getVersion() : (process.env.OPENCODE_VERSION ?? app.getVersion())

const appNames: Record<string, string> = {
  dev: "CodeForge Dev",
  beta: "CodeForge Beta",
  prod: "CodeForge",
}

const appIDs: Record<string, string> = {
  dev: "ai.codeforge.desktop.dev",
  beta: "ai.codeforge.desktop.beta",
  prod: "ai.codeforge.desktop",
}

// Local renderer/server mode keeps the dev application identity.
export const APP_NAME = app.isPackaged ? appNames[CHANNEL] : "CodeForge Dev"

export const APP_ID = app.isPackaged ? appIDs[CHANNEL] : "ai.codeforge.desktop.dev"
