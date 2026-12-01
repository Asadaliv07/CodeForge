import { spawn, type ChildProcess } from "node:child_process"
import { randomBytes } from "node:crypto"
import { chmodSync, existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { GatewayLogEntry, GatewayProcessState, OpenClawGatewayConfig } from "../types.js"

const MAX_LOG_ENTRIES = 500

const SECRET_PATTERNS: Array<{ pattern: RegExp; keepPrefix: boolean }> = [
  { pattern: /(OPENCLAW_GATEWAY_TOKEN=)[^\s]+/gi, keepPrefix: true },
  { pattern: /(Bearer\s+)[A-Za-z0-9._-]+/gi, keepPrefix: true },
  { pattern: /(Authorization\s*:\s*)[^\r\n]+/gi, keepPrefix: true },
  { pattern: /(x-(?:goog-)?api-key\s*[:=]\s*)[^\s,;]+/gi, keepPrefix: true },
  { pattern: /((?:Set-)?Cookie\s*:\s*)[^\r\n]+/gi, keepPrefix: true },
  {
    pattern:
      /((?:password|secret|client_secret|private_key|api_key|apikey|access_token|refresh_token|token)\s*=\s*)[^\s&;"']+/gi,
    keepPrefix: true,
  },
  {
    pattern:
      /("(?:api_?key|access_?token|refresh_?token|auth_?token|gateway_?token|token|password|secret|client_?secret|private_?key|authorization)"\s*:\s*")[^"]+(?=")/gi,
    keepPrefix: true,
  },
  { pattern: /(--token\s+)[^\s]+/gi, keepPrefix: true },
  { pattern: /sk-[A-Za-z0-9_-]{10,}/g, keepPrefix: false },
  { pattern: /AIza[A-Za-z0-9_-]{20,}/g, keepPrefix: false },
  { pattern: /xoxb-[A-Za-z0-9-]+/g, keepPrefix: false },
  { pattern: /\d{8,10}:[A-Za-z0-9_-]{30,}/g, keepPrefix: false }, // Telegram bot tokens
]

const SENSITIVE_OBJECT_KEY_RE = /^(api_?key|access_?token|refresh_?token|auth_?token|gateway_?token|token|password|secret|client_?secret|private_?key|authorization|cookie|set-cookie)$/i

export function redactSecrets(input: string): string {
  let result = input
  for (const { pattern, keepPrefix } of SECRET_PATTERNS) {
    result = result.replace(pattern, (_match, prefix) =>
      keepPrefix && typeof prefix === "string" ? `${prefix}[REDACTED]` : "[REDACTED]",
    )
  }
  return result
}

export function redactObjectSecrets<T>(value: T): T {
  if (typeof value === "string") return redactSecrets(value) as T
  if (Array.isArray(value)) return value.map((item) => redactObjectSecrets(item)) as T
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_OBJECT_KEY_RE.test(k) && typeof v === "string") {
        out[k] = "[REDACTED]"
      } else {
        out[k] = redactObjectSecrets(v)
      }
    }
    return out as T
  }
  return value
}

export function hardenCredentialStoragePermissions(stateDir: string): {
  hardenedPaths: number
  errors: string[]
} {
  if (!stateDir || !existsSync(stateDir) || process.platform === "win32") {
    return { hardenedPaths: 0, errors: [] }
  }
  let hardenedPaths = 0
  const errors: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 4) return
    try {
      chmodSync(dir, 0o700)
      hardenedPaths += 1
    } catch (err) {
      errors.push(redactSecrets(err instanceof Error ? err.message : String(err)))
      return
    }
    let entries: import("node:fs").Dirent[]
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const fullPath = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === "agents" || entry.name === "agent" || depth === 1) {
          walk(fullPath, depth + 1)
        }
      } else if (entry.isFile() && (entry.name === "auth-profiles.json" || entry.name === "openclaw.json")) {
        try {
          chmodSync(fullPath, 0o600)
          hardenedPaths += 1
        } catch (err) {
          errors.push(redactSecrets(err instanceof Error ? err.message : String(err)))
        }
      }
    }
  }
  walk(stateDir, 0)
  return { hardenedPaths, errors }
}

export interface SupervisorListener {
  onStateChange?: (state: GatewayProcessState, error: string | null) => void
  onLog?: (entry: GatewayLogEntry) => void
}

/**
 * Supervises the isolated OpenClaw Node.js Gateway process.
 * Ensures independent startup, shutdown, crash isolation, secret redaction, and restart recovery.
 */
export class OpenClawProcessSupervisor {
  private child: ChildProcess | null = null
  private state: GatewayProcessState = "stopped"
  private startedAt: number | null = null
  private restartCount = 0
  private lastError: string | null = null
  private stopping = false
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private logs: GatewayLogEntry[] = []
  private logSeq = 0
  private readonly token: string
  private readonly config: OpenClawGatewayConfig
  private readonly listeners = new Set<SupervisorListener>()

  constructor(config: OpenClawGatewayConfig) {
    this.config = config
    this.token = config.token ?? randomBytes(24).toString("hex")
  }

  getToken(): string {
    return this.token
  }

  getPort(): number {
    return this.config.port
  }

  getUrl(): string {
    return `ws://127.0.0.1:${this.config.port}`
  }

  getHttpUrl(): string {
    return `http://127.0.0.1:${this.config.port}`
  }

  getState(): GatewayProcessState {
    return this.state
  }

  getPid(): number | null {
    return this.child?.pid ?? null
  }

  getStartedAt(): number | null {
    return this.startedAt
  }

