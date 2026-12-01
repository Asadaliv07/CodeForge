import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { redactSecrets } from "../lifecycle/process-supervisor.js"
import type { GatewayRuntimeStatus } from "../types.js"

const execFileAsync = promisify(execFile)

export interface RuntimeDetectionReport {
  readonly checkedAt: number
  readonly upstreamRoot: string
  readonly upstreamPresent: boolean
  readonly upstreamBuilt: boolean
  readonly upstreamVersion: string | null
  readonly upstreamCommit: string | null
  readonly nodeVersion: string | null
  readonly nodeCompatible: boolean
  readonly pnpmAvailable: boolean
  readonly pnpmVersion: string | null
  readonly port: number
  readonly portAvailable: boolean
  readonly stateDir: string
  readonly stateDirExists: boolean
  readonly configExists: boolean
  readonly envProvidersConfigured: readonly string[]
}

export interface DiagnosticsReport {
  readonly generatedAt: number
  readonly schemaVersion: 1
  readonly codeforgeVersion: string
  readonly platform: NodeJS.Platform
  readonly arch: string
  readonly runtime: RuntimeDetectionReport
  readonly gateway: GatewayRuntimeStatus
  readonly hostRssMb: number
  readonly recentLogs: readonly string[]
}

function isNodeCompatible(version: string | null): boolean {
  if (!version) return false
  const m = version.replace(/^v/, "").match(/^(\d+)\.(\d+)\./)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return (major === 24 && minor >= 16) || major >= 26
}

async function checkPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer()
    srv.once("error", () => resolve(false))
    srv.once("listening", () => {
      srv.close(() => resolve(true))
    })
    srv.listen(port, "127.0.0.1")
  })
}

export class OpenClawRuntimeDetector {
  constructor(
    private readonly upstreamRoot: string,
    private readonly port: number,
    private readonly stateDir?: string,
  ) {}

  async detect(): Promise<RuntimeDetectionReport> {
    const entryMjs = join(this.upstreamRoot, "openclaw.mjs")
    const distEntry = join(this.upstreamRoot, "dist", "entry.js")
    const pkgPath = join(this.upstreamRoot, "package.json")
    const upstreamPresent = existsSync(entryMjs)
    const upstreamBuilt = existsSync(distEntry)

    let upstreamVersion: string | null = null
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string }
        upstreamVersion = pkg.version ?? null
      } catch {
        upstreamVersion = null
      }
    }

    let upstreamCommit: string | null = null
    if (upstreamPresent) {
      try {
        const { stdout } = await execFileAsync("git", ["-C", this.upstreamRoot, "rev-parse", "HEAD"], { timeout: 3000 })
        upstreamCommit = stdout.trim() || null
      } catch {
        upstreamCommit = null
      }
    }

    let nodeVersion: string | null = null
    try {
      const { stdout } = await execFileAsync("node", ["-v"], { timeout: 3000 })
      nodeVersion = stdout.trim()
    } catch {
      nodeVersion = process.version ?? null
    }

    const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm"
    let pnpmVersion: string | null = null
    try {
      const { stdout } = await execFileAsync(pnpmCmd, ["-v"], { timeout: 3000 })
      pnpmVersion = stdout.trim() || null
    } catch {
      pnpmVersion = null
    }

    const resolvedStateDir = this.stateDir ?? join(homedir(), ".openclaw")
    const envProvidersConfigured = [
      process.env.ANTHROPIC_API_KEY ? "anthropic" : null,
      process.env.OPENAI_API_KEY ? "openai" : null,
      process.env.GEMINI_API_KEY ? "gemini" : null,
      process.env.OPENROUTER_API_KEY ? "openrouter" : null,
    ].filter((x): x is string => Boolean(x))

    return {
      checkedAt: Date.now(),
      upstreamRoot: this.upstreamRoot,
      upstreamPresent,
      upstreamBuilt,
      upstreamVersion,
      upstreamCommit,
      nodeVersion,
      nodeCompatible: isNodeCompatible(nodeVersion),
      pnpmAvailable: pnpmVersion !== null,
      pnpmVersion,
      port: this.port,
      portAvailable: await checkPortFree(this.port),
      stateDir: resolvedStateDir,
      stateDirExists: existsSync(resolvedStateDir),
      configExists: existsSync(join(resolvedStateDir, "openclaw.json")),
      envProvidersConfigured,
    }
  }

  async buildDiagnostics(gateway: GatewayRuntimeStatus, logs: readonly { stream: string; message: string }[]): Promise<DiagnosticsReport> {
    const runtime = await this.detect()
    return {
      generatedAt: Date.now(),
      schemaVersion: 1,
      codeforgeVersion: process.env.CODEFORGE_VERSION ?? "2.3.0",
      platform: process.platform,
      arch: process.arch,
      runtime,
      gateway,
      hostRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      recentLogs: logs.slice(-100).map((l) => redactSecrets(`[${l.stream}] ${l.message}`)),
    }
  }
}

