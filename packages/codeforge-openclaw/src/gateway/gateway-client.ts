import { randomUUID } from "node:crypto"

const PROTOCOL_VERSION = 4

export interface GatewayEvent {
  readonly event: string
  readonly payload?: unknown
  readonly seq?: number
}

interface PendingRequest {
  resolve: (value: unknown) => void
  reject: (reason: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface GatewayRpcClientOptions {
  readonly url: string
  readonly token: string
  readonly clientName?: string
  readonly clientVersion?: string
  readonly requestTimeoutMs?: number
}

/**
 * Lightweight WebSocket JSON-RPC v4 client speaking OpenClaw's exact Gateway protocol:
 * 1. Awaits `connect.challenge` event
 * 2. Sends `connect` request with operator role + bearer token
 * 3. Correlates `req` / `res` frames and dispatches `event` frames
 */
export class OpenClawGatewayClient {
  private ws: WebSocket | null = null
  private connected = false
  private connecting: Promise<void> | null = null
  private pending = new Map<string, PendingRequest>()
  private eventListeners = new Set<(event: GatewayEvent) => void>()
  private closeListeners = new Set<(code: number, reason: string) => void>()
  private readonly opts: GatewayRpcClientOptions

  constructor(opts: GatewayRpcClientOptions) {
    this.opts = opts
  }

  isConnected(): boolean {
    return this.connected && this.ws?.readyState === WebSocket.OPEN
  }

  onEvent(listener: (event: GatewayEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onClose(listener: (code: number, reason: string) => void): () => void {
    this.closeListeners.add(listener)
    return () => this.closeListeners.delete(listener)
  }

  async connect(timeoutMs = 10_000): Promise<void> {
    if (this.isConnected()) return
    if (this.connecting) return this.connecting

    this.connecting = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.opts.url)
      this.ws = ws
      let handshakeSent = false
      let settled = false

      const finish = (err?: Error) => {
        if (settled) return
        settled = true
        clearTimeout(timeout)
        this.connecting = null
        if (err) {
          this.connected = false
          try {
            ws.close()
          } catch {
            // ignore
          }
          reject(err)
        } else {
          this.connected = true
          resolve()
        }
      }

      const timeout = setTimeout(() => {
        finish(new Error(`OpenClaw Gateway connect timeout after ${timeoutMs}ms`))
      }, timeoutMs)

      ws.addEventListener("message", (ev) => {
        let frame: Record<string, unknown>
        try {
          frame = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data)) as Record<string, unknown>
        } catch {
          return
        }

        if (frame.type === "event") {
          const eventName = String(frame.event ?? "")
          if (eventName === "connect.challenge" && !handshakeSent) {
            handshakeSent = true
            const reqId = randomUUID()
            this.pending.set(reqId, {
              resolve: () => finish(),
              reject: (err) => finish(err),
              timer: setTimeout(() => {
                this.pending.delete(reqId)
                finish(new Error("Gateway connect handshake timed out"))
              }, timeoutMs),
            })
            ws.send(
              JSON.stringify({
                type: "req",
                id: reqId,
                method: "connect",
                params: {
                  minProtocol: PROTOCOL_VERSION,
                  maxProtocol: PROTOCOL_VERSION,
                  client: {
                    id: this.opts.clientName ?? "gateway-client",
                    displayName: "CodeForge Unified OS",
                    version: this.opts.clientVersion ?? "2.3.0",
                    platform: process.platform,
                    mode: "backend",
                  },
                  role: "operator",
                  scopes: ["operator.admin", "operator.read", "operator.write", "operator.approvals", "operator.pairing"],
                  auth: { token: this.opts.token },
                },
              }),
            )
            return
          }

          const gatewayEvent: GatewayEvent = {
            event: eventName,
            payload: frame.payload,
            seq: typeof frame.seq === "number" ? frame.seq : undefined,
          }
          for (const listener of this.eventListeners) {
            listener(gatewayEvent)
          }
          return
        }

        if (frame.type === "res" && typeof frame.id === "string") {
          const entry = this.pending.get(frame.id)
          if (!entry) return
          this.pending.delete(frame.id)
          clearTimeout(entry.timer)
          if (frame.ok) {
            entry.resolve(frame.payload)
          } else {
            const errObj = frame.error as { message?: string; code?: string } | undefined
            entry.reject(new Error(errObj?.message ?? `Gateway RPC error (${errObj?.code ?? "unknown"})`))
          }
        }
      })

      ws.addEventListener("error", () => {
        if (!settled) {
          finish(new Error(`WebSocket connection error to ${this.opts.url}`))
        }
      })

      ws.addEventListener("close", (ev) => {
        this.connected = false
        this.ws = null
        for (const [id, pending] of this.pending.entries()) {
          clearTimeout(pending.timer)
          pending.reject(new Error(`Gateway connection closed (${ev.code})`))
          this.pending.delete(id)
        }
        if (!settled) {
          finish(new Error(`Gateway closed during handshake (${ev.code}: ${ev.reason})`))
        }
        for (const listener of this.closeListeners) {
          listener(ev.code, ev.reason)
        }
      })
    })

    return this.connecting
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
    options?: { timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    if (!this.isConnected()) {
      await this.connect()
    }
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw new Error("OpenClaw Gateway WebSocket is not open")
    }

    const id = randomUUID()
    const timeoutMs = options?.timeoutMs ?? this.opts.requestTimeoutMs ?? 30_000

    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        const entry = this.pending.get(id)
        if (entry) {
          this.pending.delete(id)
          clearTimeout(entry.timer)
          reject(new Error(`Gateway request ${method} aborted`))
        }
      }

      if (options?.signal?.aborted) {
        reject(new Error(`Gateway request ${method} aborted`))
        return
      }
      options?.signal?.addEventListener("abort", onAbort, { once: true })

      const timer = setTimeout(() => {
        this.pending.delete(id)
        options?.signal?.removeEventListener("abort", onAbort)
        reject(new Error(`Gateway request ${method} timed out after ${timeoutMs}ms`))
      }, timeoutMs)

      this.pending.set(id, {
        resolve: (val) => {
          options?.signal?.removeEventListener("abort", onAbort)
          resolve(val as T)
        },
        reject: (err) => {
          options?.signal?.removeEventListener("abort", onAbort)
          reject(err)
        },
        timer,
      })

      ws.send(JSON.stringify({ type: "req", id, method, params: params ?? {} }))
    })
  }

  disconnect(): void {
    this.connected = false
    if (this.ws) {
      try {
        this.ws.close(1000, "Client disconnect")
      } catch {
        // ignore
      }
      this.ws = null
    }
  }
}
