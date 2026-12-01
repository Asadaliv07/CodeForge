import { createEffect, createMemo, createSignal, For, onCleanup, Show, type Component } from "solid-js"
import { Button } from "@opencode/ui/button"
import { Icon } from "@opencode/ui/icon"
import { Select } from "@opencode/ui/select"
import { Switch } from "@opencode/ui/switch"
import { showToast } from "@opencode/ui/toast"
import type { PermissionRequest } from "@opencode/client/promise"
import { useServer } from "@/runtime/server/current"
import { SettingsList } from "@/settings/list"
import { SettingsRow } from "@/settings/row"
import "@/settings/settings.css"

type CategoryEffect = "allow" | "ask" | "deny"
type Profile = "strict" | "balanced" | "autonomous" | "custom"
type CategoryKey =
  | "terminal"
  | "filesystem_read"
  | "filesystem_write"
  | "external_directory"
  | "computer_control"
  | "browser"
  | "network"
  | "applications"
  | "clipboard"
  | "system"
  | "plugins"
  | "secrets"

interface PolicySettings {
  profile: Profile
  categories: Record<CategoryKey, CategoryEffect>
  emergency: {
    paused: boolean
    lockdown: boolean
    computerControlDisabled: boolean
  }
  terminal: {
    allowPatterns: readonly string[]
    denyPatterns: readonly string[]
    blockDangerous: boolean
    requireApprovalForHighRisk: boolean
  }
  filesystem: {
    allowedPaths: readonly string[]
    readOnlyPaths: readonly string[]
    blockedPaths: readonly string[]
    protectSensitivePaths: boolean
  }
  network: {
    allowedDomains: readonly string[]
    blockedDomains: readonly string[]
    blockPrivateNetworks: boolean
  }
  applications: {
    allowedApps: readonly string[]
    blockedApps: readonly string[]
  }
  plugins: {
    disabledPlugins: readonly string[]
    trustedPlugins: readonly string[]
  }
  updatedAt: number
}

interface TemporaryGrant {
  id: string
  action: string
  resource: string
  expiresAt: number
  createdAt: number
  reason?: string
}

interface AuditEntry {
  id: string
  timestamp: number
  sessionID?: string
  agent?: string
  action: string
  category: CategoryKey
  resources: readonly string[]
  decision: string
  source: string
  reason?: string
  risk?: string
}

interface ComputerControlStatus {
  supported: boolean
  driverAvailable: boolean
  platform: string
  reason?: string
}

const PROFILE_OPTIONS: readonly { id: Exclude<Profile, "custom">; label: string; description: string }[] = [
  { id: "strict", label: "Strict", description: "Ask before most actions; deny external dirs, apps, computer control & secrets" },
  { id: "balanced", label: "Balanced", description: "Allow safe reads & system queries; ask for writes, terminal & network" },
  { id: "autonomous", label: "Autonomous", description: "Allow coding, terminal & network; still ask for high-risk & external paths" },
]

const EFFECT_OPTIONS: readonly { id: CategoryEffect; label: string }[] = [
  { id: "allow", label: "Allow" },
  { id: "ask", label: "Ask" },
  { id: "deny", label: "Deny" },
]

const CATEGORY_META: readonly { key: CategoryKey; title: string; description: string }[] = [
  { key: "terminal", title: "Terminal & Shell", description: "Execute shell commands and scripts" },
  { key: "filesystem_read", title: "Filesystem Read", description: "Read, glob, grep, and list project files" },
  { key: "filesystem_write", title: "Filesystem Write", description: "Edit, write, and patch files" },
  { key: "external_directory", title: "External Directories", description: "Access files outside the active workspace" },
  { key: "computer_control", title: "Computer Control", description: "Mouse, keyboard, and screen capture automation" },
  { key: "browser", title: "Browser Automation", description: "Navigate pages, click, fill forms, and inspect DOM" },
  { key: "network", title: "Network & Web", description: "WebFetch, WebSearch, and HTTP requests" },
  { key: "applications", title: "Installed Applications", description: "Launch or control local desktop applications" },
  { key: "clipboard", title: "Clipboard", description: "Read or write system clipboard contents" },
  { key: "system", title: "System & Processes", description: "Inspect system info, LSP, and running processes" },
  { key: "plugins", title: "Plugins & MCP Servers", description: "Third-party plugins and MCP tool calls" },
  { key: "secrets", title: "Environment & Secrets", description: "Access .env files, credentials, and secret keys" },
]

