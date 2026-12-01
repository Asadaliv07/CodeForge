import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"

export interface OpenClawToolCatalogItem {
  readonly name: string
  readonly description: string
  readonly source: string
  readonly permission: string
}

export class OpenClawToolBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
  ) {}

  async getToolCatalog(agentId?: string): Promise<readonly OpenClawToolCatalogItem[]> {
    let res: { groups?: Array<{ tools?: Array<Record<string, unknown>>; label?: string }> } | undefined
    try {
      res = await this.gateway.rpc<{ groups?: Array<{ tools?: Array<Record<string, unknown>>; label?: string }> }>(
        "tools.catalog",
        agentId ? { agentId } : {},
      )
    } catch {
      return []
    }
    const groups = Array.isArray(res?.groups) ? res.groups : []
    const items: OpenClawToolCatalogItem[] = []
    for (const g of groups) {
      for (const t of g.tools ?? []) {
        items.push({
          name: String(t.name ?? t.id ?? ""),
          description: String(t.description ?? ""),
          source: String(g.label ?? t.source ?? "openclaw"),
          permission: String(t.permission ?? "openclaw:agent.execute"),
        })
      }
    }
    return items
  }

  async invokeTool(input: { tool: string; args: Record<string, unknown>; sessionKey?: string }): Promise<unknown> {
    const isBrowser = input.tool.toLowerCase().includes("browser")
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "tool",
      subjectId: input.tool,
      action: isBrowser ? "openclaw:browser.use" : "openclaw:agent.execute",
    })
    return this.gateway.rpc("tools.invoke", input)
  }
}
