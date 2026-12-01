import { createSignal, For, onMount, Show } from "solid-js"
import { useNavigate, useParams } from "@solidjs/router"
import { Button } from "@opencode/ui/button"
import { ScrollView } from "@opencode/ui/scroll-view"
import { openclawApi, type GatewayRuntimeStatus } from "./api"
import { OpenClawSetupWizard } from "./wizard"

export type OpenClawSectionId =
  | "dashboard"
  | "wizard"
  | "coding"
  | "assistant"
  | "agents"
  | "gateway"
  | "channels"
  | "memory"
  | "skills"
  | "plugins"
  | "automation"
  | "devices"
  | "providers"
  | "permissions"
  | "logs"
  | "settings"

const NAV_SECTIONS: Array<{ id: OpenClawSectionId; label: string }> = [
  { id: "dashboard", label: "Dashboard" },
  { id: "wizard", label: "Setup Wizard" },
  { id: "coding", label: "Coding Workspace" },
  { id: "assistant", label: "Personal Assistant" },
  { id: "agents", label: "Agent Manager" },
  { id: "gateway", label: "Gateway Manager" },
  { id: "channels", label: "Channels" },
  { id: "memory", label: "Memory Center" },
  { id: "skills", label: "Skills Manager" },
  { id: "plugins", label: "Plugin Marketplace" },
  { id: "automation", label: "Automation Center" },
  { id: "devices", label: "Device Manager" },
  { id: "providers", label: "Provider Manager" },
  { id: "permissions", label: "Permission Center" },
  { id: "logs", label: "Logs & Diagnostics" },
  { id: "settings", label: "Integration Settings" },
]

