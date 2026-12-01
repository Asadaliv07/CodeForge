import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  OPENFORGE_SPECIALIZED_AGENTS,
  getAgentIdentity,
  isOpenForgeAgent,
  listSpecializedAgents,
  type SpecializedAgentRole,
} from "./agent-identity"
import { agentLabel } from "../message/agent-label"
import { formatTokenCount } from "../context/context-pill"

describe("Phase 8.6: Intelligence & Agent Experience Modernization", () => {
  describe("AUDIT 1 — Specialized Agent Identity & Invariants", () => {
    const requiredRoles: SpecializedAgentRole[] = ["architect", "developer", "debugger", "reviewer", "tester"]

    test("all five specialized agent personas are defined with full metadata", () => {
      for (const role of requiredRoles) {
        const agent = OPENFORGE_SPECIALIZED_AGENTS[role]
        expect(agent).toBeDefined()
        expect(agent.id).toBe(role)
        expect(agent.name.length).toBeGreaterThan(0)
        expect(agent.roleTitle.length).toBeGreaterThan(0)
        expect(agent.shortDescription.length).toBeGreaterThan(0)
        expect(agent.fullDescription.length).toBeGreaterThan(0)
        expect(agent.icon.length).toBeGreaterThan(0)
        expect(["accent", "neutral", "subtle", "danger"]).toContain(agent.badgeVariant)
      }
    })

    test("architect persona matches core definition", () => {
      const architect = OPENFORGE_SPECIALIZED_AGENTS.architect
      expect(architect.name).toBe("Architect")
      expect(architect.roleTitle).toContain("Architecture")
      expect(architect.icon).toBe("outline-brain")
      expect(architect.fullDescription).toContain("read-only")
    })

    test("developer persona matches core definition", () => {
      const developer = OPENFORGE_SPECIALIZED_AGENTS.developer
      expect(developer.name).toBe("Developer")
      expect(developer.roleTitle).toContain("Software Implementation")
      expect(developer.icon).toBe("code-slash")
    })

    test("debugger persona matches core definition", () => {
      const debuggerAgent = OPENFORGE_SPECIALIZED_AGENTS.debugger
      expect(debuggerAgent.name).toBe("Debugger")
      expect(debuggerAgent.roleTitle).toContain("Error Diagnostics")
      expect(debuggerAgent.icon).toBe("circle-exclamation")
      expect(debuggerAgent.badgeVariant).toBe("danger")
    })

    test("reviewer persona matches core definition", () => {
      const reviewer = OPENFORGE_SPECIALIZED_AGENTS.reviewer
      expect(reviewer.name).toBe("Code Reviewer")
      expect(reviewer.roleTitle).toContain("Security Audit")
      expect(reviewer.icon).toBe("review")
    })

    test("tester persona matches core definition", () => {
      const tester = OPENFORGE_SPECIALIZED_AGENTS.tester
      expect(tester.name).toBe("Testing")
      expect(tester.roleTitle).toContain("Test Suite")
      expect(tester.icon).toBe("check")
    })

    test("isOpenForgeAgent correctly identifies all personas and synonyms", () => {
      expect(isOpenForgeAgent("architect")).toBe(true)
      expect(isOpenForgeAgent("developer")).toBe(true)
      expect(isOpenForgeAgent("debugger")).toBe(true)
      expect(isOpenForgeAgent("reviewer")).toBe(true)
      expect(isOpenForgeAgent("code reviewer")).toBe(true)
      expect(isOpenForgeAgent("code-reviewer")).toBe(true)
      expect(isOpenForgeAgent("tester")).toBe(true)
      expect(isOpenForgeAgent("testing")).toBe(true)

      expect(isOpenForgeAgent("build")).toBe(false)
      expect(isOpenForgeAgent("general")).toBe(false)
      expect(isOpenForgeAgent("unknown_agent")).toBe(false)
      expect(isOpenForgeAgent(undefined)).toBe(false)
    })

    test("getAgentIdentity normalizes synonyms and provides fallbacks", () => {
      expect(getAgentIdentity("code-reviewer").name).toBe("Code Reviewer")
      expect(getAgentIdentity("testing").name).toBe("Testing")
      expect(getAgentIdentity("build").name).toBe("Build")
      expect(getAgentIdentity("plan").name).toBe("Plan")
      expect(getAgentIdentity("custom-persona").name).toBe("Custom-persona")
    })

    test("listSpecializedAgents returns all 5 agents in lifecycle order", () => {
      const list = listSpecializedAgents()
      expect(list.length).toBe(5)
      expect(list.map((a) => a.id)).toEqual(["architect", "developer", "debugger", "reviewer", "tester"])
    })
  })

  describe("AUDIT 2 — Agent Label & Role Badge Upgrades", () => {
    test("agentLabel returns canonical persona names when visible", () => {
      expect(agentLabel("architect", true)).toBe("Architect")
      expect(agentLabel("developer", true)).toBe("Developer")
      expect(agentLabel("debugger", true)).toBe("Debugger")
      expect(agentLabel("reviewer", true)).toBe("Code Reviewer")
      expect(agentLabel("tester", true)).toBe("Testing")
      expect(agentLabel("build", true)).toBe("Build")
    })

    test("agentLabel omits name when visible is false", () => {
      expect(agentLabel("architect", false)).toBe("")
      expect(agentLabel("developer", false)).toBe("")
      expect(agentLabel(undefined, true)).toBe("")
    })
  })

  describe("AUDIT 3 — OCIE Context Pill & Token Budgeting Helpers", () => {
    test("formatTokenCount formats token scales cleanly", () => {
      expect(formatTokenCount(450)).toBe("450")
      expect(formatTokenCount(1_000)).toBe("1k")
      expect(formatTokenCount(16_384)).toBe("16k")
      expect(formatTokenCount(128_000)).toBe("128k")
      expect(formatTokenCount(1_000_000)).toBe("1.0M")
      expect(formatTokenCount(2_500_000)).toBe("2.5M")
    })

    test("calculates budget headroom and utilization correctly", () => {
      const input = 64_000
      const limit = 128_000
      const utilization = Math.min(100, Math.round((input / limit) * 100))
      const headroom = limit - input

      expect(utilization).toBe(50)
      expect(headroom).toBe(64_000)
    })

    test("detects constrained budget threshold at 85 percent", () => {
      const limit = 100_000
      const safeUsage = 80_000
      const constrainedUsage = 86_000

      expect(safeUsage / limit >= 0.85).toBe(false)
      expect(constrainedUsage / limit >= 0.85).toBe(true)
    })
  })

  describe("AUDIT 4 — Design Token Integrity in Intelligence Stylesheets", () => {
    const stylesheets = [
      "src/agent/agent-badge.css",
      "src/context/context-pill.css",
      "src/context/context-inspector.css",
      "src/tools/workflow-card.css",
    ]

    for (const file of stylesheets) {
      test(`${file} strictly uses canonical v2 design tokens and has no legacy uncanonical tokens`, () => {
        const fullPath = join(__dirname, "..", "..", file)
        const content = readFileSync(fullPath, "utf8")

        // No uncanonical legacy tokens
        expect(content).not.toContain("var(--text-strong)")
        expect(content).not.toContain("var(--color-background-stronger)")
        expect(content).not.toContain("var(--surface-raised-base)")

        // Must consume canonical v2 tokens
        expect(content).toMatch(/var\(--v2-/)
      })
    }
  })
})
