async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText)
    throw new Error(text || `Request failed (${res.status})`)
  }
  return (await res.json()) as T
}

export interface GatewayRuntimeStatus {
  state: "stopped" | "starting" | "running" | "stopping" | "restarting" | "crashed"
  connected: boolean
  pid: number | null
  port: number
  url: string
  startedAt: number | null
  uptimeMs: number
  restartCount: number
  lastError: string | null
  upstreamVersion: string | null
  protocolVersion: number
  activeClients: number
  activeAgents: number
  activeSessions: number
  connectedChannels: number
}

export const openclawApi = {
  getStatus: () => requestJson<GatewayRuntimeStatus>("/api/openclaw/status"),
  startGateway: () => requestJson<GatewayRuntimeStatus>("/api/openclaw/gateway/start", { method: "POST" }),
  stopGateway: () => requestJson<GatewayRuntimeStatus>("/api/openclaw/gateway/stop", { method: "POST" }),
  restartGateway: () => requestJson<GatewayRuntimeStatus>("/api/openclaw/gateway/restart", { method: "POST" }),
  getLogs: () => requestJson<{ logs: Array<{ id: number; timestamp: number; level: string; stream: string; message: string }> }>("/api/openclaw/gateway/logs"),
  listAgents: () => requestJson<{ agents: Array<{ id: string; name: string; isDefault?: boolean; model?: string; workspace?: string; emoji?: string; status?: string }> }>("/api/openclaw/agents"),
  getAgent: (agentId: string) =>
    requestJson<{ agent: { id: string; name: string; isDefault?: boolean; model?: string; workspace?: string; emoji?: string; status?: string } }>(`/api/openclaw/agents/${encodeURIComponent(agentId)}`),
  createAgent: (body: { name: string; model?: string; workspace?: string; emoji?: string }) =>
    requestJson<{ agent: { id: string; name: string } }>("/api/openclaw/agents", { method: "POST", body: JSON.stringify(body) }),
  updateAgent: (body: { agentId: string; name?: string; model?: string | null; workspace?: string; emoji?: string }) =>
    requestJson<{ updated: boolean; agentId: string }>("/api/openclaw/agents/update", { method: "POST", body: JSON.stringify(body) }),
  deleteAgent: (body: { agentId: string; deleteFiles?: boolean }) =>
    requestJson<{ deleted: boolean; agentId: string }>("/api/openclaw/agents/delete", { method: "POST", body: JSON.stringify(body) }),
  sendChat: (body: { sessionKey: string; message: string; agentId?: string; model?: string; idempotencyKey?: string }) =>
    requestJson("/api/openclaw/agents/chat", { method: "POST", body: JSON.stringify(body) }),
  abortChat: (body: { sessionKey: string; runId?: string }) =>
    requestJson("/api/openclaw/agents/chat/abort", { method: "POST", body: JSON.stringify(body) }),
  getChatHistory: (body: { sessionKey: string; limit?: number }) =>
    requestJson<{ messages: unknown[] }>("/api/openclaw/agents/chat/history", { method: "POST", body: JSON.stringify(body) }),
  setAgentModel: (body: { agentId: string; model: string }) =>
    requestJson<{ updated: boolean; agentId: string; model: string }>("/api/openclaw/agents/model", { method: "POST", body: JSON.stringify(body) }),
  listChannels: () => requestJson<{ channels: Array<{ id: string; name: string; enabled: boolean; connected: boolean; statusText: string; supportedOnPlatform: boolean; lastError?: string }> }>("/api/openclaw/channels"),
  toggleChannel: (body: { channelId: string; enabled: boolean; accountId?: string }) =>
    requestJson("/api/openclaw/channels/toggle", { method: "POST", body: JSON.stringify(body) }),
  sendChannelMessage: (body: { channel: string; target: string; message: string }) =>
    requestJson("/api/openclaw/channels/send", { method: "POST", body: JSON.stringify(body) }),
  listMemory: () => requestJson<{ entries: Array<{ id: string; scope: string; ownerId: string; title: string; preview: string; updatedAt: number }> }>("/api/openclaw/memory"),
  searchMemory: (body: { query: string; agentId?: string }) =>
    requestJson<{ mode: "semantic" | "fts-only" | "workspace-fallback"; warning?: string; entries: Array<{ id: string; scope: string; ownerId: string; title: string; preview: string; updatedAt: number }> }>("/api/openclaw/memory/search", { method: "POST", body: JSON.stringify(body) }),
  listSkills: () => requestJson<{ skills: Array<{ key: string; name: string; description: string; source: string; enabled: boolean }> }>("/api/openclaw/skills"),
  toggleSkill: (body: { skillKey: string; enabled: boolean }) =>
    requestJson("/api/openclaw/skills/toggle", { method: "POST", body: JSON.stringify(body) }),
  listPlugins: () => requestJson<{ plugins: Array<{ id: string; name: string; version: string; description: string; kind: string; enabled: boolean; compatible: boolean }> }>("/api/openclaw/plugins"),
  togglePlugin: (body: { pluginId: string; enabled: boolean }) =>
    requestJson("/api/openclaw/plugins/toggle", { method: "POST", body: JSON.stringify(body) }),
  listAutomation: () =>
    requestJson<{
      jobs: Array<{
        id: string
        name: string
        schedule: string
        scheduleKind?: string
        tz?: string
        agentId?: string
        prompt: string
        enabled: boolean
        lastRunAt?: number
        nextRunAt?: number
        lastStatus?: string
        lastError?: string
      }>
      history: Array<Record<string, unknown>>
      status?: Record<string, unknown> | null
    }>("/api/openclaw/automation"),
  createAutomation: (body: {
    name: string
    schedule?: string
    scheduleKind?: "cron" | "every" | "at"
    everyMs?: number
    tz?: string
    prompt: string
    agentId?: string
    model?: string
    sessionTarget?: "main" | "isolated"
    wakeMode?: "next-heartbeat" | "now"
    deleteAfterRun?: boolean
    description?: string
    enabled?: boolean
  }) => requestJson("/api/openclaw/automation", { method: "POST", body: JSON.stringify(body) }),
  updateAutomation: (body: {
    jobId: string
    name?: string
    enabled?: boolean
    schedule?: string
    scheduleKind?: "cron" | "every" | "at"
    everyMs?: number
    tz?: string
    prompt?: string
    agentId?: string
    description?: string
  }) => requestJson("/api/openclaw/automation/update", { method: "POST", body: JSON.stringify(body) }),
  getAutomationRuns: (body: { jobId?: string; limit?: number }) =>
    requestJson<{ entries: Array<Record<string, unknown>> }>("/api/openclaw/automation/runs", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  runAutomation: (jobId: string) =>
    requestJson("/api/openclaw/automation/run", { method: "POST", body: JSON.stringify({ jobId }) }),
  toggleAutomation: (jobId: string, enabled: boolean) =>
    requestJson("/api/openclaw/automation/toggle", { method: "POST", body: JSON.stringify({ jobId, enabled }) }),
  deleteAutomation: (jobId: string) =>
    requestJson("/api/openclaw/automation/delete", { method: "POST", body: JSON.stringify({ jobId }) }),
  listDevices: () => requestJson<{ devices: Array<{ id: string; name: string; platform: string; paired: boolean; connected: boolean; capabilities: string[] }>; capabilities: Record<string, unknown> }>("/api/openclaw/devices"),
  listTools: () => requestJson<{ tools: Array<{ name: string; description: string; source: string; permission: string }> }>("/api/openclaw/tools"),
  listProviders: () => requestJson<{ models: Array<{ id: string; provider: string; name: string; contextWindow?: number }> }>("/api/openclaw/providers"),
  getPermissions: () => requestJson<{ policy: { profile: string; paused: boolean; lockdown: boolean }; grants: Array<{ id: string; subjectType: string; subjectId: string; action: string; decision: string; expiresAt?: number; reason?: string }>; audit: Array<{ id: string; timestamp: number; sourceEngine: string; targetEngine: string; subjectId: string; action: string; decision: string; allowed: boolean; reason: string }> }>("/api/openclaw/permissions"),
  setPolicy: (body: { profile?: "strict" | "balanced" | "autonomous" | "custom"; paused?: boolean; lockdown?: boolean }) =>
    requestJson("/api/openclaw/permissions/policy", { method: "POST", body: JSON.stringify(body) }),
  setGrant: (body: { subjectType: "agent" | "plugin" | "tool" | "channel"; subjectId: string; action: string; decision: "allow" | "ask" | "deny"; expiresAt?: number; reason?: string }) =>
    requestJson("/api/openclaw/permissions/grant", { method: "POST", body: JSON.stringify(body) }),
  revokeGrant: (id: string) =>
    requestJson("/api/openclaw/permissions/revoke", { method: "POST", body: JSON.stringify({ id }) }),
  delegateCoding: (body: { openclawSessionKey: string; openclawAgentId: string; workspaceDir: string; prompt: string; channel?: string; peerId?: string }) =>
    requestJson("/api/openclaw/unified/delegate", { method: "POST", body: JSON.stringify(body) }),
  listDelegations: () => requestJson<{ delegations: Array<{ requestId: string; codeforgeSessionId: string; status: string; summary: string; durationMs: number }>; sessions: Array<{ id: string; openclawSessionKey: string; codeforgeSessionId: string; status: string }> }>("/api/openclaw/unified/delegations"),
  detectRuntime: () => requestJson<{ upstreamPresent: boolean; upstreamBuilt: boolean; upstreamVersion: string | null; upstreamCommit: string | null; nodeVersion: string | null; nodeCompatible: boolean; pnpmAvailable: boolean; port: number; portAvailable: boolean; configExists: boolean; envProvidersConfigured: string[] }>("/api/openclaw/runtime/detect"),
  getDiagnostics: () => requestJson<Record<string, unknown>>("/api/openclaw/diagnostics"),
  listBackups: () => requestJson<{ backups: Array<{ id: string; createdAt: number; sha256: string; grantCount: number; sessionLinkCount: number; valid: boolean }> }>("/api/openclaw/backup"),
  createBackup: () => requestJson<{ backup: { id: string } }>("/api/openclaw/backup/create", { method: "POST" }),
  restoreBackup: (id: string) => requestJson<{ restored: boolean }>("/api/openclaw/backup/restore", { method: "POST", body: JSON.stringify({ id }) }),
  getUpstreamStatus: () => requestJson<{ version: string | null; branch: string | null; localCommit: string | null; channel?: "stable" | "preview"; workingTreeClean: boolean; updateAvailable: boolean }>("/api/openclaw/upstream"),
  getInstallStatus: () => requestJson<{ state: string; diskFreeMb: number | null; metadata: { version: string | null; commit: string | null; lastError: string | null }; detection: { upstreamPresent: boolean; upstreamBuilt: boolean; nodeCompatible: boolean; pnpmAvailable: boolean } }>("/api/openclaw/install/status"),
  runInstall: (forceRebuild = false) => requestJson("/api/openclaw/install/run", { method: "POST", body: JSON.stringify({ forceRebuild }) }),
  recoverInstall: () => requestJson("/api/openclaw/install/recover", { method: "POST" }),
  uninstallRuntime: (removeUserData = false) => requestJson("/api/openclaw/install/uninstall", { method: "POST", body: JSON.stringify({ removeUserData }) }),
  listPendingPermissions: () => requestJson<{ pending: Array<{ id: string; sourceEngine: string; targetEngine: string; subjectId: string; action: string; resource?: string; reason: string; requestedAt: number }> }>("/api/openclaw/permissions/pending"),
  resolvePendingPermission: (body: { id: string; decision: "allow" | "deny"; scope?: "once" | "session" | "temporary" | "permanent" | "deny"; expiresAt?: number }) =>
    requestJson("/api/openclaw/permissions/pending/resolve", { method: "POST", body: JSON.stringify(body) }),
  testProvider: (body: { provider: "openai" | "anthropic" | "gemini" | "openai-compatible"; apiKey: string; baseUrl?: string; model?: string }) =>
    requestJson<{ state: string; ok: boolean; latencyMs: number; discoveredModels: string[]; error?: string }>("/api/openclaw/providers/test", { method: "POST", body: JSON.stringify(body) }),
  getProviderAuthStatus: () =>
    requestJson<{
      ts: number
      providers: Array<{
        provider: string
        displayName: string
        status: string
        hasApiKey: boolean
        nativeAuth?: string
      }>
    }>("/api/openclaw/providers/auth"),
  setProviderApiKey: (body: { provider: string; apiKey: string; agentId?: string }) =>
    requestJson<{ provider: string; profileId: string; warning?: string }>("/api/openclaw/providers/auth/key", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  logoutProvider: (body: { provider: string; agentId?: string }) =>
    requestJson<{ provider: string; removedProfiles: number; warning?: string }>("/api/openclaw/providers/auth/logout", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  previewBackup: (id: string) => requestJson<{ id: string; activeGrantCount: number; expiredGrantsFiltered: number; sessionLinkCount: number }>("/api/openclaw/backup/preview", { method: "POST", body: JSON.stringify({ id }) }),
  deleteBackup: (id: string) => requestJson<{ deleted: boolean }>("/api/openclaw/backup/delete", { method: "POST", body: JSON.stringify({ id }) }),
  listGatewaySessions: () =>
    requestJson<{
      sessions: Array<{
        key: string
        agentId?: string
        displayName?: string
        label?: string
        model?: string
        updatedAt?: number
        syncState: "synced" | "upstream_only" | "local_only"
      }>
      links: Array<{ id: string; openclawSessionKey: string; codeforgeSessionId: string; agentId?: string; status: string }>
    }>("/api/openclaw/sessions"),
  createGatewaySession: (body: {
    key?: string
    agentId?: string
    label?: string
    displayName?: string
    idempotencyKey?: string
  }) =>
    requestJson<{ key: string; agentId?: string }>("/api/openclaw/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchGatewaySession: (body: { key: string; agentId?: string; label?: string | null; model?: string | null }) =>
    requestJson<{ patched: boolean; key: string }>("/api/openclaw/sessions/patch", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  resetGatewaySession: (body: { key: string; agentId?: string; reason?: "reset" | "new" }) =>
    requestJson<{ reset: boolean; key: string }>("/api/openclaw/sessions/reset", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteGatewaySession: (body: { key: string; agentId?: string; deleteTranscript?: boolean }) =>
    requestJson<{ deletedUpstream: boolean; deletedLocal: boolean }>("/api/openclaw/sessions/delete", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  reconcileSessions: (body: { adoptUpstream?: boolean }) =>
    requestJson<{ synced: string[]; upstreamOnly: string[]; localOnly: string[]; adoptedCount: number }>(
      "/api/openclaw/sessions/reconcile",
      { method: "POST", body: JSON.stringify(body) },
    ),
}
