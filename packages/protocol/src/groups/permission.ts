import { Agent } from "@opencode/schema/agent"
import { Location } from "@opencode/schema/location"
import { Permission } from "@opencode/schema/permission"
import { PermissionPolicy } from "@opencode/schema/permission-policy"
import { PermissionSaved } from "@opencode/schema/permission-saved"
import { Project } from "@opencode/schema/project"
import { Session } from "@opencode/schema/session"
import { Context, Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware, HttpApiSchema, OpenApi } from "effect/http-api"
import {
  ConflictError,
  LocationNotFoundError,
  PermissionNotFoundError,
  PermissionSavedNotFoundError,
  SessionNotFoundError,
} from "../errors.js"
import { LocationQuery, locationQueryOpenApi } from "./location.js"

export const makePermissionGroup = <
  LocationId extends HttpApiMiddleware.AnyId,
  LocationService,
  SessionLocationId extends HttpApiMiddleware.AnyId,
  SessionLocationService,
>(
  locationMiddleware: Context.Key<LocationId, LocationService>,
  sessionLocationMiddleware: Context.Key<SessionLocationId, SessionLocationService>,
) =>
  HttpApiGroup.make("server.permission")
    .add(
      HttpApiEndpoint.get("permission.request.list", "/api/permission/request", {
        query: LocationQuery,
        success: Location.response(Schema.Array(Permission.Request)),
      })
        .middleware(locationMiddleware)
        .annotateMerge(locationQueryOpenApi)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "permission.request.list",
            summary: "List pending permission requests",
            description: "Retrieve pending permission requests for a location.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.get("permission.saved.list", "/api/permission/saved", {
        query: Schema.Struct({ projectID: Project.ID.pipe(Schema.optional) }),
        success: Schema.Struct({ data: Schema.Array(PermissionSaved.Info) }),
      })
        .middleware(locationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "permission.saved.list",
            summary: "List saved permissions",
            description: "Retrieve saved permissions, optionally filtered by project.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.patch("permission.saved.update", "/api/permission/saved/:id", {
        params: { id: PermissionSaved.ID },
        payload: Schema.Struct({
          action: Schema.String.pipe(Schema.optional),
          resource: Schema.String.pipe(Schema.optional),
        }),
        success: Schema.Struct({ data: PermissionSaved.Info }),
        error: [PermissionSavedNotFoundError, ConflictError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.saved.update",
          summary: "Update saved permission",
          description:
            "Change the action or resource of a saved permission. Fails with a conflict when the project already has a saved permission with the same action and resource.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.delete("permission.saved.remove", "/api/permission/saved/:id", {
        params: { id: PermissionSaved.ID },
        success: HttpApiSchema.NoContent,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.saved.remove",
          summary: "Remove saved permission",
          description: "Remove a saved permission by ID.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("session.permission.create", "/api/session/:sessionID/permission", {
        params: { sessionID: Session.ID },
        payload: Schema.Struct({
          id: Permission.ID.pipe(Schema.optional),
          action: Permission.Request.fields.action,
          resources: Permission.Request.fields.resources,
          save: Permission.Request.fields.save,
          metadata: Permission.Request.fields.metadata,
          source: Permission.Request.fields.source,
          agent: Agent.ID.pipe(Schema.optional),
        }),
        success: Schema.Struct({
          data: Schema.Struct({ id: Permission.ID, effect: Permission.Effect }),
        }),
        error: SessionNotFoundError,
      })
        .middleware(sessionLocationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "session.permission.create",
            summary: "Create permission request",
            description: "Evaluate and, when approval is required, create a permission request for a session.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.get("session.permission.list", "/api/session/:sessionID/permission", {
        params: { sessionID: Session.ID },
        success: Schema.Struct({ data: Schema.Array(Permission.Request) }),
        error: [SessionNotFoundError, LocationNotFoundError],
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "session.permission.list",
          summary: "List session permission requests",
          description: "Retrieve pending permission requests owned by a session.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.get("session.permission.get", "/api/session/:sessionID/permission/:requestID", {
        params: { sessionID: Session.ID, requestID: Permission.ID },
        success: Schema.Struct({ data: Permission.Request }),
        error: [SessionNotFoundError, PermissionNotFoundError],
      })
        .middleware(sessionLocationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "session.permission.get",
            summary: "Get permission request",
            description: "Retrieve a pending permission request owned by a session.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.post("session.permission.reply", "/api/session/:sessionID/permission/:requestID/reply", {
        params: { sessionID: Session.ID, requestID: Permission.ID },
        payload: Schema.Struct({
          decision: Permission.Reply,
          message: Schema.String.pipe(Schema.optional),
        }),
        success: HttpApiSchema.NoContent,
        error: [SessionNotFoundError, PermissionNotFoundError],
      })
        .middleware(sessionLocationMiddleware)
        .annotateMerge(
          OpenApi.annotations({
            identifier: "session.permission.reply",
            summary: "Reply to pending permission request",
            description: "Respond to a pending permission request owned by a session.",
          }),
        ),
    )
    .add(
      HttpApiEndpoint.get("permission.policy.get", "/api/permission/policy", {
        success: Schema.Struct({ data: PermissionPolicy.Settings }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.policy.get",
          summary: "Get global permission policy",
          description: "Retrieve the current Permission Center policy, profile, and emergency controls.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.patch("permission.policy.update", "/api/permission/policy", {
        payload: Schema.Struct({
          profile: PermissionPolicy.Profile.pipe(Schema.optional),
          categories: Schema.Record(Schema.String, PermissionPolicy.CategoryEffect).pipe(Schema.optional),
          emergency: Schema.Struct({
            paused: Schema.Boolean.pipe(Schema.optional),
            lockdown: Schema.Boolean.pipe(Schema.optional),
            computerControlDisabled: Schema.Boolean.pipe(Schema.optional),
          }).pipe(Schema.optional),
          terminal: Schema.Struct({
            allowPatterns: Schema.Array(Schema.String).pipe(Schema.optional),
            denyPatterns: Schema.Array(Schema.String).pipe(Schema.optional),
            blockDangerous: Schema.Boolean.pipe(Schema.optional),
            requireApprovalForHighRisk: Schema.Boolean.pipe(Schema.optional),
          }).pipe(Schema.optional),
          filesystem: Schema.Struct({
            allowedPaths: Schema.Array(Schema.String).pipe(Schema.optional),
            readOnlyPaths: Schema.Array(Schema.String).pipe(Schema.optional),
            blockedPaths: Schema.Array(Schema.String).pipe(Schema.optional),
            protectSensitivePaths: Schema.Boolean.pipe(Schema.optional),
          }).pipe(Schema.optional),
          network: Schema.Struct({
            allowedDomains: Schema.Array(Schema.String).pipe(Schema.optional),
            blockedDomains: Schema.Array(Schema.String).pipe(Schema.optional),
            blockPrivateNetworks: Schema.Boolean.pipe(Schema.optional),
          }).pipe(Schema.optional),
          applications: Schema.Struct({
            allowedApps: Schema.Array(Schema.String).pipe(Schema.optional),
            blockedApps: Schema.Array(Schema.String).pipe(Schema.optional),
          }).pipe(Schema.optional),
          plugins: Schema.Struct({
            disabledPlugins: Schema.Array(Schema.String).pipe(Schema.optional),
            trustedPlugins: Schema.Array(Schema.String).pipe(Schema.optional),
          }).pipe(Schema.optional),
        }),
        success: Schema.Struct({ data: PermissionPolicy.Settings }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.policy.update",
          summary: "Update global permission policy",
          description: "Update Permission Center categories, rules, or emergency controls.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("permission.policy.profile", "/api/permission/policy/profile", {
        payload: Schema.Struct({
          profile: Schema.Literals(["strict", "balanced", "autonomous"]),
        }),
        success: Schema.Struct({ data: PermissionPolicy.Settings }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.policy.profile",
          summary: "Apply permission profile",
          description: "Apply a preset permission profile (strict, balanced, or autonomous).",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("permission.policy.emergency", "/api/permission/policy/emergency", {
        payload: Schema.Struct({
          paused: Schema.Boolean.pipe(Schema.optional),
          lockdown: Schema.Boolean.pipe(Schema.optional),
          computerControlDisabled: Schema.Boolean.pipe(Schema.optional),
        }),
        success: Schema.Struct({ data: PermissionPolicy.Settings }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.policy.emergency",
          summary: "Update emergency controls",
          description: "Toggle Pause All AI Actions, Security Lockdown, or Disable Computer Control.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.get("permission.grants.list", "/api/permission/grants", {
        success: Schema.Struct({ data: Schema.Array(PermissionPolicy.TemporaryGrant) }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.grants.list",
          summary: "List temporary permission grants",
          description: "Retrieve active temporary permission grants.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.post("permission.grants.create", "/api/permission/grants", {
        payload: Schema.Struct({
          action: Schema.String,
          resource: Schema.String,
          ttlMs: Schema.Number,
          reason: Schema.String.pipe(Schema.optional),
        }),
        success: Schema.Struct({ data: PermissionPolicy.TemporaryGrant }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.grants.create",
          summary: "Create temporary permission grant",
          description: "Grant temporary time-limited approval for an action and resource.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.delete("permission.grants.revokeAll", "/api/permission/grants", {
        success: Schema.Struct({ data: Schema.Struct({ revoked: Schema.Number }) }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.grants.revokeAll",
          summary: "Revoke all temporary grants",
          description: "Immediately revoke all active temporary permission grants.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.delete("permission.grants.revoke", "/api/permission/grants/:id", {
        params: { id: Schema.String },
        success: HttpApiSchema.NoContent,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.grants.revoke",
          summary: "Revoke temporary grant",
          description: "Revoke a single temporary permission grant by ID.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.get("permission.audit.list", "/api/permission/audit", {
        query: Schema.Struct({
          category: PermissionPolicy.Category.pipe(Schema.optional),
          decision: PermissionPolicy.AuditDecision.pipe(Schema.optional),
          limit: Schema.NumberFromString.pipe(Schema.optional),
        }),
        success: Schema.Struct({ data: Schema.Array(PermissionPolicy.AuditEntry) }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.audit.list",
          summary: "List permission audit log",
          description: "Retrieve secret-redacted permission and tool authorization audit entries.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.delete("permission.audit.clear", "/api/permission/audit", {
        success: HttpApiSchema.NoContent,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.audit.clear",
          summary: "Clear permission audit log",
          description: "Clear stored permission audit history.",
        }),
      ),
    )
    .add(
      HttpApiEndpoint.get("permission.computerControl.status", "/api/permission/computer-control", {
        success: Schema.Struct({ data: PermissionPolicy.ComputerControlStatus }),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "permission.computerControl.status",
          summary: "Get computer control status",
          description: "Check whether a native OS computer control driver is available.",
        }),
      ),
    )
    .annotateMerge(OpenApi.annotations({ title: "permission", description: "Permission & Device Control Center routes." }))
