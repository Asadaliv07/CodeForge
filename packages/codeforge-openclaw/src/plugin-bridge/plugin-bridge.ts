import { readdirSync, readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawPluginInfo } from "../types.js"

export class OpenClawPluginBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
    private readonly upstreamRoot: string,
  ) {}

  async listPlugins(): Promise<readonly OpenClawPluginInfo[]> {
    const extDir = join(this.upstreamRoot, "extensions")
    if (!existsSync(extDir)) return []

    const plugins: OpenClawPluginInfo[] = []
    for (const dir of readdirSync(extDir)) {
      const pkgPath = join(extDir, dir, "package.json")
      if (!existsSync(pkgPath)) continue
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
          name?: string
          version?: string
          description?: string
          openclaw?: { kind?: OpenClawPluginInfo["kind"]; permissions?: string[] }
        }
        plugins.push({
          id: dir,
          name: pkg.name ?? dir,
          version: pkg.version ?? "0.0.0",
          description: pkg.description ?? "",
          kind: pkg.openclaw?.kind ?? "extension",
          enabled: true,
          permissions: pkg.openclaw?.permissions ?? [],
          compatible: true,
        })
      } catch {
        // skip malformed manifest
      }
    }
    return plugins
  }

  async togglePlugin(pluginId: string, enabled: boolean): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "plugin",
      subjectId: pluginId,
      action: "openclaw:plugin.manage",
    })
    return this.gateway.rpc("plugins.setEnabled", { pluginId, enabled })
  }

  async reloadPlugin(pluginId?: string): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "plugin",
      subjectId: pluginId ?? "*",
      action: "openclaw:plugin.manage",
    })
    return pluginId ? this.gateway.rpc("plugins.reload", { pluginId }) : this.gateway.rpc("plugins.refresh", {})
  }

  async installPlugin(spec: string): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "plugin",
      subjectId: spec,
      action: "openclaw:plugin.manage",
    })
    return this.gateway.rpc("plugins.install", { spec })
  }

  async uninstallPlugin(pluginId: string): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "plugin",
      subjectId: pluginId,
      action: "openclaw:plugin.manage",
    })
    return this.gateway.rpc("plugins.uninstall", { pluginId })
  }
}
