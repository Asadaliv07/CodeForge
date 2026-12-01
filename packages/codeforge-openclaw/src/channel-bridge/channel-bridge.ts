import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawChannelStatus } from "../types.js"

const MACOS_SUPPORTED_CHANNELS = new Set([
  "telegram",
  "discord",
  "whatsapp",
  "slack",
  "googlechat",
  "signal",
  "imessage",
  "matrix",
  "nostr",
  "irc",
  "mattermost",
  "msteams",
])

export class OpenClawChannelBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  async listChannels(): Promise<readonly OpenClawChannelStatus[]> {
    const res = await this.gateway.rpc<{
      channels?: Record<string, Record<string, unknown>>
      channelLabels?: Record<string, string>
    }>("channels.status", { probe: false })

    const channelsMap = res?.channels ?? {}
    const labels = res?.channelLabels ?? {}
    const platform = process.platform

    return Object.entries(channelsMap).map(([id, info]) => {
      const supported =
        id === "imessage" ? platform === "darwin" : MACOS_SUPPORTED_CHANNELS.has(id) || platform === "darwin"
      return {
        id,
        name: labels[id] ?? id,
        kind: id,
        enabled: Boolean(info.configured ?? info.enabled ?? false),
        connected: Boolean(info.running ?? info.connected ?? false),
        accountId: typeof info.accountId === "string" ? info.accountId : undefined,
        statusText: String(info.statusText ?? (info.running ? "connected" : "disconnected")),
        supportedOnPlatform: supported,
        lastError: typeof info.lastError === "string" ? info.lastError : undefined,
      }
    })
  }

  async startChannel(channelId: string, accountId?: string): Promise<void> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "channel",
      subjectId: channelId,
      action: "openclaw:channel.manage",
    })
    await this.gateway.rpc("channels.start", { channel: channelId, ...(accountId ? { accountId } : {}) })
  }

  async stopChannel(channelId: string, accountId?: string): Promise<void> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "channel",
      subjectId: channelId,
      action: "openclaw:channel.manage",
    })
    await this.gateway.rpc("channels.stop", { channel: channelId, ...(accountId ? { accountId } : {}) })
  }

  async logoutChannel(channelId: string, accountId?: string): Promise<void> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "channel",
      subjectId: channelId,
      action: "openclaw:channel.manage",
    })
    await this.gateway.rpc("channels.logout", { channel: channelId, ...(accountId ? { accountId } : {}) })
  }

  async sendMessage(input: { channel: string; target: string; message: string; accountId?: string }): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "channel",
      subjectId: input.channel,
      action: "openclaw:channel.send",
    })
    return this.gateway.rpc("send", {
      channel: input.channel,
      to: input.target,
      message: input.message,
      ...(input.accountId ? { accountId: input.accountId } : {}),
    })
  }
}
