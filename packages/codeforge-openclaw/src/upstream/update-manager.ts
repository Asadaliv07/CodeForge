import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export type UpdateChannel = "stable" | "preview"

export interface UpstreamStatusReport {
  readonly upstreamRoot: string
  readonly version: string | null
  readonly branch: string | null
  readonly localCommit: string | null
  readonly remoteCommit: string | null
  readonly channel: UpdateChannel
  readonly workingTreeClean: boolean
  readonly updateAvailable: boolean
  readonly checkedAt: number
  readonly lastUpdateAt: number | null
  readonly checkError?: string
}

export class OpenClawUpstreamManager {
  private channel: UpdateChannel = "stable"
  private previousCommit: string | null = null
  private lastUpdateAt: number | null = null
  private activeUpdate: Promise<UpstreamStatusReport> | null = null

  constructor(private readonly upstreamRoot: string) {}

  getChannel(): UpdateChannel {
    return this.channel
  }

  setChannel(channel: UpdateChannel): UpdateChannel {
    this.channel = channel
    return this.channel
  }

  async checkStatus(checkRemote = false): Promise<UpstreamStatusReport> {
    let version: string | null = null
    const pkgPath = join(this.upstreamRoot, "package.json")
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string }
        version = pkg.version ?? null
      } catch {
        version = null
      }
    }

    let branch: string | null = null
    let localCommit: string | null = null
    let workingTreeClean = false
    try {
      const [br, rev, st] = await Promise.all([
        execFileAsync("git", ["-C", this.upstreamRoot, "rev-parse", "--abbrev-ref", "HEAD"], { timeout: 3000 }),
        execFileAsync("git", ["-C", this.upstreamRoot, "rev-parse", "HEAD"], { timeout: 3000 }),
        execFileAsync("git", ["-C", this.upstreamRoot, "status", "-s"], { timeout: 3000 }),
      ])
      branch = br.stdout.trim() || null
      localCommit = rev.stdout.trim() || null
      workingTreeClean = st.stdout.trim().length === 0
    } catch {
      // ignore git errors
    }

    const ref = this.channel === "stable" ? "refs/heads/main" : "refs/heads/main"
    let remoteCommit: string | null = null
    let checkError: string | undefined
    if (checkRemote) {
      try {
        const { stdout } = await execFileAsync("git", ["-C", this.upstreamRoot, "ls-remote", "origin", ref], {
          timeout: 8000,
        })
        remoteCommit = stdout.trim().split(/\s+/)[0] || null
      } catch (err) {
        checkError = err instanceof Error ? err.message : String(err)
      }
    }

    return {
      upstreamRoot: this.upstreamRoot,
      version,
      branch,
      localCommit,
      remoteCommit,
      channel: this.channel,
      workingTreeClean,
      updateAvailable: Boolean(localCommit && remoteCommit && localCommit !== remoteCommit),
      checkedAt: Date.now(),
      lastUpdateAt: this.lastUpdateAt,
      ...(checkError ? { checkError } : {}),
    }
  }

  async applyUpdate(options?: { onBeforeUpdate?: () => Promise<void> }): Promise<UpstreamStatusReport> {
    if (this.activeUpdate) return this.activeUpdate
    this.activeUpdate = (async () => {
      const status = await this.checkStatus(true)
      if (!status.workingTreeClean) {
        throw new Error("Refusing update: upstream working tree has uncommitted changes")
      }
      if (!status.localCommit) {
        throw new Error("Cannot determine current upstream commit")
      }
      if (options?.onBeforeUpdate) {
        await options.onBeforeUpdate()
      }
      this.previousCommit = status.localCommit
      try {
        await execFileAsync("git", ["-C", this.upstreamRoot, "pull", "--ff-only", "origin", "main"], {
          timeout: 60_000,
        })
        const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm"
        await execFileAsync(pnpmCmd, ["install", "--frozen-lockfile"], { cwd: this.upstreamRoot, timeout: 300_000 })
        await execFileAsync(pnpmCmd, ["build"], { cwd: this.upstreamRoot, timeout: 900_000 })
        this.lastUpdateAt = Date.now()
        return this.checkStatus(false)
      } catch (err) {
        await this.rollback()
        throw err
      }
    })().finally(() => {
      this.activeUpdate = null
    })
    return this.activeUpdate
  }

  async rollback(): Promise<UpstreamStatusReport> {
    if (!this.previousCommit) {
      throw new Error("No previous upstream commit recorded for rollback")
    }
    await execFileAsync("git", ["-C", this.upstreamRoot, "checkout", this.previousCommit], { timeout: 15_000 })
    return this.checkStatus(false)
  }
}
