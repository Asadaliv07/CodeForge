import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { Agent } from "@opencode/schema/agent"
import {
  OPENFORGE_AGENTS,
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import { Plugin as IntelligencePlugin } from "../../src/intelligence/plugin.js"

describe("OpenForge Agent Definitions", () => {
  it("defines exactly 5 specialized agents", () => {
    expect(OPENFORGE_AGENTS).toHaveLength(5)
    const ids = OPENFORGE_AGENTS.map((a) => a.id)
    expect(ids).toContain(Agent.ID.make("architect"))
    expect(ids).toContain(Agent.ID.make("developer"))
    expect(ids).toContain(Agent.ID.make("debugger"))
    expect(ids).toContain(Agent.ID.make("reviewer"))
    expect(ids).toContain(Agent.ID.make("tester"))
  })

  it("configures all agents with mode: 'all' for dual primary and subagent capability", () => {
    for (const agent of OPENFORGE_AGENTS) {
      expect(agent.mode).toBe("all")
      expect(agent.name.length).toBeGreaterThan(0)
      expect(agent.description.length).toBeGreaterThan(0)
      expect(agent.system.length).toBeGreaterThan(0)
    }
  })

  describe("Architect Agent", () => {
    it("has correct identity and prompt", () => {
      expect(OPENFORGE_AGENT_ARCHITECT.id).toBe(Agent.ID.make("architect"))
      expect(OPENFORGE_AGENT_ARCHITECT.name).toBe(Agent.Name.make("Architect"))
      expect(OPENFORGE_AGENT_ARCHITECT.system).toContain("OpenForge Architect Agent")
      expect(OPENFORGE_AGENT_ARCHITECT.system).toContain("READ-ONLY")
    })

    it("strictly denies file modification permissions", () => {
      const perms = OPENFORGE_AGENT_ARCHITECT.permissions
      const editRule = perms.find((p) => p.action === "edit" && p.resource === "*")
      const writeRule = perms.find((p) => p.action === "write" && p.resource === "*")
      const patchRule = perms.find((p) => p.action === "patch" && p.resource === "*")

      expect(editRule?.effect).toBe("deny")
      expect(writeRule?.effect).toBe("deny")
      expect(patchRule?.effect).toBe("deny")
    })

    it("allows reading, search, and non-destructive inspection", () => {
      const perms = OPENFORGE_AGENT_ARCHITECT.permissions
      const readRule = perms.find((p) => p.action === "read" && p.resource === "*")
      const globRule = perms.find((p) => p.action === "glob" && p.resource === "*")
      const grepRule = perms.find((p) => p.action === "grep" && p.resource === "*")
      const subagentRule = perms.find((p) => p.action === "subagent" && p.resource === "*")

      expect(readRule?.effect).toBe("allow")
      expect(globRule?.effect).toBe("allow")
      expect(grepRule?.effect).toBe("allow")
      expect(subagentRule?.effect).toBe("allow")
    })
  })

  describe("Developer Agent", () => {
    it("has correct identity and prompt", () => {
      expect(OPENFORGE_AGENT_DEVELOPER.id).toBe(Agent.ID.make("developer"))
      expect(OPENFORGE_AGENT_DEVELOPER.name).toBe(Agent.Name.make("Developer"))
      expect(OPENFORGE_AGENT_DEVELOPER.system).toContain("OpenForge Developer Agent")
    })

    it("allows general file creation and modification with env safeguards", () => {
      const perms = OPENFORGE_AGENT_DEVELOPER.permissions
      const wildcardRule = perms.find((p) => p.action === "*" && p.resource === "*")
      const envRule = perms.find((p) => p.action === "read" && p.resource === "*.env")

      expect(wildcardRule?.effect).toBe("allow")
      expect(envRule?.effect).toBe("ask")
    })
  })

  describe("Debugger Agent", () => {
    it("has correct identity and prompt", () => {
      expect(OPENFORGE_AGENT_DEBUGGER.id).toBe(Agent.ID.make("debugger"))
      expect(OPENFORGE_AGENT_DEBUGGER.name).toBe(Agent.Name.make("Debugger"))
      expect(OPENFORGE_AGENT_DEBUGGER.system).toContain("OpenForge Debugger Agent")
    })
  })

  describe("Code Reviewer Agent", () => {
    it("has correct identity and prompt", () => {
      expect(OPENFORGE_AGENT_CODE_REVIEWER.id).toBe(Agent.ID.make("reviewer"))
      expect(OPENFORGE_AGENT_CODE_REVIEWER.name).toBe(Agent.Name.make("Code Reviewer"))
      expect(OPENFORGE_AGENT_CODE_REVIEWER.system).toContain("OpenForge Code Reviewer Agent")
      expect(OPENFORGE_AGENT_CODE_REVIEWER.system).toContain("STRICTLY READ-ONLY")
    })

    it("enforces strict read-only permissions with no shell or edit access", () => {
      const perms = OPENFORGE_AGENT_CODE_REVIEWER.permissions
      const defaultRule = perms.find((p) => p.action === "*" && p.resource === "*")
      const editRule = perms.find((p) => p.action === "edit" && p.resource === "*")
      const writeRule = perms.find((p) => p.action === "write" && p.resource === "*")
      const patchRule = perms.find((p) => p.action === "patch" && p.resource === "*")
      const shellRule = perms.find((p) => p.action === "shell" && p.resource === "*")
      const subagentRule = perms.find((p) => p.action === "subagent" && p.resource === "*")

      expect(defaultRule?.effect).toBe("deny")
      expect(editRule?.effect).toBe("deny")
      expect(writeRule?.effect).toBe("deny")
      expect(patchRule?.effect).toBe("deny")
      expect(shellRule?.effect).toBe("deny")
      expect(subagentRule?.effect).toBe("deny")
    })
  })

  describe("Testing Agent", () => {
    it("has correct identity and prompt", () => {
      expect(OPENFORGE_AGENT_TESTING.id).toBe(Agent.ID.make("tester"))
      expect(OPENFORGE_AGENT_TESTING.name).toBe(Agent.Name.make("Testing"))
      expect(OPENFORGE_AGENT_TESTING.system).toContain("OpenForge Testing Agent")
    })

    it("has test creation and shell execution capability", () => {
      const perms = OPENFORGE_AGENT_TESTING.permissions
      const wildcardRule = perms.find((p) => p.action === "*" && p.resource === "*")
      expect(wildcardRule?.effect).toBe("allow")
    })
  })

  describe("OpenForge Intelligence Plugin", () => {
    it("has correct plugin ID and registers all 5 agents", async () => {
      expect(IntelligencePlugin.id).toBe("openforge.intelligence")

      const registered = new Map<string, any>()
      const mockEditor = {
        update: (id: string, fn: (item: any) => void) => {
          const item: any = { id, permissions: [] }
          fn(item)
          registered.set(id, item)
        },
      }

      const registeredCommands = new Map<string, any>()
      const mockCommandEditor = {
        add: (cmd: any) => {
          registeredCommands.set(cmd.name, cmd)
        },
      }

      const registeredTools = new Map<string, any>()
      const mockToolEditor = {
        add: (tool: any) => {
          registeredTools.set(tool.name, tool)
        },
      }

      const mockCtx: any = {
        agent: {
          transform: (fn: any) => {
            fn(mockEditor)
            return Effect.void
          },
        },
        command: {
          transform: (fn: any) => {
            fn(mockCommandEditor)
            return Effect.void
          },
        },
        tool: {
          transform: (fn: any) => {
            fn(mockToolEditor)
            return Effect.void
          },
        },
      }

      await Effect.runPromise(Effect.scoped(IntelligencePlugin.effect(mockCtx)))

      expect(registered.size).toBe(5)
      expect(registered.has("architect")).toBe(true)
      expect(registered.has("developer")).toBe(true)
      expect(registered.has("debugger")).toBe(true)
      expect(registered.has("reviewer")).toBe(true)
      expect(registered.has("tester")).toBe(true)

      const architect = registered.get("architect")
      expect(architect.mode).toBe("all")
      expect(architect.system).toContain("OpenForge Architect Agent")

      expect(registeredCommands.has("orchestrate")).toBe(true)
      expect(registeredCommands.get("orchestrate").description).toContain("/orchestrate")

      expect(registeredTools.has("orchestrate")).toBe(true)
      expect(registeredTools.get("orchestrate").description).toContain("OpenForge")
    })
  })
})