export function OpenClawScreen() {
  const params = useParams<{ section?: string }>()
  const navigate = useNavigate()
  const activeSection = (): OpenClawSectionId => {
    const s = params.section as OpenClawSectionId | undefined
    return NAV_SECTIONS.some((n) => n.id === s) ? s! : "dashboard"
  }

  const [status, setStatus] = createSignal<GatewayRuntimeStatus | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  const [busy, setBusy] = createSignal(false)
  const [logs, setLogs] = createSignal<Array<{ id: number; timestamp: number; level: string; stream: string; message: string }>>([])
  const [agents, setAgents] = createSignal<Array<{ id: string; name: string; isDefault?: boolean; model?: string; workspace?: string; emoji?: string; status?: string }>>([])
  const [selectedAgentId, setSelectedAgentId] = createSignal("main")
  const [editingAgent, setEditingAgent] = createSignal<{ agentId: string; name: string; model: string; workspace: string } | null>(null)
  const [newAgent, setNewAgent] = createSignal({ name: "", model: "", workspace: "" })
  const [confirmDeleteAgentId, setConfirmDeleteAgentId] = createSignal<string | null>(null)
  const [agentMsg, setAgentMsg] = createSignal<string | null>(null)
  const [channels, setChannels] = createSignal<Array<{ id: string; name: string; enabled: boolean; connected: boolean; statusText: string; supportedOnPlatform: boolean }>>([])
  const [skills, setSkills] = createSignal<Array<{ key: string; name: string; description: string; source: string; enabled: boolean }>>([])
  const [plugins, setPlugins] = createSignal<Array<{ id: string; name: string; version: string; description: string; kind: string; enabled: boolean }>>([])
  const [jobs, setJobs] = createSignal<Array<{ id: string; name: string; schedule: string; scheduleKind?: string; tz?: string; agentId?: string; prompt: string; enabled: boolean; lastRunAt?: number; nextRunAt?: number; lastStatus?: string; lastError?: string }>>([])
  const [jobHistory, setJobHistory] = createSignal<Array<Record<string, unknown>>>([])
  const [schedulerStatus, setSchedulerStatus] = createSignal<Record<string, unknown> | null>(null)
  const [newJob, setNewJob] = createSignal({
    name: "",
    scheduleKind: "cron" as "cron" | "every" | "at",
    schedule: "0 9 * * *",
    everyMs: 3600000,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    agentId: "main",
    prompt: "",
  })
  const [editingJob, setEditingJob] = createSignal<{ jobId: string; name: string; schedule: string; tz: string; prompt: string; agentId: string } | null>(null)
  const [selectedRunDetail, setSelectedRunDetail] = createSignal<Record<string, unknown> | null>(null)
  const [confirmDeleteJobId, setConfirmDeleteJobId] = createSignal<string | null>(null)
  const [memory, setMemory] = createSignal<Array<{ id: string; title: string; preview: string; scope: string }>>([])
  const [memoryQuery, setMemoryQuery] = createSignal("")
  const [memoryMode, setMemoryMode] = createSignal<string | null>(null)
  const [memoryWarning, setMemoryWarning] = createSignal<string | null>(null)
  const [devices, setDevices] = createSignal<Array<{ id: string; name: string; platform: string; connected: boolean }>>([])
  const [tools, setTools] = createSignal<Array<{ name: string; description: string; source: string }>>([])
  const [models, setModels] = createSignal<Array<{ id: string; provider: string; name: string }>>([])
  const [permissions, setPermissions] = createSignal<{
    policy: { profile: string; paused: boolean; lockdown: boolean }
    grants: Array<{ id: string; subjectType: string; subjectId: string; action: string; decision: string }>
    audit: Array<{ id: string; timestamp: number; sourceEngine: string; targetEngine: string; action: string; decision: string; reason: string }>
  } | null>(null)
  const [delegations, setDelegations] = createSignal<Array<{ requestId: string; codeforgeSessionId: string; status: string; summary: string }>>([])
  const [backups, setBackups] = createSignal<Array<{ id: string; createdAt: number; grantCount: number; sessionLinkCount: number; valid: boolean }>>([])
  const [upstreamInfo, setUpstreamInfo] = createSignal<{ version: string | null; branch: string | null; localCommit: string | null; workingTreeClean: boolean } | null>(null)
  const [installInfo, setInstallInfo] = createSignal<{ state: string; diskFreeMb: number | null; metadata: { lastError: string | null } } | null>(null)
  const [pendingPerms, setPendingPerms] = createSignal<Array<{ id: string; sourceEngine: string; subjectId: string; action: string; reason: string }>>([])
  const [providerTestInput, setProviderTestInput] = createSignal({ provider: "openai" as "openai" | "anthropic" | "gemini" | "openai-compatible", apiKey: "", baseUrl: "", model: "" })
  const [providerTestResult, setProviderTestResult] = createSignal<{ state: string; ok: boolean; latencyMs: number; error?: string; discoveredModels: string[] } | null>(null)
  const [providerAuth, setProviderAuth] = createSignal<Array<{ provider: string; displayName: string; status: string; hasApiKey: boolean; nativeAuth?: string }>>([])
  const [providerAuthMsg, setProviderAuthMsg] = createSignal<string | null>(null)
  const [selectedModel, setSelectedModel] = createSignal("")
  const [logFilter, setLogFilter] = createSignal<"all" | "stdout" | "stderr" | "supervisor">("all")
  const [diagExport, setDiagExport] = createSignal<string | null>(null)

  const [chatInput, setChatInput] = createSignal("")
  const [chatReply, setChatReply] = createSignal("")
  const [chatActive, setChatActive] = createSignal(false)
  const [chatHistory, setChatHistory] = createSignal<Array<Record<string, unknown>>>([])
  const [gwSessions, setGwSessions] = createSignal<Array<{ key: string; agentId?: string; displayName?: string; label?: string; model?: string; syncState: string }>>([])
  const [activeSessionKey, setActiveSessionKey] = createSignal<string | null>(null)
  const [confirmResetSession, setConfirmResetSession] = createSignal(false)
  const [confirmDeleteSessionKey, setConfirmDeleteSessionKey] = createSignal<string | null>(null)
  const [sessionSyncMsg, setSessionSyncMsg] = createSignal<string | null>(null)
  let chatSeq = 0

  const assistantSessionKey = () => activeSessionKey() ?? `codeforge:assistant:${selectedAgentId() || "main"}`

  async function refreshAll() {
    setError(null)
    try {
      const [st, sk, pl, perm, del] = await Promise.all([
        openclawApi.getStatus(),
        openclawApi.listSkills(),
        openclawApi.listPlugins(),
        openclawApi.getPermissions(),
        openclawApi.listDelegations(),
      ])
      setStatus(st)
      setSkills(sk.skills)
      setPlugins(pl.plugins)
      setPermissions(perm)
      setDelegations(del.delegations)

      if (st.state === "running" && st.connected) {
        const [ag, ch, jb, dv, tl, md, pa, gs] = await Promise.allSettled([
          openclawApi.listAgents(),
          openclawApi.listChannels(),
          openclawApi.listAutomation(),
          openclawApi.listDevices(),
          openclawApi.listTools(),
          openclawApi.listProviders(),
          openclawApi.getProviderAuthStatus(),
          openclawApi.listGatewaySessions(),
        ])
        if (ag.status === "fulfilled") setAgents(ag.value.agents)
        if (ch.status === "fulfilled") setChannels(ch.value.channels)
        if (jb.status === "fulfilled") {
          setJobs(jb.value.jobs)
          setJobHistory(jb.value.history)
          setSchedulerStatus(jb.value.status ?? null)
        }
        if (dv.status === "fulfilled") setDevices(dv.value.devices)
        if (tl.status === "fulfilled") setTools(tl.value.tools)
        if (md.status === "fulfilled") setModels(md.value.models)
        if (pa.status === "fulfilled") setProviderAuth(pa.value.providers)
        if (gs.status === "fulfilled") setGwSessions(gs.value.sessions)
      }

      const [lg, mem, bk, up, inst, pend] = await Promise.allSettled([
        openclawApi.getLogs(),
        openclawApi.listMemory(),
        openclawApi.listBackups(),
        openclawApi.getUpstreamStatus(),
        openclawApi.getInstallStatus(),
        openclawApi.listPendingPermissions(),
      ])
      if (lg.status === "fulfilled") setLogs(lg.value.logs)
      if (mem.status === "fulfilled") setMemory(mem.value.entries)
      if (bk.status === "fulfilled") setBackups(bk.value.backups)
      if (up.status === "fulfilled") setUpstreamInfo(up.value)
      if (inst.status === "fulfilled") setInstallInfo(inst.value)
      if (pend.status === "fulfilled") setPendingPerms(pend.value.pending)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  onMount(() => {
    void refreshAll()
  })

  async function runGatewayAction(action: () => Promise<GatewayRuntimeStatus>) {
    setBusy(true)
    setError(null)
    try {
      const next = await action()
      setStatus(next)
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleSendAssistant() {
    const msg = chatInput().trim()
    if (!msg) return
    const seq = ++chatSeq
    const sessionKey = assistantSessionKey()
    const agentId = selectedAgentId() || "main"
    setBusy(true)
    setChatActive(true)
    setError(null)
    try {
      const res = await openclawApi.sendChat({
        sessionKey,
        agentId,
        message: msg,
        ...(selectedModel() ? { model: selectedModel() } : {}),
      })
      if (seq === chatSeq) {
        setChatReply(JSON.stringify(res, null, 2))
        setChatInput("")
        const hist = await openclawApi.getChatHistory({ sessionKey, limit: 50 }).catch(() => null)
        if (hist && seq === chatSeq) setChatHistory(hist.messages as Array<Record<string, unknown>>)
      }
    } catch (e) {
      if (seq === chatSeq) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (seq === chatSeq) {
        setChatActive(false)
        setBusy(false)
      }
    }
  }

  async function handleAbortAssistant() {
    const seq = ++chatSeq
    setError(null)
    try {
      await openclawApi.abortChat({ sessionKey: assistantSessionKey() })
    } catch (e) {
      if (seq === chatSeq) setError(e instanceof Error ? e.message : String(e))
    } finally {
      setChatActive(false)
      setBusy(false)
    }
  }

  async function handleLoadHistory() {
    setBusy(true)
    setError(null)
    try {
      const res = await openclawApi.getChatHistory({ sessionKey: assistantSessionKey(), limit: 50 })
      setChatHistory(res.messages as Array<Record<string, unknown>>)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateAgent() {
    const input = newAgent()
    if (!input.name.trim()) {
      setError("Agent name is required")
      return
    }
    setBusy(true)
    setError(null)
    setAgentMsg(null)
    try {
      const created = await openclawApi.createAgent({
        name: input.name.trim(),
        ...(input.model.trim() ? { model: input.model.trim() } : {}),
        ...(input.workspace.trim() ? { workspace: input.workspace.trim() } : {}),
      })
      setNewAgent({ name: "", model: "", workspace: "" })
      setAgentMsg(`Created agent "${created.agent.name}" (${created.agent.id})`)
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdateAgent() {
    const edit = editingAgent()
    if (!edit) return
    if (!edit.name.trim()) {
      setError("Agent name is required")
      return
    }
    setBusy(true)
    setError(null)
    setAgentMsg(null)
    try {
      await openclawApi.updateAgent({
        agentId: edit.agentId,
        name: edit.name.trim(),
        model: edit.model.trim() ? edit.model.trim() : null,
        ...(edit.workspace.trim() ? { workspace: edit.workspace.trim() } : {}),
      })
      setAgentMsg(`Updated agent "${edit.agentId}"`)
      setEditingAgent(null)
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteAgent(agentId: string) {
    setBusy(true)
    setError(null)
    setAgentMsg(null)
    try {
      await openclawApi.deleteAgent({ agentId, deleteFiles: false })
      setConfirmDeleteAgentId(null)
      if (selectedAgentId() === agentId) setSelectedAgentId("main")
      setAgentMsg(`Deleted agent "${agentId}" (session/workspace files preserved)`)
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveProviderKey() {
    const input = providerTestInput()
    if (!input.apiKey.trim()) {
      setError("API key is required")
      return
    }
    setBusy(true)
    setError(null)
    setProviderAuthMsg(null)
    try {
      const res = await openclawApi.setProviderApiKey({ provider: input.provider, apiKey: input.apiKey })
      setProviderTestInput((p) => ({ ...p, apiKey: "" }))
      setProviderAuthMsg(`Saved credential profile for ${res.provider}${res.warning ? ` (${res.warning})` : ""}`)
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function handleMemorySearch() {
    setBusy(true)
    setError(null)
    try {
      const res = await openclawApi.searchMemory({ query: memoryQuery() })
      setMemory(res.entries)
      setMemoryMode(res.mode)
      setMemoryWarning(res.warning ?? null)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function runAction(fn: () => Promise<unknown>) {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await refreshAll()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      class={`
        mx-[var(--shell-inline-inset,8px)] mb-[var(--shell-bottom-inset,8px)] mt-[var(--shell-top-inset,8px)]
        flex min-h-0 flex-1 overflow-hidden rounded-[10px]
        border border-v2-border-border-muted bg-v2-background-bg-base shadow-[var(--v2-elevation-raised)]
      `}
    >
      <aside class="w-56 shrink-0 border-r border-v2-border-border-muted p-3 flex flex-col gap-1 overflow-y-auto">
        <div class="px-2 py-1.5 text-12-medium text-text-weak uppercase tracking-wider">CodeForge AI OS</div>
        <For each={NAV_SECTIONS}>
          {(item) => (
            <button
              type="button"
              onClick={() => navigate(item.id === "dashboard" ? "/openclaw" : `/openclaw/${item.id}`)}
              class={`text-left px-2.5 py-1.5 rounded-md text-13-regular transition-colors ${
                activeSection() === item.id
                  ? "bg-surface-base-hover text-text-strong font-medium"
                  : "text-text-weak hover:text-text-base hover:bg-surface-base-hover/50"
              }`}
            >
              {item.label}
            </button>
          )}
        </For>
        <div class="mt-auto pt-3 border-t border-v2-border-border-muted">
          <Button size="small" variant="ghost" class="w-full justify-start" onClick={() => navigate("/")}>
            ← Back to Home
          </Button>
        </div>
      </aside>

      <ScrollView class="min-h-0 flex-1 p-6">
        <div class="mx-auto max-w-5xl flex flex-col gap-6">
          <header class="flex items-center justify-between gap-4 border-b border-v2-border-border-muted pb-4">
            <div>
              <h1 class="text-18-medium text-text-strong">
                {NAV_SECTIONS.find((s) => s.id === activeSection())?.label}
              </h1>
              <p class="text-13-regular text-text-weak">
                Dual-Engine Runtime: CodeForge (OpenCode) + OpenClaw {status()?.upstreamVersion ?? "2026.11.10"}
              </p>
            </div>
            <div class="flex items-center gap-2">
              <Button size="small" variant="outline" disabled={busy()} onClick={() => void refreshAll()}>
                Refresh
              </Button>
              <Show
                when={status()?.state === "running"}
                fallback={
                  <Button size="small" variant="contrast" disabled={busy()} onClick={() => void runGatewayAction(openclawApi.startGateway)}>
                    Start Gateway
                  </Button>
                }
              >
                <Button size="small" variant="outline" disabled={busy()} onClick={() => void runGatewayAction(openclawApi.restartGateway)}>
                  Restart
                </Button>
                <Button size="small" variant="ghost" disabled={busy()} onClick={() => void runGatewayAction(openclawApi.stopGateway)}>
                  Stop
                </Button>
              </Show>
            </div>
          </header>

          <Show when={error()}>
            <div class="rounded-md border border-border-critical-base bg-surface-critical-base/10 px-3 py-2 text-13-regular text-text-critical-base">
              {error()}
            </div>
          </Show>

          <Show when={activeSection() === "wizard"}>
            <OpenClawSetupWizard onComplete={() => navigate("/openclaw")} />
          </Show>

          <Show when={activeSection() === "dashboard" || activeSection() === "gateway"}>
            <div class="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div class="rounded-lg border border-v2-border-border-muted p-3">
                <div class="text-12-regular text-text-weak">Runtime / Gateway</div>
                <div class="text-16-medium text-text-strong mt-1">{installInfo()?.state ?? status()?.state ?? "unknown"}</div>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-3">
                <div class="text-12-regular text-text-weak">RPC Connection</div>
                <div class="text-16-medium text-text-strong mt-1">{status()?.connected ? "Connected" : "Disconnected"}</div>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-3">
                <div class="text-12-regular text-text-weak">Active Agents / Sessions</div>
                <div class="text-16-medium text-text-strong mt-1">
                  {status()?.activeAgents ?? 0} / {status()?.activeSessions ?? 0}
                </div>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-3">
                <div class="text-12-regular text-text-weak">Disk Free / Skills</div>
                <div class="text-16-medium text-text-strong mt-1">
                  {installInfo()?.diskFreeMb ?? "?"} MB / {skills().length}
                </div>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <Button size="small" variant="outline" disabled={busy()} onClick={() => void runAction(() => openclawApi.runInstall(false))}>
                Verify / Install Runtime
              </Button>
              <Button size="small" variant="outline" disabled={busy()} onClick={() => void runAction(openclawApi.recoverInstall)}>
                Recover Runtime
              </Button>
            </div>
          </Show>

          <Show when={activeSection() === "coding"}>
            <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-3">
              <div class="text-14-medium text-text-strong">CodeForge Coding Engine</div>
              <p class="text-13-regular text-text-weak">
                Launch or resume a full CodeForge coding session with LSP, terminal, file edits, and MCP.
              </p>
              <div class="flex gap-2">
                <Button size="small" variant="contrast" onClick={() => navigate("/new-session")}>
                  Open Coding Session
                </Button>
                <Button size="small" variant="outline" onClick={() => navigate("/")}>
                  View Projects
                </Button>
              </div>
            </div>
          </Show>

          <Show when={activeSection() === "assistant"}>
            <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-3">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="text-14-medium text-text-strong">
                  OpenClaw Personal Assistant • Active Agent: <span class="font-mono">{selectedAgentId()}</span>
                </div>
                <div class="flex flex-wrap gap-2">
                  <select
                    value={selectedAgentId()}
                    onChange={(e) => {
                      setSelectedAgentId(e.currentTarget.value)
                      setChatReply("")
                      setChatHistory([])
                    }}
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-12-regular"
                  >
                    <For each={agents().length > 0 ? agents() : [{ id: "main", name: "main" }]}>
                      {(ag) => <option value={ag.id}>{ag.name} ({ag.id})</option>}
                    </For>
                  </select>
                  <select
                    value={selectedModel()}
                    onChange={(e) => setSelectedModel(e.currentTarget.value)}
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-12-regular"
                  >
                    <option value="">Agent default model</option>
                    <For each={models()}>
                      {(m) => <option value={`${m.provider}/${m.id}`}>{m.provider}/{m.id}</option>}
                    </For>
                  </select>
                  <Button size="small" variant="outline" disabled={busy()} onClick={() => void handleLoadHistory()}>
                    History
                  </Button>
                </div>
              </div>
              <div class="flex gap-2">
                <input
                  type="text"
                  value={chatInput()}
                  onInput={(e) => setChatInput(e.currentTarget.value)}
                  placeholder={`Ask ${selectedAgentId()}...`}
                  class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-3 py-1.5 text-13-regular text-text-base"
                />
                <Button size="small" variant="contrast" disabled={busy()} onClick={() => void handleSendAssistant()}>
                  {chatActive() ? "Sending..." : "Send"}
                </Button>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={!chatActive()}
                  onClick={() => void handleAbortAssistant()}
                >
                  Cancel
                </Button>
              </div>
              <Show when={chatReply()}>
                <pre class="rounded-md bg-surface-base-hover p-3 text-12-regular overflow-x-auto">{chatReply()}</pre>
              </Show>
              <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-v2-border-border-muted">
                <div class="text-12-medium text-text-weak">
                  Session Lifecycle ({assistantSessionKey()})
                </div>
                <div class="flex flex-wrap gap-2">
                  <Button
                    size="small"
                    variant="outline"
                    disabled={busy()}
                    onClick={() =>
                      void runAction(async () => {
                        const created = await openclawApi.createGatewaySession({
                          agentId: selectedAgentId() || "main",
                          label: `Assistant (${selectedAgentId() || "main"})`,
                        })
                        setActiveSessionKey(created.key)
                        setChatHistory([])
                        setSessionSyncMsg(`Created synchronized session ${created.key}`)
                      })
                    }
                  >
                    New Session
                  </Button>
                  <Button
                    size="small"
                    variant="outline"
                    disabled={busy()}
                    onClick={() =>
                      void runAction(async () => {
                        const r = await openclawApi.reconcileSessions({ adoptUpstream: true })
                        setSessionSyncMsg(
                          `Synced: ${r.synced.length} • Adopted: ${r.adoptedCount} • Local-only: ${r.localOnly.length}`,
                        )
                      })
                    }
                  >
                    Reconcile
                  </Button>
                  <Show
                    when={confirmResetSession()}
                    fallback={
                      <Button size="small" variant="ghost" disabled={busy()} onClick={() => setConfirmResetSession(true)}>
                        Reset
                      </Button>
                    }
                  >
                    <Button
                      size="small"
                      variant="contrast"
                      disabled={busy()}
                      onClick={() =>
                        void runAction(async () => {
                          await openclawApi.resetGatewaySession({
                            key: assistantSessionKey(),
                            agentId: selectedAgentId() || "main",
                          })
                          setConfirmResetSession(false)
                          setChatHistory([])
                          setChatReply("")
                          setSessionSyncMsg(`Reset session ${assistantSessionKey()} (context cleared)`)
                        })
                      }
                    >
                      Confirm Reset
                    </Button>
                    <Button size="small" variant="ghost" onClick={() => setConfirmResetSession(false)}>
                      Cancel
                    </Button>
                  </Show>
                </div>
              </div>
              <Show when={sessionSyncMsg()}>
                <div class="text-12-regular text-text-strong">{sessionSyncMsg()}</div>
              </Show>
              <Show when={gwSessions().length > 0}>
                <div class="flex flex-col gap-1">
                  <For each={gwSessions()}>
                    {(s) => (
                      <div class="flex items-center justify-between rounded-md border border-v2-border-border-muted px-2.5 py-1.5 text-12-regular">
                        <button
                          type="button"
                          class="text-left hover:underline"
                          onClick={() => {
                            setActiveSessionKey(s.key)
                            if (s.agentId) setSelectedAgentId(s.agentId)
                            void handleLoadHistory()
                          }}
                        >
                          <span class="font-mono">{s.key}</span> ({s.agentId ?? "main"} • {s.syncState})
                        </button>
                        <Show
                          when={confirmDeleteSessionKey() === s.key}
                          fallback={
                            <Button size="small" variant="ghost" onClick={() => setConfirmDeleteSessionKey(s.key)}>
                              Delete
                            </Button>
                          }
                        >
                          <div class="flex gap-1">
                            <Button
                              size="small"
                              variant="contrast"
                              disabled={busy()}
                              onClick={() =>
                                void runAction(async () => {
                                  await openclawApi.deleteGatewaySession({ key: s.key, agentId: s.agentId, deleteTranscript: false })
                                  setConfirmDeleteSessionKey(null)
                                  if (activeSessionKey() === s.key) setActiveSessionKey(null)
                                  setSessionSyncMsg(`Removed session ${s.key} (transcript files preserved)`)
                                })
                              }
                            >
                              Confirm (Keep Transcript)
                            </Button>
                            <Button size="small" variant="ghost" onClick={() => setConfirmDeleteSessionKey(null)}>
                              Cancel
                            </Button>
                          </div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
              <div class="flex flex-col gap-1.5 pt-2 border-t border-v2-border-border-muted">
                <div class="text-12-medium text-text-weak">Conversation History ({assistantSessionKey()})</div>
                <For each={chatHistory()} fallback={<div class="text-12-regular text-text-weak">No messages loaded yet.</div>}>
                  {(m) => (
                    <div class="rounded-md bg-surface-base-hover p-2 text-12-regular">
                      <span class="font-medium">{String(m.role ?? "message")}</span>:{" "}
                      <span>{typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? m)}</span>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={activeSection() === "agents"}>
            <div class="flex flex-col gap-4">
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                <div class="text-14-medium text-text-strong">Create OpenClaw Agent</div>
                <div class="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newAgent().name}
                    onInput={(e) => setNewAgent((a) => ({ ...a, name: e.currentTarget.value }))}
                    placeholder="Agent name (required)"
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <input
                    type="text"
                    value={newAgent().model}
                    onInput={(e) => setNewAgent((a) => ({ ...a, model: e.currentTarget.value }))}
                    placeholder="Model (optional, e.g. openai/gpt-4o)"
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <input
                    type="text"
                    value={newAgent().workspace}
                    onInput={(e) => setNewAgent((a) => ({ ...a, workspace: e.currentTarget.value }))}
                    placeholder="Workspace path (optional)"
                    class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <Button size="small" variant="contrast" disabled={busy()} onClick={() => void handleCreateAgent()}>
                    Create Agent
                  </Button>
                </div>
                <Show when={agentMsg()}>
                  <div class="text-12-regular text-text-strong">{agentMsg()}</div>
                </Show>
              </div>

              <Show when={editingAgent()}>
                <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                  <div class="text-14-medium text-text-strong">Edit Agent: {editingAgent()!.agentId}</div>
                  <div class="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={editingAgent()!.name}
                      onInput={(e) => setEditingAgent((prev) => (prev ? { ...prev, name: e.currentTarget.value } : null))}
                      placeholder="Name"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <input
                      type="text"
                      value={editingAgent()!.model}
                      onInput={(e) => setEditingAgent((prev) => (prev ? { ...prev, model: e.currentTarget.value } : null))}
                      placeholder="Model (leave blank for default)"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <input
                      type="text"
                      value={editingAgent()!.workspace}
                      onInput={(e) => setEditingAgent((prev) => (prev ? { ...prev, workspace: e.currentTarget.value } : null))}
                      placeholder="Workspace"
                      class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <Button size="small" variant="contrast" disabled={busy()} onClick={() => void handleUpdateAgent()}>
                      Save
                    </Button>
                    <Button size="small" variant="ghost" onClick={() => setEditingAgent(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              </Show>

              <div class="flex flex-col gap-2">
                <For each={agents()} fallback={<div class="text-13-regular text-text-weak">Start Gateway to inspect OpenClaw agents.</div>}>
                  {(agent) => (
                    <div class="rounded-lg border border-v2-border-border-muted p-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-14-medium text-text-strong">
                          {agent.emoji ? `${agent.emoji} ` : ""}{agent.name}
                          {agent.isDefault ? " (default)" : ""}
                        </div>
                        <div class="text-12-regular text-text-weak">
                          ID: {agent.id} • Model: {agent.model ?? "default"}
                          {agent.workspace ? ` • Workspace: ${agent.workspace}` : ""}
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center gap-2">
                        <Button
                          size="small"
                          variant="outline"
                          onClick={() => {
                            setSelectedAgentId(agent.id)
                            navigate("/openclaw/assistant")
                          }}
                        >
                          Use in Assistant
                        </Button>
                        <Button
                          size="small"
                          variant="outline"
                          onClick={() =>
                            setEditingAgent({
                              agentId: agent.id,
                              name: agent.name,
                              model: agent.model ?? "",
                              workspace: agent.workspace ?? "",
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Show when={!agent.isDefault && agent.id !== "main"}>
                          <Show
                            when={confirmDeleteAgentId() === agent.id}
                            fallback={
                              <Button size="small" variant="ghost" onClick={() => setConfirmDeleteAgentId(agent.id)}>
                                Delete
                              </Button>
                            }
                          >
                            <Button
                              size="small"
                              variant="contrast"
                              disabled={busy()}
                              onClick={() => void handleDeleteAgent(agent.id)}
                            >
                              Confirm Delete
                            </Button>
                            <Button size="small" variant="ghost" onClick={() => setConfirmDeleteAgentId(null)}>
                              Cancel
                            </Button>
                          </Show>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={activeSection() === "channels"}>
            <div class="flex flex-col gap-2">
              <For each={channels()} fallback={<div class="text-13-regular text-text-weak">Start Gateway to manage messaging channels.</div>}>
                {(ch) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3 flex items-center justify-between">
                    <div>
                      <div class="text-14-medium text-text-strong">{ch.name}</div>
                      <div class="text-12-regular text-text-weak">{ch.statusText} • {ch.supportedOnPlatform ? "Supported" : "Unsupported on OS"}</div>
                    </div>
                    <Button
                      size="small"
                      variant="outline"
                      onClick={() => void openclawApi.toggleChannel({ channelId: ch.id, enabled: !ch.connected }).then(refreshAll)}
                    >
                      {ch.connected ? "Disconnect" : "Connect"}
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "memory"}>
            <div class="flex flex-col gap-3">
              <div class="flex gap-2">
                <input
                  type="text"
                  value={memoryQuery()}
                  onInput={(e) => setMemoryQuery(e.currentTarget.value)}
                  placeholder="Search agent/workspace memory..."
                  class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-3 py-1.5 text-13-regular text-text-base"
                />
                <Button size="small" variant="contrast" disabled={busy()} onClick={() => void handleMemorySearch()}>
                  Search
                </Button>
              </div>
              <Show when={memoryMode()}>
                <div class="text-12-regular text-text-weak">
                  Search mode: <strong>{memoryMode()}</strong> {memoryWarning() ? `— ${memoryWarning()}` : ""}
                </div>
              </Show>
              <For each={memory()} fallback={<div class="text-13-regular text-text-weak">No workspace memory files indexed yet.</div>}>
                {(m) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3">
                    <div class="text-14-medium text-text-strong">{m.title}</div>
                    <div class="text-12-regular text-text-weak mt-1">{m.preview}</div>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "skills"}>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
              <For each={skills()}>
                {(skill) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                      <div class="text-13-medium text-text-strong truncate">{skill.name}</div>
                      <div class="text-12-regular text-text-weak truncate">{skill.description}</div>
                    </div>
                    <Button
                      size="small"
                      variant="outline"
                      disabled={busy()}
                      onClick={() => void runAction(() => openclawApi.toggleSkill({ skillKey: skill.key, enabled: !skill.enabled }))}
                    >
                      {skill.enabled ? "Disable" : "Enable"}
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "plugins"}>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
              <For each={plugins()}>
                {(plugin) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                      <div class="text-13-medium text-text-strong truncate">{plugin.name} ({plugin.version})</div>
                      <div class="text-12-regular text-text-weak mt-0.5 truncate">{plugin.kind} • {plugin.description}</div>
                    </div>
                    <Button
                      size="small"
                      variant="outline"
                      disabled={busy()}
                      onClick={() => void runAction(() => openclawApi.togglePlugin({ pluginId: plugin.id, enabled: !plugin.enabled }))}
                    >
                      {plugin.enabled ? "Disable" : "Enable"}
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "automation"}>
            <div class="flex flex-col gap-4">
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div class="text-14-medium text-text-strong">Automation & Scheduler Overview</div>
                  <div class="text-12-regular text-text-weak">
                    Jobs: {jobs().length} ({jobs().filter((j) => j.enabled).length} enabled) • Recent runs: {jobHistory().length}
                    {schedulerStatus()?.nextWakeAtMs ? ` • Next wake: ${new Date(Number(schedulerStatus()!.nextWakeAtMs)).toLocaleString()}` : ""}
                  </div>
                </div>
              </div>

              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                <div class="text-14-medium text-text-strong">Create Scheduled Automation</div>
                <div class="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newJob().name}
                    onInput={(e) => setNewJob((j) => ({ ...j, name: e.currentTarget.value }))}
                    placeholder="Job name (required)"
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <select
                    value={newJob().scheduleKind}
                    onChange={(e) => setNewJob((j) => ({ ...j, scheduleKind: e.currentTarget.value as "cron" | "every" | "at" }))}
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  >
                    <option value="cron">Cron expression</option>
                    <option value="every">Interval (ms)</option>
                    <option value="at">One-time (ISO)</option>
                  </select>
                  <Show
                    when={newJob().scheduleKind === "every"}
                    fallback={
                      <input
                        type="text"
                        value={newJob().schedule}
                        onInput={(e) => setNewJob((j) => ({ ...j, schedule: e.currentTarget.value }))}
                        placeholder={newJob().scheduleKind === "at" ? "2026-12-01T09:00:00Z" : "0 9 * * *"}
                        class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                      />
                    }
                  >
                    <input
                      type="number"
                      value={newJob().everyMs}
                      onInput={(e) => setNewJob((j) => ({ ...j, everyMs: Number(e.currentTarget.value) }))}
                      placeholder="Interval ms (>=1000)"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                  </Show>
                  <input
                    type="text"
                    value={newJob().tz}
                    onInput={(e) => setNewJob((j) => ({ ...j, tz: e.currentTarget.value }))}
                    placeholder="IANA Timezone (e.g. UTC)"
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <select
                    value={newJob().agentId}
                    onChange={(e) => setNewJob((j) => ({ ...j, agentId: e.currentTarget.value }))}
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  >
                    <For each={agents().length > 0 ? agents() : [{ id: "main", name: "main" }]}>
                      {(ag) => <option value={ag.id}>{ag.name} ({ag.id})</option>}
                    </For>
                  </select>
                </div>
                <div class="flex gap-2">
                  <input
                    type="text"
                    value={newJob().prompt}
                    onInput={(e) => setNewJob((j) => ({ ...j, prompt: e.currentTarget.value }))}
                    placeholder="Prompt / task instructions (required)"
                    class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  />
                  <Button
                    size="small"
                    variant="contrast"
                    disabled={busy()}
                    onClick={() =>
                      void runAction(async () => {
                        const j = newJob()
                        await openclawApi.createAutomation({
                          name: j.name,
                          scheduleKind: j.scheduleKind,
                          ...(j.scheduleKind === "every" ? { everyMs: j.everyMs } : { schedule: j.schedule }),
                          ...(j.scheduleKind === "cron" && j.tz.trim() ? { tz: j.tz.trim() } : {}),
                          agentId: j.agentId,
                          prompt: j.prompt,
                        })
                        setNewJob((prev) => ({ ...prev, name: "", prompt: "" }))
                      })
                    }
                  >
                    Create Job
                  </Button>
                </div>
              </div>

              <Show when={editingJob()}>
                <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                  <div class="text-14-medium text-text-strong">Edit Job: {editingJob()!.jobId}</div>
                  <div class="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={editingJob()!.name}
                      onInput={(e) => setEditingJob((p) => (p ? { ...p, name: e.currentTarget.value } : null))}
                      placeholder="Name"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <input
                      type="text"
                      value={editingJob()!.schedule}
                      onInput={(e) => setEditingJob((p) => (p ? { ...p, schedule: e.currentTarget.value } : null))}
                      placeholder="Cron expression"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <input
                      type="text"
                      value={editingJob()!.tz}
                      onInput={(e) => setEditingJob((p) => (p ? { ...p, tz: e.currentTarget.value } : null))}
                      placeholder="Timezone"
                      class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <input
                      type="text"
                      value={editingJob()!.prompt}
                      onInput={(e) => setEditingJob((p) => (p ? { ...p, prompt: e.currentTarget.value } : null))}
                      placeholder="Prompt"
                      class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                    />
                    <Button
                      size="small"
                      variant="contrast"
                      disabled={busy()}
                      onClick={() =>
                        void runAction(async () => {
                          const e = editingJob()!
                          await openclawApi.updateAutomation({
                            jobId: e.jobId,
                            name: e.name,
                            ...(e.schedule.trim() ? { scheduleKind: "cron", schedule: e.schedule, ...(e.tz.trim() ? { tz: e.tz } : {}) } : {}),
                            prompt: e.prompt,
                            agentId: e.agentId,
                          })
                          setEditingJob(null)
                        })
                      }
                    >
                      Save
                    </Button>
                    <Button size="small" variant="ghost" onClick={() => setEditingJob(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              </Show>

              <div class="flex flex-col gap-2">
                <For each={jobs()} fallback={<div class="text-13-regular text-text-weak">No scheduled cron jobs or start Gateway to view jobs.</div>}>
                  {(job) => (
                    <div class="rounded-lg border border-v2-border-border-muted p-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-14-medium text-text-strong">
                          {job.name} {!job.enabled ? "(paused)" : ""}
                        </div>
                        <div class="text-12-regular text-text-weak">
                          {job.schedule} • Agent: {job.agentId ?? "main"} • {job.prompt}
                          {job.lastStatus ? ` • Last: ${job.lastStatus}` : ""}
                          {job.lastError ? ` (${job.lastError})` : ""}
                        </div>
                        <Show when={job.nextRunAt}>
                          <div class="text-11-regular text-text-weak">
                            Next run: {new Date(job.nextRunAt!).toLocaleString()}
                          </div>
                        </Show>
                      </div>
                      <div class="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="small"
                          variant="outline"
                          onClick={() =>
                            setEditingJob({
                              jobId: job.id,
                              name: job.name,
                              schedule: "",
                              tz: job.tz ?? "",
                              prompt: job.prompt,
                              agentId: job.agentId ?? "main",
                            })
                          }
                        >
                          Edit
                        </Button>
                        <Button size="small" variant="outline" disabled={busy()} onClick={() => void runAction(() => openclawApi.toggleAutomation(job.id, !job.enabled))}>
                          {job.enabled ? "Pause" : "Resume"}
                        </Button>
                        <Button size="small" variant="outline" disabled={busy()} onClick={() => void runAction(() => openclawApi.runAutomation(job.id))}>
                          Run Now
                        </Button>
                        <Button
                          size="small"
                          variant="outline"
                          disabled={busy()}
                          onClick={() =>
                            void openclawApi
                              .getAutomationRuns({ jobId: job.id, limit: 25 })
                              .then((r) => setJobHistory(r.entries))
                              .catch((e) => setError(String(e)))
                          }
                        >
                          Runs
                        </Button>
                        <Show
                          when={confirmDeleteJobId() === job.id}
                          fallback={
                            <Button size="small" variant="ghost" onClick={() => setConfirmDeleteJobId(job.id)}>
                              Delete
                            </Button>
                          }
                        >
                          <Button
                            size="small"
                            variant="contrast"
                            disabled={busy()}
                            onClick={() =>
                              void runAction(async () => {
                                await openclawApi.deleteAutomation(job.id)
                                setConfirmDeleteJobId(null)
                              })
                            }
                          >
                            Confirm Delete
                          </Button>
                          <Button size="small" variant="ghost" onClick={() => setConfirmDeleteJobId(null)}>
                            Cancel
                          </Button>
                        </Show>
                      </div>
                    </div>
                  )}
                </For>
              </div>

              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                <div class="text-14-medium text-text-strong">Execution History</div>
                <For each={jobHistory()} fallback={<div class="text-12-regular text-text-weak">No execution records yet.</div>}>
                  {(entry) => (
                    <div class="flex items-center justify-between rounded-md bg-surface-base-hover px-2.5 py-1.5 text-12-regular">
                      <span>
                        <strong>{String(entry.jobId ?? entry.id ?? "run")}</strong> • {String(entry.status ?? "unknown")}
                        {typeof entry.ts === "number" ? ` • ${new Date(entry.ts).toLocaleString()}` : ""}
                      </span>
                      <Button size="small" variant="ghost" onClick={() => setSelectedRunDetail(entry)}>
                        Inspect
                      </Button>
                    </div>
                  )}
                </For>
                <Show when={selectedRunDetail()}>
                  <pre class="rounded-md bg-surface-base-hover p-3 text-12-regular overflow-x-auto">
                    {JSON.stringify(selectedRunDetail(), null, 2)}
                  </pre>
                </Show>
              </div>
            </div>
          </Show>

          <Show when={activeSection() === "devices"}>
            <div class="flex flex-col gap-2">
              <For each={devices()} fallback={<div class="text-13-regular text-text-weak">No paired devices or start Gateway to discover nodes.</div>}>
                {(d) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3 flex items-center justify-between">
                    <div>
                      <div class="text-14-medium text-text-strong">{d.name}</div>
                      <div class="text-12-regular text-text-weak">{d.platform}</div>
                    </div>
                    <span class="text-12-regular text-text-weak">{d.connected ? "Online" : "Offline"}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "providers"}>
            <div class="flex flex-col gap-3">
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                <div class="text-14-medium text-text-strong">Real Provider Connection Test</div>
                <div class="flex flex-wrap gap-2">
                  <select
                    value={providerTestInput().provider}
                    onChange={(e) => setProviderTestInput((p) => ({ ...p, provider: e.currentTarget.value as "openai" | "anthropic" | "gemini" | "openai-compatible" }))}
                    class="rounded-md border border-v2-border-border-muted bg-transparent px-2.5 py-1 text-13-regular"
                  >
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="gemini">Gemini</option>
                    <option value="openai-compatible">OpenAI-Compatible</option>
                  </select>
                  <input
                    type="password"
                    value={providerTestInput().apiKey}
                    onInput={(e) => setProviderTestInput((p) => ({ ...p, apiKey: e.currentTarget.value }))}
                    placeholder="API Key (not persisted in logs)"
                    class="flex-1 rounded-md border border-v2-border-border-muted bg-transparent px-3 py-1 text-13-regular"
                  />
                  <Button
                    size="small"
                    variant="outline"
                    disabled={busy()}
                    onClick={() =>
                      void openclawApi.testProvider(providerTestInput()).then(setProviderTestResult).catch((e) => setError(String(e)))
                    }
                  >
                    Test Connection
                  </Button>
                  <Button
                    size="small"
                    variant="contrast"
                    disabled={busy()}
                    onClick={() => void handleSaveProviderKey()}
                  >
                    Save to Gateway
                  </Button>
                </div>
                <Show when={providerAuthMsg()}>
                  <div class="text-12-regular text-text-strong">{providerAuthMsg()}</div>
                </Show>
                <Show when={providerTestResult()}>
                  <div class="text-12-regular text-text-weak">
                    State: <strong>{providerTestResult()!.state}</strong> ({providerTestResult()!.latencyMs}ms)
                    {providerTestResult()!.error ? ` — ${providerTestResult()!.error}` : ` • ${providerTestResult()!.discoveredModels.length} models discovered`}
                  </div>
                </Show>
              </div>
              <Show when={providerAuth().length > 0}>
                <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                  <div class="text-14-medium text-text-strong">Gateway Provider Auth Status</div>
                  <For each={providerAuth()}>
                    {(pa) => (
                      <div class="flex items-center justify-between text-12-regular">
                        <span>
                          <strong>{pa.displayName || pa.provider}</strong> — {pa.status}
                          {pa.hasApiKey ? " (API key configured)" : pa.nativeAuth ? ` (${pa.nativeAuth})` : ""}
                        </span>
                        <Show when={pa.hasApiKey}>
                          <Button
                            size="small"
                            variant="ghost"
                            disabled={busy()}
                            onClick={() =>
                              void runAction(() => openclawApi.logoutProvider({ provider: pa.provider }))
                            }
                          >
                            Disconnect
                          </Button>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
              <For each={models()} fallback={<div class="text-13-regular text-text-weak">Start Gateway to list OpenClaw provider models ({tools().length} tools discovered).</div>}>
                {(m) => (
                  <div class="rounded-lg border border-v2-border-border-muted p-3 flex items-center justify-between">
                    <div>
                      <div class="text-13-medium text-text-strong">{m.name}</div>
                      <div class="text-12-regular text-text-weak">{m.provider} • {m.id} • source: gateway</div>
                    </div>
                    <Button
                      size="small"
                      variant="outline"
                      disabled={busy()}
                      onClick={() =>
                        void runAction(() =>
                          openclawApi.setAgentModel({ agentId: "main", model: `${m.provider}/${m.id}` }),
                        )
                      }
                    >
                      Use as Default
                    </Button>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "permissions"}>
            <div class="flex flex-col gap-4">
              <div class="flex items-center gap-2">
                <For each={["strict", "balanced", "autonomous"] as const}>
                  {(profile) => (
                    <Button
                      size="small"
                      variant={permissions()?.policy.profile === profile ? "contrast" : "outline"}
                      onClick={() => void openclawApi.setPolicy({ profile }).then(refreshAll)}
                    >
                      {profile}
                    </Button>
                  )}
                </For>
                <Button
                  size="small"
                  variant="ghost"
                  onClick={() => void openclawApi.setPolicy({ lockdown: !permissions()?.policy.lockdown }).then(refreshAll)}
                >
                  {permissions()?.policy.lockdown ? "Disable Lockdown" : "Emergency Lockdown"}
                </Button>
              </div>
              <Show when={pendingPerms().length > 0}>
                <div class="text-13-medium text-text-strong">Pending Requests ({pendingPerms().length})</div>
                <For each={pendingPerms()}>
                  {(req) => (
                    <div class="rounded-md border border-v2-border-border-muted p-3 flex items-center justify-between gap-2 text-12-regular">
                      <div>
                        <strong>{req.sourceEngine}</strong> → {req.action} ({req.subjectId}) • {req.reason}
                      </div>
                      <div class="flex gap-1.5">
                        <Button size="small" variant="contrast" onClick={() => void runAction(() => openclawApi.resolvePendingPermission({ id: req.id, decision: "allow", scope: "once" }))}>
                          Allow Once
                        </Button>
                        <Button size="small" variant="outline" onClick={() => void runAction(() => openclawApi.resolvePendingPermission({ id: req.id, decision: "allow", scope: "session" }))}>
                          Session
                        </Button>
                        <Button size="small" variant="ghost" onClick={() => void runAction(() => openclawApi.resolvePendingPermission({ id: req.id, decision: "deny", scope: "deny" }))}>
                          Deny
                        </Button>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
              <div class="text-13-medium text-text-strong">Active Grants ({permissions()?.grants.length ?? 0})</div>
              <For each={permissions()?.grants ?? []}>
                {(g) => (
                  <div class="rounded-md border border-v2-border-border-muted px-3 py-2 text-12-regular flex items-center justify-between">
                    <span>{g.subjectType}:{g.subjectId} → {g.action} ({g.decision})</span>
                    <Button size="small" variant="ghost" onClick={() => void runAction(() => openclawApi.revokeGrant(g.id))}>
                      Revoke
                    </Button>
                  </div>
                )}
              </For>
              <div class="text-13-medium text-text-strong">Recent Cross-Engine Audit ({permissions()?.audit.length ?? 0})</div>
              <For each={permissions()?.audit ?? []}>
                {(entry) => (
                  <div class="rounded-md border border-v2-border-border-muted px-3 py-2 text-12-regular flex justify-between">
                    <span>{entry.sourceEngine} → {entry.targetEngine}: {entry.action}</span>
                    <span>{entry.decision} ({entry.reason})</span>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <Show when={activeSection() === "logs"}>
            <div class="flex flex-col gap-2">
              <div class="flex gap-1.5">
                <For each={["all", "stdout", "stderr", "supervisor"] as const}>
                  {(f) => (
                    <Button size="small" variant={logFilter() === f ? "contrast" : "outline"} onClick={() => setLogFilter(f)}>
                      {f}
                    </Button>
                  )}
                </For>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-3 font-mono text-12-regular flex flex-col gap-1 max-h-96 overflow-y-auto">
                <For
                  each={logs().filter((l) => logFilter() === "all" || l.stream === logFilter())}
                  fallback={<div class="text-text-weak">No Gateway logs recorded yet.</div>}
                >
                  {(line) => (
                    <div>
                      <span class="text-text-weak">[{line.stream}]</span> {line.message}
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <Show when={activeSection() === "settings"}>
            <div class="flex flex-col gap-4">
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2 text-13-regular">
                <div><strong>Gateway URL:</strong> {status()?.url ?? "ws://127.0.0.1:18789"}</div>
                <div><strong>Protocol Version:</strong> v{status()?.protocolVersion ?? 4}</div>
                <div><strong>Upstream:</strong> {upstreamInfo()?.version ?? "unknown"} ({upstreamInfo()?.branch ?? "main"} @ {upstreamInfo()?.localCommit?.slice(0, 7) ?? "unknown"}) • Clean: {upstreamInfo()?.workingTreeClean ? "Yes" : "No"}</div>
                <div><strong>Unified Mode Delegations:</strong> {delegations().length}</div>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-3">
                <div class="flex items-center justify-between">
                  <div class="text-14-medium text-text-strong">Backup & Restore (Non-Secret)</div>
                  <Button size="small" variant="contrast" disabled={busy()} onClick={() => void runAction(openclawApi.createBackup)}>
                    Create Backup
                  </Button>
                </div>
                <For each={backups()} fallback={<div class="text-12-regular text-text-weak">No backups created yet.</div>}>
                  {(b) => (
                    <div class="flex items-center justify-between text-12-regular border border-v2-border-border-muted rounded-md px-3 py-2">
                      <span>{b.id} • {b.grantCount} grants, {b.sessionLinkCount} sessions ({b.valid ? "valid" : "corrupt"})</span>
                      <Button size="small" variant="outline" disabled={busy() || !b.valid} onClick={() => void runAction(() => openclawApi.restoreBackup(b.id))}>
                        Restore
                      </Button>
                    </div>
                  )}
                </For>
              </div>
              <div class="rounded-lg border border-v2-border-border-muted p-4 flex flex-col gap-2">
                <div class="flex items-center justify-between">
                  <div class="text-14-medium text-text-strong">Diagnostics Report</div>
                  <Button
                    size="small"
                    variant="outline"
                    disabled={busy()}
                    onClick={() => void openclawApi.getDiagnostics().then((d) => setDiagExport(JSON.stringify(d, null, 2)))}
                  >
                    Generate Redacted Report
                  </Button>
                </div>
                <Show when={diagExport()}>
                  <pre class="rounded-md bg-surface-base-hover p-3 text-11-regular overflow-x-auto max-h-64">{diagExport()}</pre>
                </Show>
              </div>
            </div>
          </Show>
        </div>
      </ScrollView>
    </div>
  )
}
