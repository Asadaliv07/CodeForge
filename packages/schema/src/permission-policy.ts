export * as PermissionPolicy from "./permission-policy.js"

import { Schema } from "effect"
import { ephemeral, inventory } from "./event.js"
import { optional } from "./schema.js"

export const Profile = Schema.Literals(["strict", "balanced", "autonomous", "custom"]).annotate({
  identifier: "PermissionPolicy.Profile",
})
export type Profile = typeof Profile.Type

export const CategoryEffect = Schema.Literals(["allow", "ask", "deny"]).annotate({
  identifier: "PermissionPolicy.CategoryEffect",
})
export type CategoryEffect = typeof CategoryEffect.Type

export const Category = Schema.Literals([
  "terminal",
  "filesystem_read",
  "filesystem_write",
  "external_directory",
  "computer_control",
  "browser",
  "network",
  "applications",
  "clipboard",
  "system",
  "plugins",
  "secrets",
]).annotate({ identifier: "PermissionPolicy.Category" })
export type Category = typeof Category.Type

export const RiskLevel = Schema.Literals(["low", "moderate", "high", "critical"]).annotate({
  identifier: "PermissionPolicy.RiskLevel",
})
export type RiskLevel = typeof RiskLevel.Type

export const Categories = Schema.Struct({
  terminal: CategoryEffect,
  filesystem_read: CategoryEffect,
  filesystem_write: CategoryEffect,
  external_directory: CategoryEffect,
  computer_control: CategoryEffect,
  browser: CategoryEffect,
  network: CategoryEffect,
  applications: CategoryEffect,
  clipboard: CategoryEffect,
  system: CategoryEffect,
  plugins: CategoryEffect,
  secrets: CategoryEffect,
}).annotate({ identifier: "PermissionPolicy.Categories" })
export type Categories = typeof Categories.Type

export const EmergencyState = Schema.Struct({
  paused: Schema.Boolean,
  lockdown: Schema.Boolean,
  computerControlDisabled: Schema.Boolean,
}).annotate({ identifier: "PermissionPolicy.EmergencyState" })
export type EmergencyState = typeof EmergencyState.Type

export const TerminalPolicy = Schema.Struct({
  allowPatterns: Schema.Array(Schema.String),
  denyPatterns: Schema.Array(Schema.String),
  blockDangerous: Schema.Boolean,
  requireApprovalForHighRisk: Schema.Boolean,
}).annotate({ identifier: "PermissionPolicy.TerminalPolicy" })
export type TerminalPolicy = typeof TerminalPolicy.Type

export const FilesystemPolicy = Schema.Struct({
  allowedPaths: Schema.Array(Schema.String),
  readOnlyPaths: Schema.Array(Schema.String),
  blockedPaths: Schema.Array(Schema.String),
  protectSensitivePaths: Schema.Boolean,
}).annotate({ identifier: "PermissionPolicy.FilesystemPolicy" })
export type FilesystemPolicy = typeof FilesystemPolicy.Type

export const NetworkPolicy = Schema.Struct({
  allowedDomains: Schema.Array(Schema.String),
  blockedDomains: Schema.Array(Schema.String),
  blockPrivateNetworks: Schema.Boolean,
}).annotate({ identifier: "PermissionPolicy.NetworkPolicy" })
export type NetworkPolicy = typeof NetworkPolicy.Type

export const ApplicationsPolicy = Schema.Struct({
  allowedApps: Schema.Array(Schema.String),
  blockedApps: Schema.Array(Schema.String),
}).annotate({ identifier: "PermissionPolicy.ApplicationsPolicy" })
export type ApplicationsPolicy = typeof ApplicationsPolicy.Type

export const PluginsPolicy = Schema.Struct({
  disabledPlugins: Schema.Array(Schema.String),
  trustedPlugins: Schema.Array(Schema.String),
}).annotate({ identifier: "PermissionPolicy.PluginsPolicy" })
export type PluginsPolicy = typeof PluginsPolicy.Type

export const Settings = Schema.Struct({
  profile: Profile,
  categories: Categories,
  emergency: EmergencyState,
  terminal: TerminalPolicy,
  filesystem: FilesystemPolicy,
  network: NetworkPolicy,
  applications: ApplicationsPolicy,
  plugins: PluginsPolicy,
  updatedAt: Schema.Number,
}).annotate({ identifier: "PermissionPolicy.Settings" })
export type Settings = typeof Settings.Type

export const TemporaryGrant = Schema.Struct({
  id: Schema.String,
  action: Schema.String,
  resource: Schema.String,
  expiresAt: Schema.Number,
  createdAt: Schema.Number,
  reason: Schema.String.pipe(optional),
}).annotate({ identifier: "PermissionPolicy.TemporaryGrant" })
export type TemporaryGrant = typeof TemporaryGrant.Type

export const AuditDecision = Schema.Literals([
  "allow",
  "ask",
  "deny",
  "approved_once",
  "approved_always",
  "rejected",
]).annotate({ identifier: "PermissionPolicy.AuditDecision" })
export type AuditDecision = typeof AuditDecision.Type

export const AuditSource = Schema.Literals([
  "policy",
  "profile",
  "rule",
  "temporary_grant",
  "emergency",
  "guard",
  "user",
  "agent",
]).annotate({ identifier: "PermissionPolicy.AuditSource" })
export type AuditSource = typeof AuditSource.Type

export const AuditEntry = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.Number,
  sessionID: Schema.String.pipe(optional),
  agent: Schema.String.pipe(optional),
  action: Schema.String,
  category: Category,
  resources: Schema.Array(Schema.String),
  decision: AuditDecision,
  source: AuditSource,
  reason: Schema.String.pipe(optional),
  risk: RiskLevel.pipe(optional),
}).annotate({ identifier: "PermissionPolicy.AuditEntry" })
export type AuditEntry = typeof AuditEntry.Type

export const ComputerControlStatus = Schema.Struct({
  supported: Schema.Boolean,
  driverAvailable: Schema.Boolean,
  platform: Schema.String,
  reason: Schema.String.pipe(optional),
}).annotate({ identifier: "PermissionPolicy.ComputerControlStatus" })
export type ComputerControlStatus = typeof ComputerControlStatus.Type

export const PolicyUpdated = ephemeral({
  type: "permission.policy.updated",
  schema: {
    settings: Settings,
  },
})

export const AuditLogged = ephemeral({
  type: "permission.audit.logged",
  schema: {
    entry: AuditEntry,
  },
})

export const Event = {
  PolicyUpdated,
  AuditLogged,
  Definitions: inventory(PolicyUpdated, AuditLogged),
}