function unwrapResponse<T>(value: unknown): T | undefined {
  if (value && typeof value === "object" && "data" in value) {
    return (value as { data?: T }).data
  }
  return value as T | undefined
}

function parseCsv(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString()
  } catch {
    return String(ts)
  }
}

export const SettingsPermissions: Component<{ active: boolean }> = (props) => {
  const ctx = useServer().ctx
  const client = ctx.sdk.api

  const [policy, setPolicy] = createSignal<PolicySettings | undefined>(undefined)
  const [grants, setGrants] = createSignal<readonly TemporaryGrant[]>([])
  const [audit, setAudit] = createSignal<readonly AuditEntry[]>([])
  const [pending, setPending] = createSignal<readonly PermissionRequest[]>([])
  const [ccStatus, setCcStatus] = createSignal<ComputerControlStatus | undefined>(undefined)
  const [loading, setLoading] = createSignal(false)
  const [loadError, setLoadError] = createSignal<string | null>(null)
  const [auditFilter, setAuditFilter] = createSignal<string>("all")

  // Editable rule text buffers
  const [shellAllowText, setShellAllowText] = createSignal("")
  const [shellDenyText, setShellDenyText] = createSignal("")
  const [fsAllowedText, setFsAllowedText] = createSignal("")
  const [fsReadOnlyText, setFsReadOnlyText] = createSignal("")
  const [fsBlockedText, setFsBlockedText] = createSignal("")
  const [netAllowedText, setNetAllowedText] = createSignal("")
  const [netBlockedText, setNetBlockedText] = createSignal("")

  const syncRuleTexts = (next: PolicySettings) => {
    setShellAllowText(next.terminal.allowPatterns.join(", "))
    setShellDenyText(next.terminal.denyPatterns.join(", "))
    setFsAllowedText(next.filesystem.allowedPaths.join(", "))
    setFsReadOnlyText(next.filesystem.readOnlyPaths.join(", "))
    setFsBlockedText(next.filesystem.blockedPaths.join(", "))
    setNetAllowedText(next.network.allowedDomains.join(", "))
    setNetBlockedText(next.network.blockedDomains.join(", "))
  }

  const applyPolicyResponse = (res: unknown, syncTexts = false) => {
    const next = unwrapResponse<PolicySettings>(res)
    if (!next) return undefined
    setPolicy(next)
    if (syncTexts) syncRuleTexts(next)
    return next
  }

  const refresh = async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [pRes, gRes, aRes, rRes, ccRes] = await Promise.allSettled([
        client.permission.policy.get(),
        client.permission.grants.list(),
        client.permission.audit.list({ limit: 100 }),
        client.permission.request.list(),
        client.permission.computerControl.status(),
      ])

      if (pRes.status === "fulfilled") {
        const next = applyPolicyResponse(pRes.value, true)
        if (!next) {
          setLoadError("Permission policy response was empty.")
        }
      } else {
        const message = pRes.reason instanceof Error ? pRes.reason.message : String(pRes.reason)
        setLoadError(message)
        showToast({
          variant: "error",
          title: "Failed to load permission policy",
          description: message,
        })
      }

      if (gRes.status === "fulfilled") {
        const nextGrants = unwrapResponse<readonly TemporaryGrant[]>(gRes.value)
        if (nextGrants) setGrants(nextGrants)
      }
      if (aRes.status === "fulfilled") {
        const nextAudit = unwrapResponse<readonly AuditEntry[]>(aRes.value)
        if (nextAudit) setAudit(nextAudit)
      }
      if (rRes.status === "fulfilled") {
        const nextPending = unwrapResponse<readonly PermissionRequest[]>(rRes.value)
        if (nextPending) setPending(nextPending)
      }
      if (ccRes.status === "fulfilled") {
        const nextCc = unwrapResponse<ComputerControlStatus>(ccRes.value)
        if (nextCc) setCcStatus(nextCc)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setLoadError(message)
      showToast({
        variant: "error",
        title: "Failed to load permission policy",
        description: message,
      })
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    if (!props.active) return
    void refresh()
    const stopPolicy = ctx.sdk.event.on("permission.policy.updated", (event) => {
      const next = (event.data as { settings?: PolicySettings })?.settings
      if (next) {
        setPolicy(next)
        syncRuleTexts(next)
      }
    })
    const stopAudit = ctx.sdk.event.on("permission.audit.logged", (event) => {
      const entry = (event.data as { entry?: AuditEntry })?.entry
      if (entry) setAudit((prev) => [entry, ...prev].slice(0, 100))
    })
    const stopAsked = ctx.sdk.event.on("permission.asked", () => void refresh())
    const stopReplied = ctx.sdk.event.on("permission.replied", () => void refresh())
    onCleanup(() => {
      stopPolicy()
      stopAudit()
      stopAsked()
      stopReplied()
    })
  })

  const updateEmergency = async (patch: Partial<PolicySettings["emergency"]>) => {
    applyPolicyResponse(await client.permission.policy.emergency(patch))
  }

  const applyProfile = async (profile: Exclude<Profile, "custom">) => {
    const next = applyPolicyResponse(await client.permission.policy.profile({ profile }), true)
    if (next) {
      showToast({ variant: "success", title: `Applied ${profile} permission profile` })
    }
  }

  const updateCategory = async (key: CategoryKey, effect: CategoryEffect) => {
    applyPolicyResponse(
      await client.permission.policy.update({
        profile: "custom",
        categories: { [key]: effect },
      }),
    )
  }

  const saveTerminalRules = async () => {
    const next = applyPolicyResponse(
      await client.permission.policy.update({
        terminal: {
          allowPatterns: parseCsv(shellAllowText()),
          denyPatterns: parseCsv(shellDenyText()),
        },
      }),
    )
    if (next) showToast({ variant: "success", title: "Terminal rules saved" })
  }

  const saveFilesystemRules = async () => {
    const next = applyPolicyResponse(
      await client.permission.policy.update({
        filesystem: {
          allowedPaths: parseCsv(fsAllowedText()),
          readOnlyPaths: parseCsv(fsReadOnlyText()),
          blockedPaths: parseCsv(fsBlockedText()),
        },
      }),
    )
    if (next) showToast({ variant: "success", title: "Filesystem rules saved" })
  }

  const saveNetworkRules = async () => {
    const next = applyPolicyResponse(
      await client.permission.policy.update({
        network: {
          allowedDomains: parseCsv(netAllowedText()),
          blockedDomains: parseCsv(netBlockedText()),
        },
      }),
    )
    if (next) showToast({ variant: "success", title: "Network domain rules saved" })
  }

  const revokeAllGrants = async () => {
    await client.permission.grants.revokeAll()
    setGrants([])
    showToast({ variant: "success", title: "Revoked all temporary approvals" })
  }

  const revokeGrant = async (id: string) => {
    await client.permission.grants.revoke({ id })
    setGrants((prev) => prev.filter((item) => item.id !== id))
  }

  const replyPending = async (req: PermissionRequest, decision: "once" | "always" | "reject") => {
    await ctx.data.session.permission.reply({
      sessionID: req.sessionID,
      requestID: req.id,
      decision,
    })
    setPending((prev) => prev.filter((item) => item.id !== req.id))
  }

  const clearAudit = async () => {
    await client.permission.audit.clear()
    setAudit([])
  }

  const exportAudit = () => {
    const blob = new Blob([JSON.stringify(audit(), null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `codeforge-permission-audit-${Date.now()}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const filteredAudit = createMemo(() => {
    const filter = auditFilter()
    if (filter === "all") return audit()
    return audit().filter((entry) => entry.decision === filter || entry.category === filter)
  })

  return (
    <div class="settings-tab-root">
      <div class="settings-tab-header">
        <div>
          <h2 class="settings-tab-title">Permission & Device Control Center</h2>
          <p class="settings-tab-description">
            Control what CodeForge AI agents can access across terminal, filesystem, network, browser, applications, and computer control.
          </p>
        </div>
        <Button variant="ghost" size="normal" onClick={() => void refresh()} disabled={loading()}>
          <Icon name="refresh" size="small" />
          <span>Refresh</span>
        </Button>
      </div>

      <Show
        when={policy()}
        fallback={
          <div class="rounded-md border border-border-base p-4 text-13-regular text-text-weak flex items-center justify-between gap-3">
            <span>
              {loading()
                ? "Loading permission policy and controls..."
                : (loadError() ?? "Permission policy is unavailable. Click Refresh to retry.")}
            </span>
            <Show when={!loading()}>
              <Button variant="outline" size="small" onClick={() => void refresh()}>
                Retry
              </Button>
            </Show>
          </div>
        }
      >
        {(current) => (
          <div class="flex flex-col gap-6">
            {/* Emergency Controls */}
            <div class="settings-section">
              <h3 class="settings-section-title">Emergency Controls</h3>
              <SettingsList>
                <SettingsRow
                  title="Pause All AI Actions"
                  description="Immediately block all tool executions and permission requests across all sessions"
                >
                  <Switch
                    checked={current().emergency.paused}
                    onChange={(checked) => void updateEmergency({ paused: checked })}
                  />
                </SettingsRow>
                <SettingsRow
                  title="Security Lockdown"
                  description="Block terminal, file writes, external directories, network, browser, apps, plugins, and secrets"
                >
                  <Switch
                    checked={current().emergency.lockdown}
                    onChange={(checked) => void updateEmergency({ lockdown: checked })}
                  />
                </SettingsRow>
                <SettingsRow
                  title="Disable Computer Control"
                  description="Block all mouse, keyboard, and screen capture operations"
                >
                  <Switch
                    checked={current().emergency.computerControlDisabled}
                    onChange={(checked) => void updateEmergency({ computerControlDisabled: checked })}
                  />
                </SettingsRow>
                <SettingsRow
                  title="Temporary Approvals"
                  description={`${grants().length} active expiring permission grant(s)`}
                >
                  <Button
                    variant="outline"
                    size="small"
                    disabled={grants().length === 0}
                    onClick={() => void revokeAllGrants()}
                  >
                    Revoke All
                  </Button>
                </SettingsRow>
              </SettingsList>
            </div>

            {/* Profile Selector */}
            <div class="settings-section">
              <h3 class="settings-section-title">Permission Profile</h3>
              <SettingsList>
                <SettingsRow
                  title="Active Profile"
                  description={
                    current().profile === "custom"
                      ? "Custom per-category policy rules are active"
                      : PROFILE_OPTIONS.find((p) => p.id === current().profile)?.description
                  }
                >
                  <div class="flex items-center gap-2">
                    <For each={PROFILE_OPTIONS}>
                      {(opt) => (
                        <Button
                          variant={current().profile === opt.id ? "submit" : "ghost"}
                          size="small"
                          onClick={() => void applyProfile(opt.id)}
                        >
                          {opt.label}
                        </Button>
                      )}
                    </For>
                  </div>
                </SettingsRow>
              </SettingsList>
            </div>

            {/* Pending Approval Queue */}
            <Show when={pending().length > 0}>
              <div class="settings-section">
                <h3 class="settings-section-title">Live Pending Approvals ({pending().length})</h3>
                <SettingsList>
                  <For each={pending()}>
                    {(req) => (
                      <SettingsRow
                        title={`${req.action} (${req.sessionID})`}
                        description={req.resources.join(", ") || req.message || "Awaiting approval"}
                      >
                        <div class="flex items-center gap-2">
                          <Button variant="ghost" size="small" onClick={() => void replyPending(req, "reject")}>
                            Deny
                          </Button>
                          <Button variant="neutral" size="small" onClick={() => void replyPending(req, "always")}>
                            Allow Always
                          </Button>
                          <Button variant="submit" size="small" onClick={() => void replyPending(req, "once")}>
                            Allow Once
                          </Button>
                        </div>
                      </SettingsRow>
                    )}
                  </For>
                </SettingsList>
              </div>
            </Show>

            {/* Category Controls */}
            <div class="settings-section">
              <h3 class="settings-section-title">Capability Categories</h3>
              <SettingsList>
                <For each={CATEGORY_META}>
                  {(cat) => (
                    <SettingsRow
                      title={cat.title}
                      description={
                        cat.key === "computer_control" && ccStatus() && !ccStatus()!.driverAvailable
                          ? `${cat.description} — Note: ${ccStatus()!.reason}`
                          : cat.description
                      }
                    >
                      <Select
                        aria-label={cat.title}
                        options={[...EFFECT_OPTIONS]}
                        current={EFFECT_OPTIONS.find((o) => o.id === current().categories[cat.key]) ?? EFFECT_OPTIONS[1]}
                        value={(o) => o.id}
                        label={(o) => o.label}
                        onSelect={(o) => o && void updateCategory(cat.key, o.id)}
                        placement="bottom-end"
                        gutter={6}
                      />
                    </SettingsRow>
                  )}
                </For>
              </SettingsList>
            </div>

            {/* Terminal Guard Rules */}
            <div class="settings-section">
              <h3 class="settings-section-title">Terminal & Shell Guards</h3>
              <SettingsList>
                <SettingsRow
                  title="Block Critical & Destructive Commands"
                  description="Automatically block commands like rm -rf /, mkfs, dd to /dev, fork bombs, and curl | sh"
                >
                  <Switch
                    checked={current().terminal.blockDangerous}
                    onChange={(checked) =>
                      void client.permission.policy
                        .update({ terminal: { blockDangerous: checked } })
                        .then((r) => applyPolicyResponse(r))
                    }
                  />
                </SettingsRow>
                <SettingsRow
                  title="Require Approval for High-Risk Commands"
                  description="Always prompt for sudo, recursive rm, git push --force, chmod/chown, and process kills"
                >
                  <Switch
                    checked={current().terminal.requireApprovalForHighRisk}
                    onChange={(checked) =>
                      void client.permission.policy
                        .update({ terminal: { requireApprovalForHighRisk: checked } })
                        .then((r) => applyPolicyResponse(r))
                    }
                  />
                </SettingsRow>
              </SettingsList>
              <div class="mt-3 flex flex-col gap-2">
                <label class="text-12-medium text-text-weak">Allowed Command Patterns (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={shellAllowText()}
                  onInput={(e) => setShellAllowText(e.currentTarget.value)}
                  placeholder="e.g. git status, bun test*"
                />
                <label class="text-12-medium text-text-weak">Blocked Command Patterns (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={shellDenyText()}
                  onInput={(e) => setShellDenyText(e.currentTarget.value)}
                  placeholder="e.g. *rm -rf*, *sudo*"
                />
                <div class="flex justify-end">
                  <Button variant="outline" size="small" onClick={() => void saveTerminalRules()}>
                    Save Terminal Rules
                  </Button>
                </div>
              </div>
            </div>

            {/* Filesystem Guard Rules */}
            <div class="settings-section">
              <h3 class="settings-section-title">Filesystem & Sensitive Path Guards</h3>
              <SettingsList>
                <SettingsRow
                  title="Protect Sensitive & Credential Paths"
                  description="Block access to ~/.ssh, ~/.aws, ~/.gnupg, .env*, private keys (*.pem, *.key), and system dirs"
                >
                  <Switch
                    checked={current().filesystem.protectSensitivePaths}
                    onChange={(checked) =>
                      void client.permission.policy
                        .update({ filesystem: { protectSensitivePaths: checked } })
                        .then((r) => applyPolicyResponse(r))
                    }
                  />
                </SettingsRow>
              </SettingsList>
              <div class="mt-3 flex flex-col gap-2">
                <label class="text-12-medium text-text-weak">Allowed Paths (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={fsAllowedText()}
                  onInput={(e) => setFsAllowedText(e.currentTarget.value)}
                  placeholder="e.g. ~/Projects/*"
                />
                <label class="text-12-medium text-text-weak">Read-Only Paths (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={fsReadOnlyText()}
                  onInput={(e) => setFsReadOnlyText(e.currentTarget.value)}
                  placeholder="e.g. /etc/*"
                />
                <label class="text-12-medium text-text-weak">Blocked Paths (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={fsBlockedText()}
                  onInput={(e) => setFsBlockedText(e.currentTarget.value)}
                  placeholder="e.g. ~/.ssh/*"
                />
                <div class="flex justify-end">
                  <Button variant="outline" size="small" onClick={() => void saveFilesystemRules()}>
                    Save Filesystem Rules
                  </Button>
                </div>
              </div>
            </div>

            {/* Network Guard Rules */}
            <div class="settings-section">
              <h3 class="settings-section-title">Network & SSRF Guards</h3>
              <SettingsList>
                <SettingsRow
                  title="Block Private & Local Network Requests"
                  description="Prevent agents from fetching localhost, 127.0.0.1, 169.254.169.254, and RFC1918 private IPs"
                >
                  <Switch
                    checked={current().network.blockPrivateNetworks}
                    onChange={(checked) =>
                      void client.permission.policy
                        .update({ network: { blockPrivateNetworks: checked } })
                        .then((r) => applyPolicyResponse(r))
                    }
                  />
                </SettingsRow>
              </SettingsList>
              <div class="mt-3 flex flex-col gap-2">
                <label class="text-12-medium text-text-weak">Allowed Domains (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={netAllowedText()}
                  onInput={(e) => setNetAllowedText(e.currentTarget.value)}
                  placeholder="e.g. github.com, *.npmjs.org"
                />
                <label class="text-12-medium text-text-weak">Blocked Domains (comma-separated)</label>
                <input
                  class="rounded-md border border-border-base bg-background-base px-3 py-1.5 text-13-regular text-text-strong"
                  value={netBlockedText()}
                  onInput={(e) => setNetBlockedText(e.currentTarget.value)}
                  placeholder="e.g. pastebin.com"
                />
                <div class="flex justify-end">
                  <Button variant="outline" size="small" onClick={() => void saveNetworkRules()}>
                    Save Network Rules
                  </Button>
                </div>
              </div>
            </div>

            {/* Active Temporary Grants */}
            <Show when={grants().length > 0}>
              <div class="settings-section">
                <h3 class="settings-section-title">Active Temporary Grants</h3>
                <SettingsList>
                  <For each={grants()}>
                    {(grant) => (
                      <SettingsRow
                        title={`${grant.action}: ${grant.resource}`}
                        description={`Expires at ${formatTime(grant.expiresAt)}${grant.reason ? ` — ${grant.reason}` : ""}`}
                      >
                        <Button variant="ghost" size="small" onClick={() => void revokeGrant(grant.id)}>
                          Revoke
                        </Button>
                      </SettingsRow>
                    )}
                  </For>
                </SettingsList>
              </div>
            </Show>

            {/* Activity & Audit Log */}
            <div class="settings-section">
              <div class="flex items-center justify-between gap-2">
                <h3 class="settings-section-title">Activity & Audit Log ({filteredAudit().length})</h3>
                <div class="flex items-center gap-2">
                  <select
                    class="rounded-md border border-border-base bg-background-base px-2 py-1 text-12-regular text-text-strong"
                    value={auditFilter()}
                    onChange={(e) => setAuditFilter(e.currentTarget.value)}
                  >
                    <option value="all">All Decisions</option>
                    <option value="deny">Denied</option>
                    <option value="ask">Asked</option>
                    <option value="allow">Allowed</option>
                    <option value="approved_once">Approved Once</option>
                    <option value="approved_always">Approved Always</option>
                    <option value="rejected">Rejected</option>
                  </select>
                  <Button variant="ghost" size="small" onClick={exportAudit} disabled={audit().length === 0}>
                    Export JSON
                  </Button>
                  <Button variant="ghost" size="small" onClick={() => void clearAudit()} disabled={audit().length === 0}>
                    Clear
                  </Button>
                </div>
              </div>
              <div class="mt-2 max-h-80 overflow-y-auto rounded-md border border-border-base">
                <Show
                  when={filteredAudit().length > 0}
                  fallback={<div class="p-4 text-center text-13-regular text-text-weak">No permission events recorded yet.</div>}
                >
                  <div class="divide-y divide-border-base">
                    <For each={filteredAudit()}>
                      {(entry) => (
                        <div class="flex items-start justify-between gap-3 px-3 py-2 text-12-regular">
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2">
                              <span class="font-medium text-text-strong">{entry.action}</span>
                              <span class="rounded bg-surface-raised-base px-1.5 py-0.5 text-11-regular text-text-weak">
                                {entry.category}
                              </span>
                              <span
                                class="rounded px-1.5 py-0.5 text-11-medium"
                                classList={{
                                  "bg-status-danger-bg text-status-danger-text":
                                    entry.decision === "deny" || entry.decision === "rejected",
                                  "bg-status-warning-bg text-status-warning-text": entry.decision === "ask",
                                  "bg-status-success-bg text-status-success-text":
                                    entry.decision === "allow" ||
                                    entry.decision === "approved_once" ||
                                    entry.decision === "approved_always",
                                }}
                              >
                                {entry.decision}
                              </span>
                              <Show when={entry.risk}>
                                <span class="text-11-regular text-text-weak">risk: {entry.risk}</span>
                              </Show>
                            </div>
                            <div class="mt-0.5 truncate text-text-weak">{entry.resources.join(", ")}</div>
                            <Show when={entry.reason}>
                              <div class="mt-0.5 text-11-regular text-text-weak">{entry.reason}</div>
                            </Show>
                          </div>
                          <div class="shrink-0 text-11-regular text-text-weak">
                            {formatTime(entry.timestamp)} · {entry.source}
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </div>
          </div>
        )}
      </Show>
    </div>
  )
}