  getRestartCount(): number {
    return this.restartCount
  }

  getLastError(): string | null {
    return this.lastError
  }

  getLogs(limit = 200): readonly GatewayLogEntry[] {
    return this.logs.slice(-limit)
  }

  subscribe(listener: SupervisorListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setState(next: GatewayProcessState, error: string | null = null) {
    this.state = next
    this.lastError = error
    for (const l of this.listeners) {
      l.onStateChange?.(next, error)
    }
  }

  private appendLog(level: GatewayLogEntry["level"], stream: GatewayLogEntry["stream"], raw: string) {
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0)
    for (const line of lines) {
      const entry: GatewayLogEntry = {
        id: ++this.logSeq,
        timestamp: Date.now(),
        level,
        stream,
        message: redactSecrets(line),
      }
      this.logs.push(entry)
      if (this.logs.length > MAX_LOG_ENTRIES) {
        this.logs.shift()
      }
      for (const l of this.listeners) {
        l.onLog?.(entry)
      }
    }
  }

  async start(): Promise<void> {
    if (this.state === "running" || this.state === "starting") return
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }

    const entrypoint = join(this.config.upstreamRoot, "openclaw.mjs")
    if (!existsSync(entrypoint)) {
      const err = `OpenClaw entrypoint not found at ${entrypoint}`
      this.setState("crashed", err)
      throw new Error(err)
    }

    this.stopping = false
    this.setState("starting", null)
    if (this.config.stateDir) {
      hardenCredentialStoragePermissions(this.config.stateDir)
    }
    this.appendLog("info", "supervisor", `Starting OpenClaw Gateway on 127.0.0.1:${this.config.port}`)

    const args = [
      entrypoint,
      "gateway",
      "run",
      "--port",
      String(this.config.port),
      "--bind",
      this.config.bind,
      "--auth",
      "token",
      "--allow-unconfigured",
    ]

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      OPENCLAW_GATEWAY_TOKEN: this.token,
    }
    if (this.config.stateDir) {
      env.OPENCLAW_STATE_DIR = this.config.stateDir
    }

    const nodeBin = this.config.nodeBin ?? "node"
    const child = spawn(nodeBin, args, {
      cwd: this.config.upstreamRoot,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    })

    this.child = child
    this.startedAt = Date.now()

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8")
      this.appendLog("info", "stdout", text)
      if (this.state === "starting" && (text.includes("listening on") || text.includes("Gateway") || text.includes("ws://"))) {
        this.setState("running", null)
      }
    })

    child.stderr?.on("data", (chunk: Buffer) => {
      this.appendLog("warn", "stderr", chunk.toString("utf8"))
    })

    child.on("error", (err) => {
      this.appendLog("error", "supervisor", `Gateway process error: ${err.message}`)
      this.child = null
      this.startedAt = null
      this.setState("crashed", err.message)
      this.scheduleRestartIfEnabled()
    })

    child.on("exit", (code, signal) => {
      this.child = null
      this.startedAt = null
      if (this.stopping) {
        this.appendLog("info", "supervisor", `Gateway stopped cleanly (code=${code ?? "null"}, signal=${signal ?? "null"})`)
        this.setState("stopped", null)
        return
      }
      const msg = `Gateway exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"})`
      this.appendLog("error", "supervisor", msg)
      this.setState("crashed", msg)
      this.scheduleRestartIfEnabled()
    })

    // Poll TCP port readiness up to 15s so start() resolves when Gateway accepts connections
    await this.waitForPortReady(15_000)
    if (this.getState() === "starting") {
      this.setState("running", null)
    }
  }

  private async waitForPortReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.state === "crashed" || this.state === "stopped" || this.stopping) {
        return
      }
      try {
        const res = await fetch(`${this.getHttpUrl()}/health`, { signal: AbortSignal.timeout(800) }).catch(() => null)
        if (res) return
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 250))
    }
  }

  private scheduleRestartIfEnabled() {
    if (!this.config.autoRestart || this.stopping) return
    if (this.restartCount >= this.config.maxRestarts) {
      this.appendLog("error", "supervisor", `Max restarts (${this.config.maxRestarts}) reached; staying in crashed state`)
      return
    }
    this.restartCount += 1
    const delayMs = Math.min(1000 * 2 ** (this.restartCount - 1), 15_000)
    this.setState("restarting", this.lastError)
    this.appendLog("warn", "supervisor", `Scheduling Gateway restart #${this.restartCount} in ${delayMs}ms`)
    this.restartTimer = setTimeout(() => {
      void this.start().catch((err) => {
        this.appendLog("error", "supervisor", `Restart failed: ${err instanceof Error ? err.message : String(err)}`)
      })
    }, delayMs)
  }

  async stop(timeoutMs = 5_000): Promise<void> {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (!this.child) {
      this.setState("stopped", null)
      return
    }
    this.stopping = true
    this.setState("stopping", null)
    this.appendLog("info", "supervisor", "Stopping OpenClaw Gateway...")

    const proc = this.child
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL")
        } catch {
          // ignore
        }
        resolve()
      }, timeoutMs)

      proc.once("exit", () => {
        clearTimeout(killTimer)
        resolve()
      })

      try {
        proc.kill("SIGTERM")
      } catch {
        clearTimeout(killTimer)
        resolve()
      }
    })

    this.child = null
    this.startedAt = null
    this.setState("stopped", null)
  }

  async restart(): Promise<void> {
    this.restartCount = 0
    await this.stop()
    await this.start()
  }
}
