import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawDeviceInfo } from "../types.js"

export class OpenClawDeviceBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  async listDevices(): Promise<readonly OpenClawDeviceInfo[]> {
    const res = await this.gateway.rpc<{ nodes?: Array<Record<string, unknown>> }>("node.list", {})
    const nodes = Array.isArray(res?.nodes) ? res.nodes : []
    return nodes.map((n) => ({
      id: String(n.nodeId ?? n.id ?? ""),
      name: String(n.displayName ?? n.name ?? n.nodeId ?? "Device"),
      platform: String(n.platform ?? "unknown"),
      paired: Boolean(n.paired ?? true),
      connected: Boolean(n.connected ?? false),
      capabilities: Array.isArray(n.commands) ? n.commands.map(String) : [],
      lastSeenAt: typeof n.lastSeenAt === "number" ? n.lastSeenAt : undefined,
    }))
  }

  async listPairingRequests(): Promise<unknown> {
    return this.gateway.rpc("node.pair.list", {})
  }

  async approvePairing(requestId: string): Promise<void> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "tool",
      subjectId: requestId,
      action: "openclaw:device.invoke",
    })
    await this.gateway.rpc("node.pair.approve", { requestId })
  }

  async getPlatformCapabilities(): Promise<{
    platform: NodeJS.Platform
    imessage: boolean
    voice: boolean
    screen: boolean
    camera: boolean
  }> {
    return {
      platform: process.platform,
      imessage: process.platform === "darwin",
      voice: true,
      screen: process.platform === "darwin",
      camera: process.platform === "darwin",
    }
  }
}
