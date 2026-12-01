export type GatewayProcessState =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "restarting"
  | "crashed"

export interface OpenClawGatewayConfig {
  /** Absolute path to upstream/openclaw directory */
  readonly upstreamRoot: string
  /** Loopback port for the OpenClaw Gateway WebSocket & HTTP server */
  readonly port: number
  /** Bind mode (defaults to "loopback" for security) */
  readonly bind: "loopback" | "lan" | "tailnet" | "auto" | "custom"
  /** Optional explicit bearer token; generated via CSPRNG if omitted */
  readonly token?: string
  /** Auto-restart gateway on unexpected crash */
  readonly autoRestart: boolean
  /** Max consecutive crash restarts before entering crashed state */
  readonly maxRestarts: number
  /** Optional state/config home directory override */
  readonly stateDir?: string
  /** Node binary path (defaults to "node") */
  readonly nodeBin?: string
}

export interface GatewayLogEntry {
  readonly id: number
  readonly timestamp: number
  readonly level: "info" | "warn" | "error" | "debug"
  readonly stream: "stdout" | "stderr" | "supervisor"
  readonly message: string
}

export interface GatewayRuntimeStatus {
  readonly state: GatewayProcessState
  readonly connected: boolean
  readonly pid: number | null
  readonly port: number
  readonly url: string
  readonly startedAt: number | null
  readonly uptimeMs: number
  readonly restartCount: number
  readonly lastError: string | null
  readonly upstreamVersion: string | null
  readonly protocolVersion: number
  readonly activeClients: number
  readonly activeAgents: number
  readonly activeSessions: number
  readonly connectedChannels: number
}

export interface OpenClawAgentInfo {
  readonly id: string
  readonly name: string
  readonly isDefault?: boolean
  readonly model?: string
  readonly workspace?: string
  readonly emoji?: string
  readonly status?: "idle" | "running" | "error"
  readonly instructions?: string
  readonly skills?: readonly string[]
  readonly channelBindings?: readonly string[]
}

export interface OpenClawSessionLink {
  readonly id: string
  readonly openclawSessionKey: string
  readonly codeforgeSessionId: string
  readonly channel?: string
  readonly peerId?: string
  readonly agentId?: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly status: "active" | "paused" | "completed" | "failed"
}

export interface OpenClawChannelStatus {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly enabled: boolean
  readonly connected: boolean
  readonly accountId?: string
  readonly statusText: string
  readonly supportedOnPlatform: boolean
  readonly lastError?: string
}

export interface OpenClawMemoryEntry {
  readonly id: string
  readonly scope: "workspace" | "agent" | "session"
  readonly ownerId: string
  readonly path: string
  readonly title: string
  readonly preview: string
  readonly updatedAt: number
  readonly sizeBytes: number
}

export interface OpenClawSkillInfo {
  readonly key: string
  readonly name: string
  readonly description: string
  readonly source: "bundled" | "workspace" | "installed"
  readonly enabled: boolean
  readonly agentIds?: readonly string[]
  readonly path?: string
}

export interface OpenClawPluginInfo {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly kind: "channel" | "provider" | "tool" | "memory" | "extension"
  readonly enabled: boolean
  readonly permissions: readonly string[]
  readonly compatible: boolean
}

export interface OpenClawCronJob {
  readonly id: string
  readonly name: string
  readonly schedule: string
  readonly agentId?: string
  readonly prompt: string
  readonly enabled: boolean
  readonly delegateToCodeForge?: boolean
  readonly lastRunAt?: number
  readonly nextRunAt?: number
  readonly lastStatus?: "ok" | "error" | "running"
  readonly lastError?: string
}

export interface OpenClawDeviceInfo {
  readonly id: string
  readonly name: string
  readonly platform: string
  readonly paired: boolean
  readonly connected: boolean
  readonly capabilities: readonly string[]
  readonly lastSeenAt?: number
}

export type CrossEngineAction =
  | "openclaw:gateway.manage"
  | "openclaw:agent.execute"
  | "openclaw:channel.send"
  | "openclaw:channel.manage"
  | "openclaw:memory.read"
  | "openclaw:memory.write"
  | "openclaw:skill.manage"
  | "openclaw:plugin.manage"
  | "openclaw:cron.manage"
  | "openclaw:browser.use"
  | "openclaw:device.invoke"
  | "codeforge:delegate_coding"
  | "codeforge:file.read"
  | "codeforge:file.write"
  | "codeforge:terminal.exec"
  | "codeforge:session.inspect"

export type PermissionDecision = "allow" | "ask" | "deny"

export type PermissionScope = "once" | "session" | "temporary" | "permanent" | "deny"

export interface PermissionGrant {
  readonly id: string
  readonly subjectType: "agent" | "plugin" | "tool" | "channel"
  readonly subjectId: string
  readonly action: CrossEngineAction
  readonly decision: PermissionDecision
  readonly scope?: PermissionScope
  readonly sessionId?: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly expiresAt?: number
  readonly reason?: string
}

export interface PendingPermissionRequest {
  readonly id: string
  readonly sourceEngine: "openclaw" | "codeforge"
  readonly targetEngine: "openclaw" | "codeforge"
  readonly subjectType: PermissionGrant["subjectType"]
  readonly subjectId: string
  readonly sessionId?: string
  readonly action: CrossEngineAction
  readonly resource?: string
  readonly reason: string
  readonly requestedAt: number
  readonly status: "pending" | "approved" | "denied"
}

export interface MemorySearchResult {
  readonly mode: "semantic" | "fts-only" | "workspace-fallback"
  readonly entries: readonly OpenClawMemoryEntry[]
  readonly warning?: string
}

export interface CrossEngineAuditEntry {
  readonly id: string
  readonly timestamp: number
  readonly sourceEngine: "openclaw" | "codeforge"
  readonly targetEngine: "openclaw" | "codeforge"
  readonly subjectId: string
  readonly action: CrossEngineAction
  readonly decision: PermissionDecision
  readonly allowed: boolean
  readonly reason: string
}

export interface CodingDelegationRequest {
  readonly requestId: string
  readonly openclawSessionKey: string
  readonly openclawAgentId: string
  readonly channel?: string
  readonly peerId?: string
  readonly workspaceDir: string
  readonly prompt: string
  readonly model?: string
}

export interface CodingDelegationResult {
  readonly requestId: string
  readonly codeforgeSessionId: string
  readonly status: "completed" | "failed" | "cancelled" | "denied"
  readonly summary: string
  readonly error?: string
  readonly durationMs: number
}
