import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ServiceUnavailableError } from "../errors.js"

const AnyJson = Schema.Unknown

export const OpenClawGroup = HttpApiGroup.make("server.openclaw")
  .add(
    HttpApiEndpoint.get("openclaw.status", "/api/openclaw/status", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.gateway.start", "/api/openclaw/gateway/start", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.gateway.stop", "/api/openclaw/gateway/stop", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.gateway.restart", "/api/openclaw/gateway/restart", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.gateway.logs", "/api/openclaw/gateway/logs", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.agents.list", "/api/openclaw/agents", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.create", "/api/openclaw/agents", {
      payload: Schema.Struct({
        name: Schema.String,
        workspace: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
        emoji: Schema.optional(Schema.String),
        avatar: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.agents.get", "/api/openclaw/agents/:agentId", {
      params: { agentId: Schema.String },
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.update", "/api/openclaw/agents/update", {
      payload: Schema.Struct({
        agentId: Schema.String,
        name: Schema.optional(Schema.String),
        workspace: Schema.optional(Schema.String),
        model: Schema.optional(Schema.NullOr(Schema.String)),
        emoji: Schema.optional(Schema.String),
        avatar: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.delete", "/api/openclaw/agents/delete", {
      payload: Schema.Struct({
        agentId: Schema.String,
        deleteFiles: Schema.optional(Schema.Boolean),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.chat", "/api/openclaw/agents/chat", {
      payload: Schema.Struct({
        sessionKey: Schema.String,
        message: Schema.String,
        agentId: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
        idempotencyKey: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.chat.abort", "/api/openclaw/agents/chat/abort", {
      payload: Schema.Struct({
        sessionKey: Schema.String,
        runId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.chat.history", "/api/openclaw/agents/chat/history", {
      payload: Schema.Struct({
        sessionKey: Schema.String,
        limit: Schema.optional(Schema.Number),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.agents.model", "/api/openclaw/agents/model", {
      payload: Schema.Struct({
        agentId: Schema.String,
        model: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.channels.list", "/api/openclaw/channels", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.channels.toggle", "/api/openclaw/channels/toggle", {
      payload: Schema.Struct({
        channelId: Schema.String,
        enabled: Schema.Boolean,
        accountId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.channels.send", "/api/openclaw/channels/send", {
      payload: Schema.Struct({
        channel: Schema.String,
        target: Schema.String,
        message: Schema.String,
        accountId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.memory.list", "/api/openclaw/memory", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.memory.search", "/api/openclaw/memory/search", {
      payload: Schema.Struct({
        query: Schema.String,
        agentId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.skills.list", "/api/openclaw/skills", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.skills.toggle", "/api/openclaw/skills/toggle", {
      payload: Schema.Struct({
        skillKey: Schema.String,
        enabled: Schema.Boolean,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.plugins.list", "/api/openclaw/plugins", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.plugins.toggle", "/api/openclaw/plugins/toggle", {
      payload: Schema.Struct({
        pluginId: Schema.String,
        enabled: Schema.Boolean,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.automation.list", "/api/openclaw/automation", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.create", "/api/openclaw/automation", {
      payload: Schema.Struct({
        name: Schema.String,
        schedule: Schema.optional(Schema.String),
        scheduleKind: Schema.optional(Schema.Literals(["cron", "every", "at"])),
        everyMs: Schema.optional(Schema.Number),
        tz: Schema.optional(Schema.String),
        prompt: Schema.String,
        agentId: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
        sessionTarget: Schema.optional(Schema.Literals(["main", "isolated"])),
        wakeMode: Schema.optional(Schema.Literals(["next-heartbeat", "now"])),
        deleteAfterRun: Schema.optional(Schema.Boolean),
        description: Schema.optional(Schema.String),
        enabled: Schema.optional(Schema.Boolean),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.update", "/api/openclaw/automation/update", {
      payload: Schema.Struct({
        jobId: Schema.String,
        name: Schema.optional(Schema.String),
        enabled: Schema.optional(Schema.Boolean),
        schedule: Schema.optional(Schema.String),
        scheduleKind: Schema.optional(Schema.Literals(["cron", "every", "at"])),
        everyMs: Schema.optional(Schema.Number),
        tz: Schema.optional(Schema.String),
        prompt: Schema.optional(Schema.String),
        agentId: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
        description: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.automation.get", "/api/openclaw/automation/:jobId", {
      params: { jobId: Schema.String },
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.runs", "/api/openclaw/automation/runs", {
      payload: Schema.Struct({
        jobId: Schema.optional(Schema.String),
        limit: Schema.optional(Schema.Number),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.ackFailure", "/api/openclaw/automation/ack-failure", {
      payload: Schema.Struct({
        jobId: Schema.String,
        failedAtMs: Schema.Number,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.run", "/api/openclaw/automation/run", {
      payload: Schema.Struct({
        jobId: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.toggle", "/api/openclaw/automation/toggle", {
      payload: Schema.Struct({
        jobId: Schema.String,
        enabled: Schema.Boolean,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.automation.delete", "/api/openclaw/automation/delete", {
      payload: Schema.Struct({
        jobId: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.devices.list", "/api/openclaw/devices", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.tools.list", "/api/openclaw/tools", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.providers.list", "/api/openclaw/providers", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.permissions.status", "/api/openclaw/permissions", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.permissions.policy", "/api/openclaw/permissions/policy", {
      payload: Schema.Struct({
        profile: Schema.optional(Schema.Literals(["strict", "balanced", "autonomous", "custom"])),
        paused: Schema.optional(Schema.Boolean),
        lockdown: Schema.optional(Schema.Boolean),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.permissions.grant", "/api/openclaw/permissions/grant", {
      payload: Schema.Struct({
        subjectType: Schema.Literals(["agent", "plugin", "tool", "channel"]),
        subjectId: Schema.String,
        action: Schema.String,
        decision: Schema.Literals(["allow", "ask", "deny"]),
        scope: Schema.optional(Schema.Literals(["once", "session", "temporary", "permanent", "deny"])),
        sessionId: Schema.optional(Schema.String),
        expiresAt: Schema.optional(Schema.Number),
        reason: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.permissions.revoke", "/api/openclaw/permissions/revoke", {
      payload: Schema.Struct({
        id: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.unified.delegate", "/api/openclaw/unified/delegate", {
      payload: Schema.Struct({
        openclawSessionKey: Schema.String,
        openclawAgentId: Schema.String,
        workspaceDir: Schema.String,
        prompt: Schema.String,
        channel: Schema.optional(Schema.String),
        peerId: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.unified.delegations", "/api/openclaw/unified/delegations", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.runtime.detect", "/api/openclaw/runtime/detect", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.diagnostics.report", "/api/openclaw/diagnostics", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.backup.list", "/api/openclaw/backup", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.backup.create", "/api/openclaw/backup/create", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.backup.restore", "/api/openclaw/backup/restore", {
      payload: Schema.Struct({
        id: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.upstream.status", "/api/openclaw/upstream", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.install.status", "/api/openclaw/install/status", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.install.run", "/api/openclaw/install/run", {
      payload: Schema.Struct({ forceRebuild: Schema.optional(Schema.Boolean) }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.install.recover", "/api/openclaw/install/recover", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.install.uninstall", "/api/openclaw/install/uninstall", {
      payload: Schema.Struct({ removeUserData: Schema.optional(Schema.Boolean) }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.permissions.pending.list", "/api/openclaw/permissions/pending", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.permissions.pending.create", "/api/openclaw/permissions/pending", {
      payload: Schema.Struct({
        sourceEngine: Schema.Literals(["openclaw", "codeforge"]),
        targetEngine: Schema.Literals(["openclaw", "codeforge"]),
        subjectType: Schema.Literals(["agent", "plugin", "tool", "channel"]),
        subjectId: Schema.String,
        sessionId: Schema.optional(Schema.String),
        action: Schema.String,
        resource: Schema.optional(Schema.String),
        reason: Schema.String,
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.permissions.pending.resolve", "/api/openclaw/permissions/pending/resolve", {
      payload: Schema.Struct({
        id: Schema.String,
        decision: Schema.Literals(["allow", "deny"]),
        scope: Schema.optional(Schema.Literals(["once", "session", "temporary", "permanent", "deny"])),
        expiresAt: Schema.optional(Schema.Number),
        reason: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.providers.test", "/api/openclaw/providers/test", {
      payload: Schema.Struct({
        provider: Schema.Literals(["openai", "anthropic", "gemini", "openai-compatible"]),
        apiKey: Schema.String,
        baseUrl: Schema.optional(Schema.String),
        model: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.providers.auth.status", "/api/openclaw/providers/auth", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.providers.auth.setKey", "/api/openclaw/providers/auth/key", {
      payload: Schema.Struct({
        provider: Schema.String,
        apiKey: Schema.String,
        agentId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.providers.auth.logout", "/api/openclaw/providers/auth/logout", {
      payload: Schema.Struct({
        provider: Schema.String,
        agentId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.backup.preview", "/api/openclaw/backup/preview", {
      payload: Schema.Struct({ id: Schema.String }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.backup.delete", "/api/openclaw/backup/delete", {
      payload: Schema.Struct({ id: Schema.String }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.upstream.channel", "/api/openclaw/upstream/channel", {
      payload: Schema.Struct({ channel: Schema.Literals(["stable", "preview"]) }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.upstream.rollback", "/api/openclaw/upstream/rollback", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.get("openclaw.sessions.list", "/api/openclaw/sessions", {
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.sessions.create", "/api/openclaw/sessions", {
      payload: Schema.Struct({
        key: Schema.optional(Schema.String),
        agentId: Schema.optional(Schema.String),
        label: Schema.optional(Schema.String),
        displayName: Schema.optional(Schema.String),
        idempotencyKey: Schema.optional(Schema.String),
        codeforgeSessionId: Schema.optional(Schema.String),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.sessions.patch", "/api/openclaw/sessions/patch", {
      payload: Schema.Struct({
        key: Schema.String,
        agentId: Schema.optional(Schema.String),
        label: Schema.optional(Schema.NullOr(Schema.String)),
        model: Schema.optional(Schema.NullOr(Schema.String)),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.sessions.reset", "/api/openclaw/sessions/reset", {
      payload: Schema.Struct({
        key: Schema.String,
        agentId: Schema.optional(Schema.String),
        reason: Schema.optional(Schema.Literals(["reset", "new"])),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.sessions.delete", "/api/openclaw/sessions/delete", {
      payload: Schema.Struct({
        key: Schema.String,
        agentId: Schema.optional(Schema.String),
        deleteTranscript: Schema.optional(Schema.Boolean),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .add(
    HttpApiEndpoint.post("openclaw.sessions.reconcile", "/api/openclaw/sessions/reconcile", {
      payload: Schema.Struct({
        adoptUpstream: Schema.optional(Schema.Boolean),
      }),
      success: AnyJson,
      error: ServiceUnavailableError,
    }),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "openclaw",
      description: "OpenClaw dual-engine integration routes.",
    }),
  )
