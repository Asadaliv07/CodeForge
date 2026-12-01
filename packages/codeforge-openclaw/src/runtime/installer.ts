import { execFile } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { OpenClawRuntimeDetector, type RuntimeDetectionReport } from "./detector.js"

const execFileAsync = promisify(execFile)

export type InstallationState =
  | "not_installed"
  | "checking_prerequisites"
  | "ready_to_install"
  | "installing"
  | "building"
  | "installed"
  | "starting"
  | "running"
  | "stopping"
  | "stopped"
  | "restarting"
  | "updating"
  | "failed"
  | "recovery_required"

export interface InstallMetadata {
  readonly state: InstallationState
  readonly installedAt: number | null
  readonly updatedAt: number
  readonly version: string | null
  readonly commit: string | null
  readonly lastError: string | null
  readonly platform: NodeJS.Platform
  readonly arch: string
}

export interface InstallStatusSnapshot {
  readonly state: InstallationState
  readonly metadata: InstallMetadata
  readonly detection: RuntimeDetectionReport
  readonly diskFreeMb: number | null
}

/**
 * Manages the OpenClaw installation lifecycle with idempotent operations,
 * concurrency locking, persistent state, and safe recovery.
 */
export class OpenClawInstallationManager {
  private readonly metaPath: string
  private activeOp: Promise<InstallStatusSnapshot> | null = null
  private transientState: InstallationState | null = null
  private lastError: string | null = null

  constructor(
    private readonly upstreamRoot: string,
    private readonly detector: OpenClawRuntimeDetector,
    private readonly gateway: OpenClawGatewayManager,
    private readonly stateDir?: string,
  ) {
    const base = stateDir ?? join(homedir(), ".codeforge")
    this.metaPath = join(base, "openclaw-install-state.json")
  }

  private readPersistedMeta(): InstallMetadata {
    if (existsSync(this.metaPath)) {
      try {
        return JSON.parse(readFileSync(this.metaPath, "utf8")) as InstallMetadata
      } catch {
        return {
          state: "recovery_required",
          installedAt: null,
          updatedAt: Date.now(),
          version: null,
          commit: null,
          lastError: "Corrupted installation metadata",
          platform: process.platform,
          arch: process.arch,
        }
      }
    }
    return {
      state: "not_installed",
      installedAt: null,
      updatedAt: Date.now(),
      version: null,
      commit: null,
      lastError: null,
      platform: process.platform,
      arch: process.arch,
    }
  }

  private writePersistedMeta(meta: InstallMetadata): void {
    mkdirSync(dirname(this.metaPath), { recursive: true })
    writeFileSync(this.metaPath, JSON.stringify(meta, null, 2), "utf8")
  }

  private getDiskFreeMb(): number | null {
    try {
      const target = existsSync(this.upstreamRoot) ? this.upstreamRoot : process.cwd()
      const st = statfsSync(target)
      return Math.round((Number(st.bavail) * Number(st.bsize)) / (1024 * 1024))
    } catch {
      return null
    }
  }

  async getStatus(): Promise<InstallStatusSnapshot> {
    const detection = await this.detector.detect()
    const persisted = this.readPersistedMeta()
    const gwState = this.gateway.getStatus().state

    let derived: InstallationState
    if (this.transientState) {
      derived = this.transientState
    } else if (gwState === "running") {
      derived = "running"
    } else if (gwState === "starting") {
      derived = "starting"
    } else if (gwState === "stopping") {
      derived = "stopping"
    } else if (gwState === "restarting") {
      derived = "restarting"
    } else if (gwState === "crashed") {
      derived = "recovery_required"
    } else if (!detection.upstreamPresent) {
      derived = "not_installed"
    } else if (!detection.upstreamBuilt) {
      derived = persisted.state === "failed" ? "failed" : "ready_to_install"
    } else if (persisted.state === "recovery_required") {
      derived = "recovery_required"
    } else {
      derived = gwState === "stopped" && persisted.installedAt ? "stopped" : "installed"
    }

    return {
      state: derived,
      metadata: {
        ...persisted,
        state: derived,
        version: detection.upstreamVersion ?? persisted.version,
        commit: detection.upstreamCommit ?? persisted.commit,
        lastError: this.lastError ?? persisted.lastError,
      },
      detection,
      diskFreeMb: this.getDiskFreeMb(),
    }
  }

