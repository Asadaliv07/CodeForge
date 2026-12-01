export * as PermissionPolicy from "./policy.js"

import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Permission } from "@opencode/schema/permission"
import { PermissionPolicy } from "@opencode/schema/permission-policy"
import { Context, Effect, Layer, Schema } from "effect"
import { Bus } from "../bus.js"
import { KV } from "../kv.js"
import { Wildcard } from "../util/wildcard.js"
import { FilesystemGuard } from "./fs-guard.js"
import { NetworkGuard } from "./network-guard.js"
import { ShellGuard } from "./shell-guard.js"

export const Profile = PermissionPolicy.Profile
export type Profile = PermissionPolicy.Profile
export const Category = PermissionPolicy.Category
export type Category = PermissionPolicy.Category
export const CategoryEffect = PermissionPolicy.CategoryEffect
export type CategoryEffect = PermissionPolicy.CategoryEffect
export const Categories = PermissionPolicy.Categories
export type Categories = PermissionPolicy.Categories
export const Settings = PermissionPolicy.Settings
export type Settings = PermissionPolicy.Settings
export const EmergencyState = PermissionPolicy.EmergencyState
export type EmergencyState = PermissionPolicy.EmergencyState
export const TemporaryGrant = PermissionPolicy.TemporaryGrant
export type TemporaryGrant = PermissionPolicy.TemporaryGrant
export const AuditEntry = PermissionPolicy.AuditEntry
export type AuditEntry = PermissionPolicy.AuditEntry
export const AuditDecision = PermissionPolicy.AuditDecision
export type AuditDecision = PermissionPolicy.AuditDecision
export const AuditSource = PermissionPolicy.AuditSource
export type AuditSource = PermissionPolicy.AuditSource
export const RiskLevel = PermissionPolicy.RiskLevel
export type RiskLevel = PermissionPolicy.RiskLevel

const POLICY_KV_KEY = "permission.policy.v1"
const GRANTS_KV_KEY = "permission.grants.v1"
const AUDIT_KV_KEY = "permission.audit.v1"
const MAX_AUDIT_ENTRIES = 500

export const PROFILE_CATEGORIES: Record<Exclude<Profile, "custom">, Categories> = {
  strict: {
    terminal: "ask",
    filesystem_read: "ask",
    filesystem_write: "ask",
    external_directory: "deny",
    computer_control: "deny",
    browser: "ask",
    network: "ask",
    applications: "deny",
    clipboard: "ask",
    system: "ask",
    plugins: "ask",
    secrets: "deny",
  },
  balanced: {
    terminal: "ask",
    filesystem_read: "allow",
    filesystem_write: "ask",
    external_directory: "ask",
    computer_control: "ask",
    browser: "ask",
    network: "ask",
    applications: "ask",
    clipboard: "ask",
    system: "allow",
    plugins: "ask",
    secrets: "deny",
  },
  autonomous: {
    terminal: "allow",
    filesystem_read: "allow",
    filesystem_write: "allow",
    external_directory: "ask",
    computer_control: "ask",
    browser: "allow",
    network: "allow",
    applications: "ask",
    clipboard: "allow",
    system: "allow",
    plugins: "allow",
    secrets: "ask",
  },
}

export function defaultSettings(now = Date.now()): Settings {
  return {
    profile: "balanced",
    categories: { ...PROFILE_CATEGORIES.balanced },
    emergency: {
      paused: false,
      lockdown: false,
      computerControlDisabled: false,
    },
    terminal: {
      allowPatterns: [],
      denyPatterns: [],
      blockDangerous: true,
      requireApprovalForHighRisk: true,
    },
    filesystem: {
      allowedPaths: [],
      readOnlyPaths: [],
      blockedPaths: [],
      protectSensitivePaths: true,
    },
    network: {
      allowedDomains: [],
      blockedDomains: [],
      blockPrivateNetworks: true,
    },
    applications: {
      allowedApps: [],
      blockedApps: [],
    },
    plugins: {
      disabledPlugins: [],
      trustedPlugins: [],
    },
    updatedAt: now,
  }
}

