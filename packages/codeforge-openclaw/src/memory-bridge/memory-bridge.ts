import { readdirSync, readFileSync, statSync, existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { OpenClawGatewayManager } from "../gateway/gateway-manager.js"
import { CrossEnginePermissionBroker } from "../permission-bridge/permission-broker.js"
import type { MemorySearchResult, OpenClawMemoryEntry } from "../types.js"

export class OpenClawMemoryBridge {
  constructor(
    private readonly gateway: OpenClawGatewayManager,
    private readonly broker: CrossEnginePermissionBroker,
    private readonly stateDir?: string,
  ) {}

  async listMemoryEntries(scope: OpenClawMemoryEntry["scope"] = "workspace", ownerId = "main"): Promise<readonly OpenClawMemoryEntry[]> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: ownerId,
      action: "openclaw:memory.read",
    })

    const entries: OpenClawMemoryEntry[] = []
    const baseDir = this.stateDir ?? join(homedir(), ".openclaw")
    const memoryDir = join(baseDir, "workspace", "memory")
    if (existsSync(memoryDir)) {
      for (const file of readdirSync(memoryDir)) {
        if (!file.endsWith(".md") && !file.endsWith(".txt")) continue
        const fullPath = join(memoryDir, file)
        const st = statSync(fullPath)
        const content = readFileSync(fullPath, "utf8")
        entries.push({
          id: `${scope}:${ownerId}:${file}`,
          scope,
          ownerId,
          path: fullPath,
          title: file,
          preview: content.slice(0, 280),
          updatedAt: st.mtimeMs,
          sizeBytes: st.size,
        })
      }
    }
    return entries
  }

  async searchMemory(query: string, agentId = "main", maxResults = 20): Promise<MemorySearchResult> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: agentId,
      action: "openclaw:memory.read",
    })

    if (this.gateway.getStatus().connected) {
      const res = await this.gateway.rpc<{
        searchMode?: "hybrid" | "fts-only"
        warning?: string
        results?: Array<{ path?: string; snippet?: string; score?: number; startLine?: number }>
      }>("memory.search", { query, agentId, maxResults })
      const mode = res?.searchMode === "fts-only" ? "fts-only" : "semantic"
      const results = Array.isArray(res?.results) ? res.results : []
      return {
        mode,
        warning: res?.warning,
        entries: results.map((r, idx) => ({
          id: `search:${agentId}:${idx}:${r.path ?? "memory"}`,
          scope: "agent",
          ownerId: agentId,
          path: String(r.path ?? ""),
          title: String(r.path ?? "Memory Match"),
          preview: String(r.snippet ?? ""),
          updatedAt: Date.now(),
          sizeBytes: String(r.snippet ?? "").length,
        })),
      }
    }

    const all = await this.listMemoryEntries("workspace", agentId)
    const q = query.trim().toLowerCase()
    const filtered = !q
      ? all
      : all.filter((entry) => entry.title.toLowerCase().includes(q) || entry.preview.toLowerCase().includes(q))
    return {
      mode: "workspace-fallback",
      warning: "OpenClaw Gateway offline; using local workspace file fallback (not semantic search)",
      entries: filtered,
    }
  }

  async getMemoryFile(path: string, agentId = "main"): Promise<unknown> {
    this.broker.assertAllowed({
      sourceEngine: "codeforge",
      targetEngine: "openclaw",
      subjectType: "agent",
      subjectId: agentId,
      action: "openclaw:memory.read",
    })
    return this.gateway.rpc("memory.get", { path, agentId })
  }

  async getStatus(agentId = "main"): Promise<unknown> {
    return this.gateway.rpc("memory.status", { agentId }).catch(() =>
      this.gateway.rpc("doctor.memory.status", {}),
    )
  }
}
