import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { redactSecrets } from "../lifecycle/process-supervisor.js"

export interface OpenClawModelInfo {
  readonly id: string
  readonly provider: string
  readonly name: string
  readonly contextWindow?: number
  readonly reasoning?: boolean
  readonly source: "gateway"
}

export interface OpenClawProviderProfileSummary {
  readonly profileId: string
  readonly type: string
  readonly displayName?: string
  readonly source?: string
  readonly logoutSupported?: boolean
}

export interface OpenClawProviderAuthStatusItem {
  readonly provider: string
  readonly displayName: string
  readonly status: string
  readonly hasApiKey: boolean
  readonly nativeAuth?: string
  readonly profiles: readonly OpenClawProviderProfileSummary[]
}

export interface OpenClawProviderAuthStatusResult {
  readonly ts: number
  readonly providers: readonly OpenClawProviderAuthStatusItem[]
}

export interface OpenClawProviderAuthMutationResult {
  readonly provider: string
  readonly profileId: string
  readonly warning?: string
}

export interface OpenClawProviderLogoutResult {
  readonly provider: string
  readonly removedProfiles: number
  readonly abortedRunIds: readonly string[]
  readonly warning?: string
}

export class OpenClawProviderBridge {
  constructor(private readonly gateway: OpenClawGatewayManager) {}

  async listModels(): Promise<readonly OpenClawModelInfo[]> {
    const res = await this.gateway.rpc<{ models?: Array<Record<string, unknown>> }>("models.list", {})
    const models = Array.isArray(res?.models) ? res.models : []
    return models.map((m) => ({
      id: String(m.id ?? ""),
      provider: String(m.provider ?? "unknown"),
      name: String(m.name ?? m.id ?? ""),
      contextWindow: typeof m.contextWindow === "number" ? m.contextWindow : undefined,
      reasoning: typeof m.reasoning === "boolean" ? m.reasoning : undefined,
      source: "gateway" as const,
    }))
  }

  async getAuthStatus(options?: { refresh?: boolean; agentId?: string }): Promise<OpenClawProviderAuthStatusResult> {
    const res = await this.gateway.rpc<{
      ts?: number
      providers?: Array<Record<string, unknown>>
    }>("models.authStatus", {
      ...(options?.refresh ? { refresh: true } : {}),
      ...(options?.agentId ? { agentId: options.agentId } : {}),
    })
    const rawProviders = Array.isArray(res?.providers) ? res.providers : []
    const providers: OpenClawProviderAuthStatusItem[] = rawProviders.map((p) => {
      const rawProfiles = Array.isArray(p.profiles) ? (p.profiles as Array<Record<string, unknown>>) : []
      const safeProfiles: OpenClawProviderProfileSummary[] = rawProfiles.map((prof) => ({
        profileId: String(prof.profileId ?? ""),
        type: String(prof.type ?? "unknown"),
        ...(typeof prof.displayName === "string" ? { displayName: prof.displayName } : {}),
        ...(typeof prof.source === "string" ? { source: prof.source } : {}),
        ...(typeof prof.logoutSupported === "boolean" ? { logoutSupported: prof.logoutSupported } : {}),
      }))
      const hasApiKey =
        Boolean(p.apiKey) ||
        safeProfiles.some((prof) => prof.type === "api_key")
      return {
        provider: String(p.provider ?? ""),
        displayName: String(p.displayName ?? p.provider ?? ""),
        status: String(p.status ?? "unknown"),
        hasApiKey,
        ...(typeof p.nativeAuth === "string" ? { nativeAuth: p.nativeAuth } : {}),
        profiles: safeProfiles,
      }
    })
    return {
      ts: typeof res?.ts === "number" ? res.ts : Date.now(),
      providers,
    }
  }

  async setApiKey(input: {
    provider: string
    apiKey: string
    agentId?: string
  }): Promise<OpenClawProviderAuthMutationResult> {
    const provider = input.provider.trim()
    const apiKey = input.apiKey.trim()
    if (!provider) throw new Error("Provider ID is required")
    if (!apiKey) throw new Error("API key is required")
    try {
      const res = await this.gateway.rpc<{
        provider?: string
        profileId?: string
        warning?: string
      }>("models.authSetApiKey", {
        provider,
        apiKey,
        ...(input.agentId ? { agentId: input.agentId } : {}),
      })
      return {
        provider: String(res?.provider ?? provider),
        profileId: String(res?.profileId ?? ""),
        ...(typeof res?.warning === "string" && res.warning ? { warning: redactSecrets(res.warning) } : {}),
      }
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }

  async logoutProvider(input: { provider: string; agentId?: string }): Promise<OpenClawProviderLogoutResult> {
    const provider = input.provider.trim()
    if (!provider) throw new Error("Provider ID is required")
    try {
      const res = await this.gateway.rpc<{
        provider?: string
        removedProfiles?: unknown[]
        abortedRunIds?: string[]
        warning?: string
      }>("models.authLogout", {
        provider,
        credentialType: "api_key",
        ...(input.agentId ? { agentId: input.agentId } : {}),
      })
      return {
        provider: String(res?.provider ?? provider),
        removedProfiles: Array.isArray(res?.removedProfiles) ? res.removedProfiles.length : 0,
        abortedRunIds: Array.isArray(res?.abortedRunIds) ? res.abortedRunIds.map(String) : [],
        ...(typeof res?.warning === "string" && res.warning ? { warning: redactSecrets(res.warning) } : {}),
      }
    } catch (err) {
      throw new Error(redactSecrets(err instanceof Error ? err.message : String(err)))
    }
  }
}