export function categorizeAction(action: string, resources: readonly string[] = []): Category {
  const normalized = action.toLowerCase()
  if (normalized === "bash" || normalized === "shell" || normalized.startsWith("terminal.")) return "terminal"
  if (normalized === "external_directory") return "external_directory"
  if (normalized === "read" || normalized === "glob" || normalized === "grep" || normalized === "list")
    return "filesystem_read"
  if (normalized === "edit" || normalized === "write" || normalized === "patch" || normalized === "delete")
    return "filesystem_write"
  if (normalized.startsWith("computer.")) return "computer_control"
  if (normalized.startsWith("browser.") || normalized === "browser") return "browser"
  if (normalized === "webfetch" || normalized === "websearch" || normalized.startsWith("network.")) return "network"
  if (normalized.startsWith("app.") || normalized === "application") return "applications"
  if (normalized.startsWith("clipboard.")) return "clipboard"
  if (normalized.startsWith("system.") || normalized.startsWith("process.") || normalized === "lsp") return "system"
  if (normalized.startsWith("mcp.") || normalized.startsWith("plugin.") || normalized === "execute") return "plugins"
  if (
    normalized.startsWith("secret.") ||
    normalized.startsWith("env.") ||
    resources.some((r) => /(?:^|\/)\.env(?:\.|$)/i.test(r))
  )
    return "secrets"
  return "plugins"
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z\-_]{16,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /xox[baprs]-[0-9A-Za-z\-]{10,}/g,
  /(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi,
  /((?:api[_-]?key|token|secret|password|passwd|auth)\s*[:=]\s*["']?)[^\s"']{6,}/gi,
]

export function redactText(value: string): string {
  let out = value
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, (...args) => {
      const prefix = typeof args[1] === "string" ? args[1] : ""
      return `${prefix}[REDACTED]`
    })
  }
  return out
}

const LOCKDOWN_BLOCKED_CATEGORIES = new Set<Category>([
  "terminal",
  "filesystem_write",
  "external_directory",
  "computer_control",
  "browser",
  "network",
  "applications",
  "plugins",
  "secrets",
])

export interface EvaluatePolicyResult {
  readonly category: Category
  readonly effect?: Permission.Effect
  readonly overrideAllow?: boolean
  readonly forceAsk?: boolean
  readonly source?: AuditSource
  readonly reason?: string
  readonly risk?: RiskLevel
}

export interface PolicyUpdateInput {
  readonly profile?: Profile
  readonly categories?: Partial<Categories>
  readonly emergency?: Partial<EmergencyState>
  readonly terminal?: Partial<PermissionPolicy.TerminalPolicy>
  readonly filesystem?: Partial<PermissionPolicy.FilesystemPolicy>
  readonly network?: Partial<PermissionPolicy.NetworkPolicy>
  readonly applications?: Partial<PermissionPolicy.ApplicationsPolicy>
  readonly plugins?: Partial<PermissionPolicy.PluginsPolicy>
}

export interface AuditFilter {
  readonly category?: Category
  readonly decision?: AuditDecision
  readonly limit?: number
}

export interface GrantTemporaryInput {
  readonly action: string
  readonly resource: string
  readonly ttlMs: number
  readonly reason?: string
}

export interface Interface {
  readonly get: () => Effect.Effect<Settings>
  readonly update: (patch: PolicyUpdateInput) => Effect.Effect<Settings>
  readonly applyProfile: (profile: Exclude<Profile, "custom">) => Effect.Effect<Settings>
  readonly setEmergency: (patch: Partial<EmergencyState>) => Effect.Effect<Settings>
  readonly listGrants: () => Effect.Effect<ReadonlyArray<TemporaryGrant>>
  readonly grantTemporary: (input: GrantTemporaryInput) => Effect.Effect<TemporaryGrant>
  readonly revokeGrant: (id: string) => Effect.Effect<void>
  readonly revokeAllGrants: () => Effect.Effect<number>
  readonly evaluatePolicy: (input: {
    readonly action: string
    readonly resources: readonly string[]
    readonly metadata?: Readonly<Record<string, unknown>>
  }) => Effect.Effect<EvaluatePolicyResult>
  readonly recordAudit: (entry: Omit<AuditEntry, "id" | "timestamp">) => Effect.Effect<void>
  readonly listAudit: (filter?: AuditFilter) => Effect.Effect<ReadonlyArray<AuditEntry>>
  readonly clearAudit: () => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/PermissionPolicy") {}

const decodeSettings = Schema.decodeUnknownOption(Settings)
const decodeGrants = Schema.decodeUnknownOption(Schema.Array(TemporaryGrant))
const decodeAudit = Schema.decodeUnknownOption(Schema.Array(AuditEntry))

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const kv = yield* KV.Service
    const bus = yield* Bus.Service

    const readSettings = Effect.fnUntraced(function* () {
      const raw = yield* kv.get(POLICY_KV_KEY)
      const parsed = raw !== undefined ? decodeSettings(raw) : undefined
      if (parsed && parsed._tag === "Some") return parsed.value
      return defaultSettings()
    })

    const writeSettings = Effect.fnUntraced(function* (next: Settings) {
      yield* kv.set(POLICY_KV_KEY, next as unknown as KV.Value)
      yield* bus.publish(PermissionPolicy.Event.PolicyUpdated, { settings: next }).pipe(Effect.ignore)
      return next
    })

    const get = Effect.fn("PermissionPolicy.get")(() => readSettings())

    const update = Effect.fn("PermissionPolicy.update")(function* (patch: PolicyUpdateInput) {
      const current = yield* readSettings()
      const categories: Categories = patch.categories ? { ...current.categories, ...patch.categories } : current.categories
      const nextProfile: Profile =
        patch.profile ?? (patch.categories ? "custom" : current.profile)
      const resolvedCategories =
        patch.profile && patch.profile !== "custom" && !patch.categories
          ? { ...PROFILE_CATEGORIES[patch.profile] }
          : categories
      const next: Settings = {
        ...current,
        profile: nextProfile,
        categories: resolvedCategories,
        emergency: patch.emergency ? { ...current.emergency, ...patch.emergency } : current.emergency,
        terminal: patch.terminal ? { ...current.terminal, ...patch.terminal } : current.terminal,
        filesystem: patch.filesystem ? { ...current.filesystem, ...patch.filesystem } : current.filesystem,
        network: patch.network ? { ...current.network, ...patch.network } : current.network,
        applications: patch.applications ? { ...current.applications, ...patch.applications } : current.applications,
        plugins: patch.plugins ? { ...current.plugins, ...patch.plugins } : current.plugins,
        updatedAt: Date.now(),
      }
      return yield* writeSettings(next)
    })

    const applyProfile = Effect.fn("PermissionPolicy.applyProfile")(function* (profile: Exclude<Profile, "custom">) {
      const current = yield* readSettings()
      return yield* writeSettings({
        ...current,
        profile,
        categories: { ...PROFILE_CATEGORIES[profile] },
        updatedAt: Date.now(),
      })
    })

    const setEmergency = Effect.fn("PermissionPolicy.setEmergency")(function* (patch: Partial<EmergencyState>) {
      const current = yield* readSettings()
      return yield* writeSettings({
        ...current,
        emergency: { ...current.emergency, ...patch },
        updatedAt: Date.now(),
      })
    })

    const readActiveGrants = Effect.fnUntraced(function* () {
      const raw = yield* kv.get(GRANTS_KV_KEY)
      const parsed = raw !== undefined ? decodeGrants(raw) : undefined
      const now = Date.now()
      const list = parsed && parsed._tag === "Some" ? parsed.value : []
      const active = list.filter((item) => item.expiresAt > now)
      if (active.length !== list.length) {
        yield* kv.set(GRANTS_KV_KEY, active as unknown as KV.Value)
      }
      return active
    })

    const listGrants = Effect.fn("PermissionPolicy.listGrants")(() => readActiveGrants())

    const grantTemporary = Effect.fn("PermissionPolicy.grantTemporary")(function* (input: GrantTemporaryInput) {
      const active = yield* readActiveGrants()
      const now = Date.now()
      const entry: TemporaryGrant = {
        id: makeId("grant"),
        action: input.action,
        resource: input.resource,
        createdAt: now,
        expiresAt: now + Math.max(1_000, input.ttlMs),
        reason: input.reason ? redactText(input.reason) : undefined,
      }
      yield* kv.set(GRANTS_KV_KEY, [...active, entry] as unknown as KV.Value)
      return entry
    })

    const revokeGrant = Effect.fn("PermissionPolicy.revokeGrant")(function* (id: string) {
      const active = yield* readActiveGrants()
      const next = active.filter((item) => item.id !== id)
      yield* kv.set(GRANTS_KV_KEY, next as unknown as KV.Value)
    })

    const revokeAllGrants = Effect.fn("PermissionPolicy.revokeAllGrants")(function* () {
      const active = yield* readActiveGrants()
      yield* kv.set(GRANTS_KV_KEY, [] as unknown as KV.Value)
      return active.length
    })

    const evaluatePolicy = Effect.fn("PermissionPolicy.evaluatePolicy")(function* (input: {
      readonly action: string
      readonly resources: readonly string[]
      readonly metadata?: Readonly<Record<string, unknown>>
    }) {
      const settings = yield* readSettings()
      const category = categorizeAction(input.action, input.resources)

      if (settings.emergency.paused) {
        return {
          category,
          effect: "deny" as const,
          source: "emergency" as const,
          reason: "All AI actions are paused by the user (Emergency Pause active).",
        }
      }

      if (settings.emergency.computerControlDisabled && category === "computer_control") {
        return {
          category,
          effect: "deny" as const,
          source: "emergency" as const,
          reason: "Computer control is disabled by emergency control.",
        }
      }

      if (settings.emergency.lockdown && LOCKDOWN_BLOCKED_CATEGORIES.has(category)) {
        return {
          category,
          effect: "deny" as const,
          source: "emergency" as const,
          reason: `Security Lockdown is active: ${category} is blocked.`,
        }
      }

      // Check plugin disable/trust list for MCP and plugin actions
      if (category === "plugins") {
        const disabled = settings.plugins.disabledPlugins
        if (
          disabled.some(
            (id) =>
              input.action === id ||
              input.action.startsWith(`mcp.${id}.`) ||
              input.action.startsWith(`plugin.${id}.`) ||
              input.resources.some((r) => r === id || Wildcard.match(r, id)),
          )
        ) {
          return {
            category,
            effect: "deny" as const,
            source: "policy" as const,
            reason: `Plugin or MCP server is disabled in Permission Center.`,
          }
        }
      }

      // Guard evaluations (terminal, filesystem, network)
      let guardRisk: RiskLevel | undefined
      let guardForceAsk = false
      let guardReason: string | undefined
      let guardAllow = false

      if (category === "terminal" && (typeof input.metadata?.command === "string" || input.action.toLowerCase() === "bash")) {
        const cmd =
          typeof input.metadata?.command === "string" ? input.metadata.command : input.resources.join(" && ")
        const shellEval = ShellGuard.evaluate(cmd, settings.terminal)
        guardRisk = shellEval.risk
        guardReason = shellEval.reason
        if (shellEval.effect === "deny") {
          return {
            category,
            effect: "deny" as const,
            source: "guard" as const,
            reason: shellEval.reason,
            risk: shellEval.risk,
          }
        }
        if (shellEval.forceAsk) guardForceAsk = true
        if (shellEval.effect === "allow") guardAllow = true
      }

      if (category === "filesystem_read" || category === "filesystem_write") {
        const mode = category === "filesystem_write" ? "write" : "read"
        const candidate =
          typeof input.metadata?.absolutePath === "string" ? input.metadata.absolutePath : input.resources[0]
        if (candidate) {
          const fsEval = FilesystemGuard.evaluate(candidate, mode, settings.filesystem)
          if (fsEval.effect === "deny") {
            return {
              category,
              effect: "deny" as const,
              source: "guard" as const,
              reason: fsEval.reason,
              risk: fsEval.sensitive ? ("high" as const) : ("moderate" as const),
            }
          }
          if (fsEval.effect === "allow") guardAllow = true
        }
      }

      if (category === "network" && input.action.toLowerCase() === "webfetch") {
        for (const url of input.resources) {
          const netEval = NetworkGuard.evaluate(url, settings.network)
          if (netEval.effect === "deny") {
            return {
              category,
              effect: "deny" as const,
              source: "guard" as const,
              reason: netEval.reason,
              risk: netEval.isPrivate ? ("high" as const) : ("moderate" as const),
            }
          }
          if (netEval.effect === "allow") guardAllow = true
        }
      }

      // Check active temporary grants
      const grants = yield* readActiveGrants()
      const allGranted =
        input.resources.length > 0 &&
        input.resources.every((resource) =>
          grants.some((grant) => Wildcard.match(input.action, grant.action) && Wildcard.match(resource, grant.resource)),
        )
      if (allGranted) {
        return {
          category,
          effect: "allow" as const,
          source: "temporary_grant" as const,
          risk: guardRisk,
        }
      }

      if (guardForceAsk) {
        return {
          category,
          effect: "ask" as const,
          forceAsk: true,
          source: "guard" as const,
          reason: guardReason,
          risk: guardRisk,
        }
      }

      if (guardAllow) {
        return {
          category,
          effect: "allow" as const,
          source: "guard" as const,
          risk: guardRisk,
        }
      }

      const categoryEffect = settings.categories[category]
      if (categoryEffect === "deny") {
        return {
          category,
          effect: "deny" as const,
          source: "profile" as const,
          reason: `Category '${category}' is denied by the '${settings.profile}' permission policy.`,
          risk: guardRisk,
        }
      }
      if (categoryEffect === "allow") {
        return {
          category,
          effect: "allow" as const,
          overrideAllow: settings.profile === "autonomous" || settings.profile === "custom",
          source: "profile" as const,
          risk: guardRisk,
        }
      }

      return { category, effect: undefined, risk: guardRisk, reason: guardReason }
    })

    const readAudit = Effect.fnUntraced(function* () {
      const raw = yield* kv.get(AUDIT_KV_KEY)
      const parsed = raw !== undefined ? decodeAudit(raw) : undefined
      return parsed && parsed._tag === "Some" ? parsed.value : []
    })

    const recordAudit = Effect.fn("PermissionPolicy.recordAudit")(function* (
      input: Omit<AuditEntry, "id" | "timestamp">,
    ) {
      const current = yield* readAudit()
      const entry: AuditEntry = {
        ...input,
        id: makeId("aud"),
        timestamp: Date.now(),
        resources: input.resources.map(redactText),
        reason: input.reason ? redactText(input.reason) : undefined,
      }
      const next = [entry, ...current].slice(0, MAX_AUDIT_ENTRIES)
      yield* kv.set(AUDIT_KV_KEY, next as unknown as KV.Value)
      yield* bus.publish(PermissionPolicy.Event.AuditLogged, { entry }).pipe(Effect.ignore)
    })

    const listAudit = Effect.fn("PermissionPolicy.listAudit")(function* (filter?: AuditFilter) {
      const entries = yield* readAudit()
      const filtered = entries.filter((entry) => {
        if (filter?.category && entry.category !== filter.category) return false
        if (filter?.decision && entry.decision !== filter.decision) return false
        return true
      })
      const limit = filter?.limit ?? 200
      return filtered.slice(0, Math.max(1, Math.min(limit, MAX_AUDIT_ENTRIES)))
    })

    const clearAudit = Effect.fn("PermissionPolicy.clearAudit")(function* () {
      yield* kv.set(AUDIT_KV_KEY, [] as unknown as KV.Value)
    })

    return Service.of({
      get,
      update,
      applyProfile,
      setEmergency,
      listGrants,
      grantTemporary,
      revokeGrant,
      revokeAllGrants,
      evaluatePolicy,
      recordAudit,
      listAudit,
      clearAudit,
    })
  }),
)

export const node = makeGlobalNode({
  service: Service,
  layer,
  deps: [KV.node, Bus.node],
})