  async install(options?: { forceRebuild?: boolean }): Promise<InstallStatusSnapshot> {
    if (this.activeOp) return this.activeOp
    this.activeOp = this.runInstall(options).finally(() => {
      this.activeOp = null
      this.transientState = null
    })
    return this.activeOp
  }

  private async runInstall(options?: { forceRebuild?: boolean }): Promise<InstallStatusSnapshot> {
    this.lastError = null
    this.transientState = "checking_prerequisites"
    const detection = await this.detector.detect()
    if (!detection.upstreamPresent) {
      this.lastError = `OpenClaw upstream source missing at ${this.upstreamRoot}`
      this.writePersistedMeta({
        state: "failed",
        installedAt: null,
        updatedAt: Date.now(),
        version: null,
        commit: null,
        lastError: this.lastError,
        platform: process.platform,
        arch: process.arch,
      })
      throw new Error(this.lastError)
    }
    if (!detection.nodeCompatible) {
      this.lastError = `Incompatible Node.js ${detection.nodeVersion ?? "unknown"}; requires >=24.16.0 or >=26.1.0`
      throw new Error(this.lastError)
    }
    if (!detection.pnpmAvailable) {
      this.lastError = "pnpm is required to install OpenClaw dependencies"
      throw new Error(this.lastError)
    }

    const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm"
    const nodeModulesPresent = existsSync(join(this.upstreamRoot, "node_modules"))
    if (!nodeModulesPresent) {
      this.transientState = "installing"
      await execFileAsync(pnpmCmd, ["install", "--frozen-lockfile"], {
        cwd: this.upstreamRoot,
        timeout: 300_000,
      })
    }

    if (!detection.upstreamBuilt || options?.forceRebuild) {
      this.transientState = "building"
      await execFileAsync(pnpmCmd, ["build"], {
        cwd: this.upstreamRoot,
        timeout: 900_000,
      })
    }

    const verified = await this.detector.detect()
    if (!verified.upstreamBuilt) {
      this.lastError = "Build completed but dist/entry.js was not produced"
      this.writePersistedMeta({
        state: "recovery_required",
        installedAt: null,
        updatedAt: Date.now(),
        version: verified.upstreamVersion,
        commit: verified.upstreamCommit,
        lastError: this.lastError,
        platform: process.platform,
        arch: process.arch,
      })
      throw new Error(this.lastError)
    }

    const now = Date.now()
    this.writePersistedMeta({
      state: "installed",
      installedAt: this.readPersistedMeta().installedAt ?? now,
      updatedAt: now,
      version: verified.upstreamVersion,
      commit: verified.upstreamCommit,
      lastError: null,
      platform: process.platform,
      arch: process.arch,
    })

    this.transientState = null
    return this.getStatus()
  }

  async recover(): Promise<InstallStatusSnapshot> {
    this.lastError = null
    const detection = await this.detector.detect()
    if (!detection.upstreamPresent) {
      throw new Error("Cannot recover: upstream/openclaw source is missing")
    }
    if (!detection.upstreamBuilt || !existsSync(join(this.upstreamRoot, "node_modules"))) {
      return this.install({ forceRebuild: true })
    }
    const now = Date.now()
    this.writePersistedMeta({
      state: "installed",
      installedAt: this.readPersistedMeta().installedAt ?? now,
      updatedAt: now,
      version: detection.upstreamVersion,
      commit: detection.upstreamCommit,
      lastError: null,
      platform: process.platform,
      arch: process.arch,
    })
    return this.getStatus()
  }

  async uninstall(options?: { removeUserData?: boolean }): Promise<{ uninstalled: true; removedUserData: boolean }> {
    await this.gateway.stop()
    if (existsSync(this.metaPath)) {
      rmSync(this.metaPath, { force: true })
    }
    let removedUserData = false
    if (options?.removeUserData && this.stateDir && existsSync(this.stateDir)) {
      rmSync(this.stateDir, { recursive: true, force: true })
      removedUserData = true
    }
    return { uninstalled: true, removedUserData }
  }
}
