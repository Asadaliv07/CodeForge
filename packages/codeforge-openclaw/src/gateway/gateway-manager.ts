import { readFileSync } from "node:fs"
import { join } from "node:path"
import { OpenClawGatewayClient, type GatewayEvent } from "./gateway-client.js"
import { OpenClawProcessSupervisor } from "../lifecycle/process-supervisor.js"
import type { GatewayLogEntry, GatewayRuntimeStatus, OpenClawGatewayConfig } from "../types.js"

/**
 * Manages OpenClaw Gateway lifecycle, WebSocket RPC connection, health checks, and diagnostics.
 */
export class OpenClawGatewayManager {
  readonly supervisor: OpenClawProcessSupervisor
  readonly client: OpenClawGatewayClient
  private readonly config: OpenClawGatewayConfig
  private upstreamVersion: string | null = null
  private healthCache: {
    activeClients: number
    activeAgents: number
    activeSessions: number
    connectedChannels: number
  } = {
    activeClients: 0,
    activeAgents: 0,
    activeSessions: 0,
    connectedChannels: 0,
  }

  constructor(config: OpenClawGatewayConfig) {
    this.config = config
    this.supervisor = new OpenClawProcessSupervisor(config)
    this.client = new OpenClawGatewayClient({
      url: this.supervisor.getUrl(),
      token: this.supervisor.getToken(),
    })

    try {
      const pkg = JSON.parse(readFileSync(join(config.upstreamRoot, "package.json"), "utf8")) as { version?: string }
      this.upstreamVersion = pkg.version ?? null
    } catch {
      this.upstreamVersion = null
    }

    // Reconnect WS client automatically when supervisor recovers from a crash/restart
    this.supervisor.subscribe({
      onStateChange: (state) => {
        if (state === "running" && !this.client.isConnected()) {
          void this.reconnectLoop()
        } else if (state === "stopped" || state === "crashed") {
          this.client.disconnect()
        }
      },
    })
  }

  private reconnecting: Promise<void> | null = null

  private async reconnectLoop(): Promise<void> {
    if (this.reconnecting) return this.reconnecting
    this.reconnecting = (async () => {
      const deadline = Date.now() + 15_000
      while (Date.now() < deadline && this.supervisor.getState() === "running" && !this.client.isConnected()) {
        try {
          await this.client.connect(5_000)
          await this.refreshHealth()
          return
        } catch {
          await new Promise((r) => setTimeout(r, 400))
        }
      }
    })().finally(() => {
      this.reconnecting = null
    })
    return this.reconnecting
  }

  async start(): Promise<GatewayRuntimeStatus> {
    await this.supervisor.start()
    try {
      await this.client.connect(10_000)
      await this.refreshHealth()
    } catch {
      // Gateway process may still be warming up; status will reflect connected: false
    }
    return this.getStatus()
  }

  async stop(): Promise<GatewayRuntimeStatus> {
    this.client.disconnect()
    await this.supervisor.stop()
    return this.getStatus()
  }

  async restart(): Promise<GatewayRuntimeStatus> {
    this.client.disconnect()
    await this.supervisor.restart()
    try {
      await this.client.connect(10_000)
      await this.refreshHealth()
    } catch {
      // ignore initial connect error; health check will retry
    }
    return this.getStatus()
  }

  async rpc<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    if (this.supervisor.getState() !== "running") {
      throw new Error(`OpenClaw Gateway is not running (state=${this.supervisor.getState()})`)
    }
    const maxAttempts = 6
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await this.client.request<T>(method, params, options)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        const isWarming =
          /starting;\s*retry shortly|warming up|unavailable during gateway startup|prepared model runtime publication was superseded/i.test(
            msg,
          )
        if (!isWarming || attempt === maxAttempts || options?.signal?.aborted) {
          throw err
        }
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            options?.signal?.removeEventListener("abort", onAbort)
            resolve()
          }, 400 * attempt)
          const onAbort = () => {
            clearTimeout(timer)
            reject(new Error(`Gateway request ${method} aborted`))
          }
          options?.signal?.addEventListener("abort", onAbort, { once: true })
        })
      }
    }
    throw new Error(`OpenClaw Gateway RPC ${method} failed`)
  }

  onEvent(listener: (event: GatewayEvent) => void): () => void {
    return this.client.onEvent(listener)
  }

  getLogs(limit = 200): readonly GatewayLogEntry[] {
    return this.supervisor.getLogs(limit)
  }

  async refreshHealth(): Promise<GatewayRuntimeStatus> {
    if (this.supervisor.getState() === "running") {
      try {
        const [health, agents, sessions, channels] = await Promise.allSettled([
          this.client.request<Record<string, unknown>>("health", {}),
          this.client.request<{ agents?: unknown[] }>("agents.list", {}),
          this.client.request<{ sessions?: unknown[] }>("sessions.list", {}),
          this.client.request<{ channels?: Record<string, { connected?: boolean }> }>("channels.status", {}),
        ])
        if (health.status === "fulfilled" && health.value) {
          const clients = health.value.clients
          this.healthCache.activeClients = typeof clients === "number" ? clients : Array.isArray(clients) ? clients.length : 1
        }
        if (agents.status === "fulfilled" && Array.isArray(agents.value?.agents)) {
          this.healthCache.activeAgents = agents.value.agents.length
        }
        if (sessions.status === "fulfilled" && Array.isArray(sessions.value?.sessions)) {
          this.healthCache.activeSessions = sessions.value.sessions.length
        }
        if (channels.status === "fulfilled" && channels.value?.channels) {
          const vals = Object.values(channels.value.channels)
          this.healthCache.connectedChannels = vals.filter((c) => c?.connected).length
        }
      } catch {
        // Keep last known counts
      }
    }
    return this.getStatus()
  }

  getStatus(): GatewayRuntimeStatus {
    const startedAt = this.supervisor.getStartedAt()
    return {
      state: this.supervisor.getState(),
      connected: this.client.isConnected(),
      pid: this.supervisor.getPid(),
      port: this.config.port,
      url: this.supervisor.getUrl(),
      startedAt,
      uptimeMs: startedAt ? Date.now() - startedAt : 0,
      restartCount: this.supervisor.getRestartCount(),
      lastError: this.supervisor.getLastError(),
      upstreamVersion: this.upstreamVersion,
      protocolVersion: 4,
      activeClients: this.healthCache.activeClients,
      activeAgents: this.healthCache.activeAgents,
      activeSessions: this.healthCache.activeSessions,
      connectedChannels: this.healthCache.connectedChannels,
    }
  }
}
