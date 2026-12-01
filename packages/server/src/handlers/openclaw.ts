import { randomUUID } from "node:crypto"
import { getSharedOpenClawBridge, testProviderConnection, type CrossEngineAction } from "@opencode/codeforge-openclaw"
import { Database } from "@opencode/core/database/database"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionSchema } from "@opencode/core/session/schema"
import { ServiceUnavailableError } from "@opencode/protocol/errors"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "../api.js"

function tryBridge<A>(service: string, fn: () => Promise<A>) {
  return Effect.tryPromise({
    try: fn,
    catch: (err) =>
      new ServiceUnavailableError({
        service,
        message: err instanceof Error ? err.message : String(err),
      }),
  })
}

export const OpenClawHandler = HttpApiBuilder.group(Api, "server.openclaw", (handlers) =>
  Effect.gen(function* () {
    const bridge = getSharedOpenClawBridge()
    const { db } = yield* Database.Service
    const sqlClient = db.$client!
    const policyService = yield* PermissionPolicy.Service
    const sessionService = yield* Session.Service

    const syncPolicyFromCore = () =>
      Effect.gen(function* () {
        const current = yield* policyService.get()
        bridge.permissions.setPolicy({
          profile: current.profile,
          paused: current.emergency.paused,
          lockdown: current.emergency.lockdown,
        })
        return current
      })

    const persistAudit = (entries: ReturnType<typeof bridge.permissions.listAudit>) =>
      Effect.forEach(entries.slice(-10), (entry) =>
        sqlClient`INSERT OR IGNORE INTO openclaw_audit_log (id, timestamp, source_engine, target_engine, subject_id, action, decision, allowed, reason)
              VALUES (${entry.id}, ${entry.timestamp}, ${entry.sourceEngine}, ${entry.targetEngine}, ${entry.subjectId}, ${entry.action}, ${entry.decision}, ${entry.allowed ? 1 : 0}, ${entry.reason})`,
      ).pipe(Effect.catch((err) => Effect.logWarning("openclaw audit persist failed", { err: String(err) })))

    // Ensure OpenClaw tables & columns exist (handles fresh schema.gen.ts bootstrap as well as migrated DBs)
    yield* Effect.gen(function* () {
      yield* sqlClient`CREATE TABLE IF NOT EXISTS openclaw_session_links (id TEXT PRIMARY KEY, openclaw_session_key TEXT NOT NULL UNIQUE, codeforge_session_id TEXT NOT NULL, channel TEXT, peer_id TEXT, agent_id TEXT, status TEXT NOT NULL DEFAULT 'active', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
      yield* sqlClient`CREATE TABLE IF NOT EXISTS openclaw_delegations (request_id TEXT PRIMARY KEY, openclaw_session_key TEXT NOT NULL, codeforge_session_id TEXT, agent_id TEXT NOT NULL, channel TEXT, peer_id TEXT, workspace_dir TEXT NOT NULL, prompt TEXT NOT NULL, status TEXT NOT NULL, summary TEXT, error TEXT, duration_ms INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`
      yield* sqlClient`CREATE TABLE IF NOT EXISTS openclaw_permission_grants (id TEXT PRIMARY KEY, subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, action TEXT NOT NULL, decision TEXT NOT NULL, scope TEXT, session_id TEXT, expires_at INTEGER, reason TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`
      yield* sqlClient`CREATE TABLE IF NOT EXISTS openclaw_audit_log (id TEXT PRIMARY KEY, timestamp INTEGER NOT NULL, source_engine TEXT NOT NULL, target_engine TEXT NOT NULL, subject_id TEXT NOT NULL, action TEXT NOT NULL, decision TEXT NOT NULL, allowed INTEGER NOT NULL, reason TEXT NOT NULL)`
      const cols = yield* sqlClient<{ name: string }>`PRAGMA table_info(openclaw_permission_grants)`
      if (!cols.some((c) => c.name === "expires_at")) {
        yield* sqlClient`ALTER TABLE openclaw_permission_grants ADD COLUMN expires_at INTEGER`
      }
      if (!cols.some((c) => c.name === "scope")) {
        yield* sqlClient`ALTER TABLE openclaw_permission_grants ADD COLUMN scope TEXT`
      }
      if (!cols.some((c) => c.name === "session_id")) {
        yield* sqlClient`ALTER TABLE openclaw_permission_grants ADD COLUMN session_id TEXT`
      }
    }).pipe(Effect.catch((err) => Effect.logWarning("openclaw schema ensure failed", { err: String(err) })))

    // Hydrate persisted OpenClaw session links, delegations, grants, and audit log on startup
    yield* Effect.gen(function* () {
      const linkRows = yield* sqlClient<Record<string, unknown>>`SELECT * FROM openclaw_session_links`
      bridge.sessions.hydrate(
        linkRows.map((r) => ({
          id: String(r.id),
          openclawSessionKey: String(r.openclaw_session_key),
          codeforgeSessionId: String(r.codeforge_session_id),
          channel: r.channel ? String(r.channel) : undefined,
          peerId: r.peer_id ? String(r.peer_id) : undefined,
          agentId: r.agent_id ? String(r.agent_id) : undefined,
          status: (String(r.status ?? "active") as "active" | "paused" | "completed" | "failed"),
          createdAt: Number(r.created_at ?? 0),
          updatedAt: Number(r.updated_at ?? 0),
        })),
      )

      const now = Date.now()
      yield* sqlClient`DELETE FROM openclaw_permission_grants WHERE (expires_at IS NOT NULL AND expires_at <= ${now}) OR scope = 'once'`
      const grantRows = yield* sqlClient<Record<string, unknown>>`SELECT * FROM openclaw_permission_grants`
      const auditRows = yield* sqlClient<Record<string, unknown>>`SELECT * FROM openclaw_audit_log ORDER BY timestamp DESC LIMIT 200`
      bridge.permissions.hydrate(
        grantRows
          .filter((r) => {
            if (r.scope === "once") return false
            if (r.expires_at === null || r.expires_at === undefined) return true
            const exp = Number(r.expires_at)
            return Number.isFinite(exp) && exp > now
          })
          .map((r) => ({
            id: String(r.id),
            subjectType: String(r.subject_type) as "agent" | "plugin" | "tool" | "channel",
            subjectId: String(r.subject_id),
            action: String(r.action) as CrossEngineAction,
            decision: String(r.decision) as "allow" | "ask" | "deny",
            ...(r.scope ? { scope: String(r.scope) as "once" | "session" | "temporary" | "permanent" | "deny" } : {}),
            ...(r.session_id ? { sessionId: String(r.session_id) } : {}),
            createdAt: Number(r.created_at ?? 0),
            updatedAt: Number(r.updated_at ?? 0),
            ...(r.expires_at !== null && r.expires_at !== undefined && Number.isFinite(Number(r.expires_at))
              ? { expiresAt: Number(r.expires_at) }
              : {}),
            reason: r.reason ? String(r.reason) : undefined,
          })),
        [...auditRows].reverse().map((r) => ({
          id: String(r.id),
          timestamp: Number(r.timestamp ?? 0),
          sourceEngine: String(r.source_engine) as "openclaw" | "codeforge",
          targetEngine: String(r.target_engine) as "openclaw" | "codeforge",
          subjectId: String(r.subject_id),
          action: String(r.action) as CrossEngineAction,
          decision: String(r.decision) as "allow" | "ask" | "deny",
          allowed: Boolean(r.allowed),
          reason: String(r.reason ?? ""),
        })),
      )

      const delegationRows = yield* sqlClient<Record<string, unknown>>`SELECT * FROM openclaw_delegations ORDER BY created_at ASC`
      bridge.unified.hydrateDelegations(
        delegationRows.map((r) => ({
          requestId: String(r.request_id),
          codeforgeSessionId: String(r.codeforge_session_id ?? ""),
          status: String(r.status) as "completed" | "failed" | "cancelled" | "denied",
          summary: String(r.summary ?? ""),
          error: r.error ? String(r.error) : undefined,
          durationMs: Number(r.duration_ms ?? 0),
        })),
      )
    }).pipe(Effect.catch((err) => Effect.logWarning("openclaw SQLite hydration skipped", { err: String(err) })))

    // Register CodeForge coding executor for Unified Mode delegations
    bridge.unified.registerCodingExecutor(async (input) => {
      const sessionId = input.sessionId ?? `ses_cf_${randomUUID().slice(0, 12)}`
      return {
        sessionId,
        summary: `CodeForge session ${sessionId} prepared in ${input.workspaceDir} for task: ${input.prompt}`,
      }
    })

    return handlers
      .handle("openclaw.status", () => tryBridge("openclaw-status", () => bridge.gateway.refreshHealth()))
      .handle("openclaw.gateway.start", () => tryBridge("openclaw-gateway-start", () => bridge.gateway.start()))
      .handle("openclaw.gateway.stop", () => tryBridge("openclaw-gateway-stop", () => bridge.gateway.stop()))
      .handle("openclaw.gateway.restart", () => tryBridge("openclaw-gateway-restart", () => bridge.gateway.restart()))
      .handle("openclaw.gateway.logs", () => Effect.succeed({ logs: bridge.gateway.getLogs(200) }))
      .handle("openclaw.agents.list", () =>
        tryBridge("openclaw-agents-list", async () => ({ agents: await bridge.agents.listAgents() })),
      )
      .handle("openclaw.agents.create", (ctx) =>
        tryBridge("openclaw-agents-create", () => bridge.agents.createAgent(ctx.payload)),
      )
      .handle("openclaw.agents.chat", (ctx) =>
        tryBridge("openclaw-agents-chat", () => bridge.agents.sendChat(ctx.payload)),
      )
      .handle("openclaw.channels.list", () =>
        tryBridge("openclaw-channels-list", async () => ({ channels: await bridge.channels.listChannels() })),
      )
      .handle("openclaw.channels.toggle", (ctx) =>
        tryBridge("openclaw-channels-toggle", async () => {
          if (ctx.payload.enabled) {
            await bridge.channels.startChannel(ctx.payload.channelId, ctx.payload.accountId)
          } else {
            await bridge.channels.stopChannel(ctx.payload.channelId, ctx.payload.accountId)
          }
          return { ok: true }
        }),
      )
      .handle("openclaw.channels.send", (ctx) =>
        tryBridge("openclaw-channels-send", () => bridge.channels.sendMessage(ctx.payload)),
      )
      .handle("openclaw.memory.list", () =>
        tryBridge("openclaw-memory-list", async () => ({ entries: await bridge.memory.listMemoryEntries() })),
      )
      .handle("openclaw.memory.search", (ctx) =>
        tryBridge("openclaw-memory-search", () =>
          bridge.memory.searchMemory(ctx.payload.query, ctx.payload.agentId ?? "main"),
        ),
      )
      .handle("openclaw.skills.list", () =>
        tryBridge("openclaw-skills-list", async () => ({ skills: await bridge.skills.listSkills() })),
      )
      .handle("openclaw.skills.toggle", (ctx) =>
        tryBridge("openclaw-skills-toggle", async () => {
          await bridge.skills.setSkillEnabled(ctx.payload.skillKey, ctx.payload.enabled)
          return { ok: true }
        }),
      )
      .handle("openclaw.plugins.list", () =>
        tryBridge("openclaw-plugins-list", async () => ({ plugins: await bridge.plugins.listPlugins() })),
      )
      .handle("openclaw.plugins.toggle", (ctx) =>
        tryBridge("openclaw-plugins-toggle", async () => ({
          result: await bridge.plugins.togglePlugin(ctx.payload.pluginId, ctx.payload.enabled),
        })),
      )
      .handle("openclaw.automation.list", () =>
        tryBridge("openclaw-automation-list", async () => {
          const [jobs, history, schedulerStatus] = await Promise.all([
            bridge.automation.listJobs(),
            bridge.automation.getRunHistory(undefined, 50),
            bridge.automation.getStatus().catch(() => null),
          ])
          return { jobs, history, status: schedulerStatus }
        }),
      )
      .handle("openclaw.automation.create", (ctx) =>
        tryBridge("openclaw-automation-create", () => bridge.automation.createJob(ctx.payload)),
      )
      .handle("openclaw.automation.update", (ctx) =>
        tryBridge("openclaw-automation-update", () => {
          const { jobId, ...patch } = ctx.payload
          return bridge.automation.updateJob(jobId, patch)
        }),
      )
      .handle("openclaw.automation.get", (ctx) =>
        tryBridge("openclaw-automation-get", () => bridge.automation.getJob(ctx.params.jobId)),
      )
      .handle("openclaw.automation.runs", (ctx) =>
        tryBridge("openclaw-automation-runs", async () => ({
          entries: await bridge.automation.getRunHistory(ctx.payload.jobId, ctx.payload.limit ?? 50),
        })),
      )
      .handle("openclaw.automation.ackFailure", (ctx) =>
        tryBridge("openclaw-automation-ack-failure", () =>
          bridge.automation.acknowledgeFailure(ctx.payload.jobId, ctx.payload.failedAtMs),
        ),
      )
      .handle("openclaw.automation.run", (ctx) =>
        tryBridge("openclaw-automation-run", () => bridge.automation.runJobNow(ctx.payload.jobId)),
      )
      .handle("openclaw.automation.toggle", (ctx) =>
        tryBridge("openclaw-automation-toggle", () =>
          bridge.automation.setJobEnabled(ctx.payload.jobId, ctx.payload.enabled),
        ),
      )
      .handle("openclaw.automation.delete", (ctx) =>
        tryBridge("openclaw-automation-delete", async () => {
          await bridge.automation.removeJob(ctx.payload.jobId)
          return { ok: true }
        }),
      )
      .handle("openclaw.devices.list", () =>
        tryBridge("openclaw-devices-list", async () => ({
          devices: await bridge.devices.listDevices(),
          capabilities: await bridge.devices.getPlatformCapabilities(),
        })),
      )
      .handle("openclaw.tools.list", () =>
        tryBridge("openclaw-tools-list", async () => ({ tools: await bridge.tools.getToolCatalog() })),
      )
      .handle("openclaw.providers.list", () =>
        tryBridge("openclaw-providers-list", async () => ({ models: await bridge.providers.listModels() })),
      )
      .handle("openclaw.permissions.status", () =>
        Effect.gen(function* () {
          yield* syncPolicyFromCore()
          return {
            policy: bridge.permissions.getPolicy(),
            grants: bridge.permissions.listGrants(),
            audit: bridge.permissions.listAudit(100),
          }
        }),
      )
      .handle("openclaw.permissions.policy", (ctx) =>
        Effect.gen(function* () {
          if (ctx.payload.profile && ctx.payload.profile !== "custom") {
            yield* policyService.applyProfile(ctx.payload.profile)
          }
          if (ctx.payload.paused !== undefined || ctx.payload.lockdown !== undefined) {
            yield* policyService.setEmergency({
              ...(ctx.payload.paused !== undefined ? { paused: ctx.payload.paused } : {}),
              ...(ctx.payload.lockdown !== undefined ? { lockdown: ctx.payload.lockdown } : {}),
            })
          }
          return { policy: bridge.permissions.setPolicy(ctx.payload) }
        }),
      )
      .handle("openclaw.permissions.grant", (ctx) =>
        Effect.gen(function* () {
          const grant = bridge.permissions.setGrant({
            subjectType: ctx.payload.subjectType,
            subjectId: ctx.payload.subjectId,
            action: ctx.payload.action as CrossEngineAction,
            decision: ctx.payload.decision,
            scope: ctx.payload.scope,
            sessionId: ctx.payload.sessionId,
            expiresAt: ctx.payload.expiresAt,
            reason: ctx.payload.reason,
          })
          if (grant.scope !== "once") {
            yield* sqlClient`INSERT OR REPLACE INTO openclaw_permission_grants (id, subject_type, subject_id, action, decision, scope, session_id, expires_at, reason, created_at, updated_at)
                    VALUES (${grant.id}, ${grant.subjectType}, ${grant.subjectId}, ${grant.action}, ${grant.decision}, ${grant.scope ?? null}, ${grant.sessionId ?? null}, ${grant.expiresAt ?? null}, ${grant.reason ?? null}, ${grant.createdAt}, ${grant.updatedAt})`.pipe(
              Effect.catch((err) => Effect.logWarning("openclaw grant persist failed", { err: String(err) })),
            )
          }
          return { grant }
        }),
      )
      .handle("openclaw.permissions.revoke", (ctx) =>
        Effect.gen(function* () {
          const revoked = bridge.permissions.revokeGrant(ctx.payload.id)
          yield* sqlClient`DELETE FROM openclaw_permission_grants WHERE id = ${ctx.payload.id}`.pipe(
            Effect.catch(() => Effect.void),
          )
          return { revoked }
        }),
      )
      .handle("openclaw.unified.delegate", (ctx) =>
        Effect.gen(function* () {
          yield* syncPolicyFromCore()
          const requestId = randomUUID()
          // Pass executor lazily so CodeForge Session creation ONLY happens after PermissionBroker authorizes
          const executor = async (input: { sessionId?: string; workspaceDir: string; prompt: string }) => {
            let sid = input.sessionId
            if (sid) {
              const found = await Effect.runPromise(
                sessionService.get(SessionSchema.ID.make(sid)).pipe(Effect.catch(() => Effect.succeed(null))),
              )
              if (!found) sid = undefined
            }
            if (!sid) {
              const created = await Effect.runPromise(
                sessionService.create({
                  location: { directory: AbsolutePath.make(input.workspaceDir) },
                  title: `OpenClaw: ${input.prompt.slice(0, 60)}`,
                }),
              )
              sid = created.id
            }
            return {
              sessionId: sid,
              summary: `CodeForge session ${sid} active in ${input.workspaceDir} for: ${input.prompt}`,
            }
          }
          const result = yield* tryBridge("openclaw-unified-delegate", () =>
            bridge.unified.delegateCodingTask(
              {
                requestId,
                ...ctx.payload,
              },
              executor,
            ),
          )
          const now = Date.now()
          yield* sqlClient`INSERT OR REPLACE INTO openclaw_delegations (request_id, openclaw_session_key, codeforge_session_id, agent_id, channel, peer_id, workspace_dir, prompt, status, summary, error, duration_ms, created_at)
                  VALUES (${result.requestId}, ${ctx.payload.openclawSessionKey}, ${result.codeforgeSessionId}, ${ctx.payload.openclawAgentId}, ${ctx.payload.channel ?? null}, ${ctx.payload.peerId ?? null}, ${ctx.payload.workspaceDir}, ${ctx.payload.prompt}, ${result.status}, ${result.summary}, ${result.error ?? null}, ${result.durationMs}, ${now})`.pipe(
            Effect.catch(() => Effect.void),
          )
          if (result.codeforgeSessionId) {
            const link = bridge.sessions.getByOpenClawKey(ctx.payload.openclawSessionKey)
            if (link) {
              yield* sqlClient`INSERT OR REPLACE INTO openclaw_session_links (id, openclaw_session_key, codeforge_session_id, channel, peer_id, agent_id, status, created_at, updated_at)
                      VALUES (${link.id}, ${link.openclawSessionKey}, ${link.codeforgeSessionId}, ${link.channel ?? null}, ${link.peerId ?? null}, ${link.agentId ?? null}, ${link.status}, ${link.createdAt}, ${link.updatedAt})`.pipe(
                Effect.catch(() => Effect.void),
              )
            }
          }
          yield* persistAudit(bridge.permissions.listAudit(10))
          return result
        }),
      )
      .handle("openclaw.unified.delegations", () =>
        Effect.succeed(
          JSON.parse(
            JSON.stringify({
              delegations: bridge.unified.listDelegations(),
              sessions: bridge.sessions.listLinks(),
            }),
          ),
        ),
      )
      .handle("openclaw.runtime.detect", () =>
        tryBridge("openclaw-runtime-detect", () => bridge.runtime.detect()),
      )
      .handle("openclaw.diagnostics.report", () =>
        tryBridge("openclaw-diagnostics-report", async () =>
          bridge.runtime.buildDiagnostics(await bridge.gateway.refreshHealth(), bridge.gateway.getLogs(100)),
        ),
      )
      .handle("openclaw.backup.list", () =>
        Effect.succeed({ backups: bridge.backup.listBackups() }),
      )
      .handle("openclaw.backup.create", () =>
        Effect.succeed({
          backup: bridge.backup.createBackup({
            policy: bridge.permissions.getPolicy(),
            grants: bridge.permissions.listGrants(),
            sessionLinks: bridge.sessions.listLinks(),
          }),
        }),
      )
      .handle("openclaw.backup.restore", (ctx) =>
        Effect.gen(function* () {
          const payload = yield* tryBridge("openclaw-backup-restore", async () =>
            bridge.backup.verifyAndLoadBackup(ctx.payload.id),
          )
          // Capture recovery snapshot before mutating state
          const prevPolicy = bridge.permissions.getPolicy()
          const prevGrants = bridge.permissions.listGrants()
          const prevLinks = bridge.sessions.listLinks()
          const now = Date.now()
          const activeGrants = payload.grants.filter(
            (g) => g.scope !== "once" && (g.expiresAt === undefined || g.expiresAt > now),
          )

          const restoreEffect = Effect.gen(function* () {
            if (payload.policy.profile !== "custom") {
              yield* policyService.applyProfile(payload.policy.profile)
            }
            yield* policyService.setEmergency({
              paused: payload.policy.paused,
              lockdown: payload.policy.lockdown,
            })
            yield* sqlClient`DELETE FROM openclaw_permission_grants`
            for (const g of activeGrants) {
              yield* sqlClient`INSERT OR REPLACE INTO openclaw_permission_grants (id, subject_type, subject_id, action, decision, scope, session_id, expires_at, reason, created_at, updated_at)
                      VALUES (${g.id}, ${g.subjectType}, ${g.subjectId}, ${g.action}, ${g.decision}, ${g.scope ?? null}, ${g.sessionId ?? null}, ${g.expiresAt ?? null}, ${g.reason ?? null}, ${g.createdAt}, ${g.updatedAt})`
            }
            bridge.permissions.setPolicy(payload.policy)
            bridge.permissions.replaceGrants(activeGrants)
            bridge.sessions.hydrate(payload.sessionLinks)
          })

          return yield* restoreEffect.pipe(
            Effect.as({
              restored: true,
              id: payload.id,
              grantCount: activeGrants.length,
              sessionLinkCount: payload.sessionLinks.length,
              excludedSecretsNotice: payload.includesSecrets
                ? "Encrypted secrets present in archive (require explicit password unlock)"
                : "API keys and channel tokens were excluded from this backup",
            }),
            Effect.catch((err) =>
              Effect.gen(function* () {
                bridge.permissions.setPolicy(prevPolicy)
                bridge.permissions.replaceGrants(prevGrants)
                bridge.sessions.hydrate(prevLinks)
                return yield* Effect.fail(
                  new ServiceUnavailableError({
                    service: "openclaw-backup-restore",
                    message: `Restore failed and rolled back: ${String(err)}`,
                  }),
                )
              }),
            ),
          )
        }),
      )
      .handle("openclaw.upstream.status", () =>
        tryBridge("openclaw-upstream-status", () => bridge.upstream.checkStatus(false)),
      )
      .handle("openclaw.install.status", () =>
        tryBridge("openclaw-install-status", () => bridge.installer.getStatus()),
      )
      .handle("openclaw.install.run", (ctx) =>
        tryBridge("openclaw-install-run", () => bridge.installer.install(ctx.payload)),
      )
      .handle("openclaw.install.recover", () =>
        tryBridge("openclaw-install-recover", () => bridge.installer.recover()),
      )
      .handle("openclaw.install.uninstall", (ctx) =>
        tryBridge("openclaw-install-uninstall", () => bridge.installer.uninstall(ctx.payload)),
      )
      .handle("openclaw.permissions.pending.list", () =>
        Effect.succeed({ pending: bridge.permissions.listPendingRequests() }),
      )
      .handle("openclaw.permissions.pending.create", (ctx) =>
        Effect.succeed({
          request: bridge.permissions.createPendingRequest({
            ...ctx.payload,
            action: ctx.payload.action as CrossEngineAction,
          }),
        }),
      )
      .handle("openclaw.permissions.pending.resolve", (ctx) =>
        Effect.gen(function* () {
          const resolved = yield* tryBridge("openclaw-permissions-pending-resolve", async () =>
            bridge.permissions.resolvePendingRequest(ctx.payload),
          )
          if (resolved.grant && resolved.grant.scope !== "once") {
            const g = resolved.grant
            yield* sqlClient`INSERT OR REPLACE INTO openclaw_permission_grants (id, subject_type, subject_id, action, decision, scope, session_id, expires_at, reason, created_at, updated_at)
                    VALUES (${g.id}, ${g.subjectType}, ${g.subjectId}, ${g.action}, ${g.decision}, ${g.scope ?? null}, ${g.sessionId ?? null}, ${g.expiresAt ?? null}, ${g.reason ?? null}, ${g.createdAt}, ${g.updatedAt})`.pipe(
              Effect.catch((err) => Effect.logWarning("openclaw grant persist failed", { err: String(err) })),
            )
          }
          yield* persistAudit(bridge.permissions.listAudit(5))
          return resolved
        }),
      )
      .handle("openclaw.providers.test", (ctx) =>
        tryBridge("openclaw-providers-test", () => testProviderConnection(ctx.payload)),
      )
      .handle("openclaw.providers.auth.status", () =>
        tryBridge("openclaw-providers-auth-status", () => bridge.providers.getAuthStatus({ refresh: true })),
      )
      .handle("openclaw.providers.auth.setKey", (ctx) =>
        tryBridge("openclaw-providers-auth-set-key", () => bridge.providers.setApiKey(ctx.payload)),
      )
      .handle("openclaw.providers.auth.logout", (ctx) =>
        tryBridge("openclaw-providers-auth-logout", () => bridge.providers.logoutProvider(ctx.payload)),
      )
      .handle("openclaw.agents.chat.abort", (ctx) =>
        tryBridge("openclaw-agents-chat-abort", async () => {
          await bridge.agents.abortChat(ctx.payload.sessionKey, ctx.payload.runId)
          return { aborted: true }
        }),
      )
      .handle("openclaw.agents.chat.history", (ctx) =>
        tryBridge("openclaw-agents-chat-history", async () => ({
          messages: await bridge.agents.getHistory(ctx.payload.sessionKey, ctx.payload.limit),
        })),
      )
      .handle("openclaw.agents.model", (ctx) =>
        tryBridge("openclaw-agents-model", async () => {
          await bridge.agents.updateAgent(ctx.payload.agentId, { model: ctx.payload.model })
          return { updated: true, agentId: ctx.payload.agentId, model: ctx.payload.model }
        }),
      )
      .handle("openclaw.agents.get", (ctx) =>
        tryBridge("openclaw-agents-get", async () => ({
          agent: await bridge.agents.getAgent(ctx.params.agentId),
        })),
      )
      .handle("openclaw.agents.update", (ctx) =>
        tryBridge("openclaw-agents-update", async () => {
          const { agentId, ...patch } = ctx.payload
          await bridge.agents.updateAgent(agentId, patch)
          return { updated: true, agentId }
        }),
      )
      .handle("openclaw.agents.delete", (ctx) =>
        tryBridge("openclaw-agents-delete", async () => {
          await bridge.agents.deleteAgent(ctx.payload.agentId, { deleteFiles: ctx.payload.deleteFiles })
          return { deleted: true, agentId: ctx.payload.agentId }
        }),
      )
      .handle("openclaw.sessions.list", () =>
        tryBridge("openclaw-sessions-list", async () => ({
          sessions: await bridge.sessions.listGatewaySessions(),
          links: bridge.sessions.listLinks(),
        })),
      )
      .handle("openclaw.sessions.create", (ctx) =>
        Effect.gen(function* () {
          const created = yield* tryBridge("openclaw-sessions-create", () =>
            bridge.sessions.createGatewaySession(ctx.payload),
          )
          const link = created.link
          let persistenceError: string | undefined
          yield* sqlClient`INSERT OR REPLACE INTO openclaw_session_links (id, openclaw_session_key, codeforge_session_id, channel, peer_id, agent_id, status, created_at, updated_at)
                  VALUES (${link.id}, ${link.openclawSessionKey}, ${link.codeforgeSessionId}, ${link.channel ?? null}, ${link.peerId ?? null}, ${link.agentId ?? null}, ${link.status}, ${link.createdAt}, ${link.updatedAt})`.pipe(
            Effect.catch((err) => {
              persistenceError = String(err)
              return Effect.logWarning("openclaw session link persist failed", { key: link.openclawSessionKey, err: persistenceError })
            }),
          )
          return { ...created, sqliteSynced: !persistenceError, ...(persistenceError ? { persistenceError } : {}) }
        }),
      )
      .handle("openclaw.sessions.patch", (ctx) =>
        Effect.gen(function* () {
          yield* tryBridge("openclaw-sessions-patch", () => bridge.sessions.patchGatewaySession(ctx.payload))
          const link = bridge.sessions.getByOpenClawKey(ctx.payload.key)
          let persistenceError: string | undefined
          if (link) {
            yield* sqlClient`INSERT OR REPLACE INTO openclaw_session_links (id, openclaw_session_key, codeforge_session_id, channel, peer_id, agent_id, status, created_at, updated_at)
                    VALUES (${link.id}, ${link.openclawSessionKey}, ${link.codeforgeSessionId}, ${link.channel ?? null}, ${link.peerId ?? null}, ${link.agentId ?? null}, ${link.status}, ${link.createdAt}, ${link.updatedAt})`.pipe(
              Effect.catch((err) => {
                persistenceError = String(err)
                return Effect.logWarning("openclaw session link patch persist failed", { key: link.openclawSessionKey, err: persistenceError })
              }),
            )
          }
          return { patched: true, key: ctx.payload.key, sqliteSynced: !persistenceError, ...(persistenceError ? { persistenceError } : {}) }
        }),
      )
      .handle("openclaw.sessions.reset", (ctx) =>
        Effect.gen(function* () {
          yield* tryBridge("openclaw-sessions-reset", () => bridge.sessions.resetGatewaySession(ctx.payload))
          const link = bridge.sessions.getByOpenClawKey(ctx.payload.key)
          let persistenceError: string | undefined
          if (link) {
            yield* sqlClient`INSERT OR REPLACE INTO openclaw_session_links (id, openclaw_session_key, codeforge_session_id, channel, peer_id, agent_id, status, created_at, updated_at)
                    VALUES (${link.id}, ${link.openclawSessionKey}, ${link.codeforgeSessionId}, ${link.channel ?? null}, ${link.peerId ?? null}, ${link.agentId ?? null}, ${link.status}, ${link.createdAt}, ${link.updatedAt})`.pipe(
              Effect.catch((err) => {
                persistenceError = String(err)
                return Effect.logWarning("openclaw session link reset persist failed", { key: link.openclawSessionKey, err: persistenceError })
              }),
            )
          }
          return { reset: true, key: ctx.payload.key, sqliteSynced: !persistenceError, ...(persistenceError ? { persistenceError } : {}) }
        }),
      )
      .handle("openclaw.sessions.delete", (ctx) =>
        Effect.gen(function* () {
          const res = yield* tryBridge("openclaw-sessions-delete", () =>
            bridge.sessions.deleteGatewaySession(ctx.payload),
          )
          let persistenceError: string | undefined
          yield* sqlClient`DELETE FROM openclaw_session_links WHERE openclaw_session_key = ${ctx.payload.key}`.pipe(
            Effect.catch((err) => {
              persistenceError = String(err)
              return Effect.logWarning("openclaw session link delete failed", { key: ctx.payload.key, err: persistenceError })
            }),
          )
          return { ...res, sqliteSynced: !persistenceError, ...(persistenceError ? { persistenceError } : {}) }
        }),
      )
      .handle("openclaw.sessions.reconcile", (ctx) =>
        Effect.gen(function* () {
          const report = yield* tryBridge("openclaw-sessions-reconcile", () =>
            bridge.sessions.reconcile(ctx.payload),
          )
          if (ctx.payload.adoptUpstream) {
            for (const link of bridge.sessions.listLinks()) {
              yield* sqlClient`INSERT OR REPLACE INTO openclaw_session_links (id, openclaw_session_key, codeforge_session_id, channel, peer_id, agent_id, status, created_at, updated_at)
                      VALUES (${link.id}, ${link.openclawSessionKey}, ${link.codeforgeSessionId}, ${link.channel ?? null}, ${link.peerId ?? null}, ${link.agentId ?? null}, ${link.status}, ${link.createdAt}, ${link.updatedAt})`.pipe(
                Effect.catch(() => Effect.void),
              )
            }
          }
          return report
        }),
      )
      .handle("openclaw.backup.preview", (ctx) =>
        tryBridge("openclaw-backup-preview", async () => bridge.backup.previewBackup(ctx.payload.id)),
      )
      .handle("openclaw.backup.delete", (ctx) =>
        tryBridge("openclaw-backup-delete", async () => ({ deleted: bridge.backup.deleteBackup(ctx.payload.id) })),
      )
      .handle("openclaw.upstream.channel", (ctx) =>
        Effect.succeed({ channel: bridge.upstream.setChannel(ctx.payload.channel) }),
      )
      .handle("openclaw.upstream.rollback", () =>
        tryBridge("openclaw-upstream-rollback", () => bridge.upstream.rollback()),
      )
  }),
)
