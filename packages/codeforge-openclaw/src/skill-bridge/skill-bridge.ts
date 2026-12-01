import { readdirSync, readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { OpenClawSkillInfo } from "../types.js"

export class OpenClawSkillBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
    private readonly upstreamRoot: string,
  ) {}

  async listSkills(): Promise<readonly OpenClawSkillInfo[]> {
    try {
      const res = await this.gateway.rpc<{ skills?: Array<Record<string, unknown>> }>("skills.status", {})
      if (Array.isArray(res?.skills) && res.skills.length > 0) {
        return res.skills.map((s) => ({
          key: String(s.skillKey ?? s.name ?? ""),
          name: String(s.name ?? s.skillKey ?? ""),
          description: String(s.description ?? ""),
          source: (s.source as OpenClawSkillInfo["source"]) ?? "bundled",
          enabled: Boolean(s.enabled ?? !s.disabled),
          path: typeof s.filePath === "string" ? s.filePath : undefined,
        }))
      }
    } catch {
      // Fall back to scanning bundled skills/ directory when gateway is offline
    }

    const skillsDir = join(this.upstreamRoot, "skills")
    if (!existsSync(skillsDir)) return []
    const items: OpenClawSkillInfo[] = []
    for (const dir of readdirSync(skillsDir)) {
      const skillMd = join(skillsDir, dir, "SKILL.md")
      if (!existsSync(skillMd)) continue
      const content = readFileSync(skillMd, "utf8")
      const descMatch = content.match(/description:\s*(.+)/i)
      items.push({
        key: dir,
        name: dir,
        description: descMatch?.[1]?.trim() ?? "OpenClaw bundled skill",
        source: "bundled",
        enabled: true,
        path: skillMd,
      })
    }
    return items
  }

  async setSkillEnabled(skillKey: string, enabled: boolean): Promise<void> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "tool",
      subjectId: skillKey,
      action: "openclaw:skill.manage",
    })
    await this.gateway.rpc("skills.update", { skillKey, enabled })
  }

  async installSkill(name: string, installId?: string): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "tool",
      subjectId: name,
      action: "openclaw:skill.manage",
    })
    return this.gateway.rpc("skills.install", { name, ...(installId ? { installId } : {}) })
  }
}
