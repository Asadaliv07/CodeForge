import { Instance } from "@opencode/core/instance/service"
import { Location } from "@opencode/core/location"
import { Permission } from "@opencode/core/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { PermissionSaved } from "@opencode/core/permission/saved"
import { Session } from "@opencode/core/session"
import { Effect } from "effect"
import { HttpApiBuilder, HttpApiSchema } from "effect/http-api"
import { Api } from "../api"
import { ConflictError, PermissionNotFoundError, PermissionSavedNotFoundError } from "@opencode/protocol/errors"
import { locationErrors, response, sessionInfo } from "../location"
import { missingSession } from "./session-error"

function missingRequest(id: Permission.ID) {
  return new PermissionNotFoundError({ requestID: id, message: `Permission request not found: ${id}` })
}

export const PermissionHandler = HttpApiBuilder.group(Api, "server.permission", (handlers) =>
  Effect.gen(function* () {
    const instances = yield* Instance.Service
    const sessions = yield* Session.Service
    const requireOwnedRequest = Effect.fnUntraced(function* (
      sessionID: Permission.Request["sessionID"],
      requestID: Permission.ID,
    ) {
      const permission = yield* Permission.Service
      const request = yield* permission.get(requestID)
      if (!request || request.sessionID !== sessionID) return yield* missingRequest(requestID)
      return { permission, request }
    })

    return handlers
      .handle(
        "permission.request.list",
        Effect.fn(function* () {
          const permission = yield* Permission.Service
          return yield* response(permission.list())
        }),
      )
      .handle(
        "session.permission.create",
        Effect.fn(function* (ctx) {
          const permission = yield* Permission.Service
          return {
            data: yield* permission
              .ask({
                id: ctx.payload.id,
                sessionID: ctx.params.sessionID,
                action: ctx.payload.action,
                resources: ctx.payload.resources,
                save: ctx.payload.save,
                metadata: ctx.payload.metadata,
                source: ctx.payload.source,
                agent: ctx.payload.agent,
              })
              .pipe(Effect.catchTag("Session.NotFoundError", missingSession)),
          }
        }),
      )
      .handle(
        "session.permission.list",
        Effect.fn(function* (ctx) {
          const session = yield* sessionInfo(sessions, ctx.params.sessionID)
          const requests = yield* Permission.Service.use((permission) =>
            permission.forSession(ctx.params.sessionID),
          ).pipe(instances.provide(session), locationErrors)
          return { data: requests }
        }),
      )
      .handle(
        "session.permission.get",
        Effect.fn(function* (ctx) {
          const owned = yield* requireOwnedRequest(ctx.params.sessionID, ctx.params.requestID)
          return { data: owned.request }
        }),
      )
      .handle(
        "session.permission.reply",
        Effect.fn(function* (ctx) {
          const owned = yield* requireOwnedRequest(ctx.params.sessionID, ctx.params.requestID)
          yield* owned.permission
            .reply({ requestID: ctx.params.requestID, reply: ctx.payload.decision, message: ctx.payload.message })
            .pipe(Effect.catchTag("Permission.NotFoundError", () => missingRequest(ctx.params.requestID)))
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "permission.saved.list",
        Effect.fn(function* (ctx) {
          const location = yield* Location.Service
          const saved = yield* PermissionSaved.Service
          return {
            data: yield* saved.list({
              projectID: ctx.query.projectID ?? location.project.id,
            }),
          }
        }),
      )
      .handle(
        "permission.saved.update",
        Effect.fn(function* (ctx) {
          const saved = yield* PermissionSaved.Service
          return {
            data: yield* saved
              .update({ id: ctx.params.id, action: ctx.payload.action, resource: ctx.payload.resource })
              .pipe(
                Effect.catchTags({
                  "PermissionSaved.NotFoundError": (error) =>
                    new PermissionSavedNotFoundError({
                      id: error.id,
                      message: `Saved permission not found: ${error.id}`,
                    }),
                  "PermissionSaved.ConflictError": (error) =>
                    new ConflictError({
                      resource: error.id,
                      message: `A saved permission already allows ${error.action} for ${error.resource}`,
                    }),
                }),
              ),
          }
        }),
      )
      .handle(
        "permission.saved.remove",
        Effect.fn(function* (ctx) {
          const saved = yield* PermissionSaved.Service
          yield* saved.remove(ctx.params.id)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "permission.policy.get",
        Effect.fn(function* () {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.get() }
        }),
      )
      .handle(
        "permission.policy.update",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.update(ctx.payload as PermissionPolicy.PolicyUpdateInput) }
        }),
      )
      .handle(
        "permission.policy.profile",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.applyProfile(ctx.payload.profile) }
        }),
      )
      .handle(
        "permission.policy.emergency",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.setEmergency(ctx.payload) }
        }),
      )
      .handle(
        "permission.grants.list",
        Effect.fn(function* () {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.listGrants() }
        }),
      )
      .handle(
        "permission.grants.create",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          return { data: yield* policy.grantTemporary(ctx.payload) }
        }),
      )
      .handle(
        "permission.grants.revokeAll",
        Effect.fn(function* () {
          const policy = yield* PermissionPolicy.Service
          return { data: { revoked: yield* policy.revokeAllGrants() } }
        }),
      )
      .handle(
        "permission.grants.revoke",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          yield* policy.revokeGrant(ctx.params.id)
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "permission.audit.list",
        Effect.fn(function* (ctx) {
          const policy = yield* PermissionPolicy.Service
          return {
            data: yield* policy.listAudit({
              category: ctx.query.category,
              decision: ctx.query.decision,
              limit: ctx.query.limit,
            }),
          }
        }),
      )
      .handle(
        "permission.audit.clear",
        Effect.fn(function* () {
          const policy = yield* PermissionPolicy.Service
          yield* policy.clearAudit()
          return HttpApiSchema.NoContent.make()
        }),
      )
      .handle(
        "permission.computerControl.status",
        Effect.fn(function* () {
          return {
            data: {
              supported: process.platform === "darwin" || process.platform === "win32" || process.platform === "linux",
              driverAvailable: false,
              platform: process.platform,
              reason:
                "No native OS input/screen automation driver is attached in this runtime. Permissions and emergency controls are enforced, and a native driver can be plugged into ComputerControl.Driver.",
            },
          }
        }),
      )
  }),
)
