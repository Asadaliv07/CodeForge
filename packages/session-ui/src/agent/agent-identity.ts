/**
 * CodeForge Intelligence Subsystem
 * Specialized Agent Identities & Role Definitions
 * Aligned with packages/core/src/intelligence/agent-definitions.ts
 */

import type { IconName } from "@opencode/ui/icons/catalog"

export type SpecializedAgentRole = "architect" | "developer" | "debugger" | "reviewer" | "tester"

export interface AgentIdentity {
  readonly id: SpecializedAgentRole
  readonly name: string
  readonly roleTitle: string
  readonly shortDescription: string
  readonly fullDescription: string
  readonly icon: IconName
  readonly badgeVariant: "accent" | "neutral" | "subtle" | "danger"
  readonly accentClass: string
}

export const CODEFORGE_SPECIALIZED_AGENTS: Record<SpecializedAgentRole, AgentIdentity> = {
  architect: {
    id: "architect",
    name: "Architect",
    roleTitle: "Architecture & Planning",
    shortDescription: "System design, dependency analysis, and structured task planning",
    fullDescription:
      "CodeForge Architect agent. Specializes in system design, dependency analysis, module boundaries, architectural planning, and structured task breakdown. Operates read-only.",
    icon: "outline-brain",
    badgeVariant: "accent",
    accentClass: "text-v2-text-text-base",
  },
  developer: {
    id: "developer",
    name: "Developer",
    roleTitle: "Software Implementation",
    shortDescription: "Feature development, targeted code modification, and refactoring",
    fullDescription:
      "CodeForge Developer agent. Implements approved development tasks, specifications, and refactoring within existing architectural patterns and component boundaries.",
    icon: "code-slash",
    badgeVariant: "neutral",
    accentClass: "text-v2-text-text-base",
  },
  debugger: {
    id: "debugger",
    name: "Debugger",
    roleTitle: "Error Diagnostics & Fixes",
    shortDescription: "Runtime error diagnosis, stack trace analysis, and verified minimal fixes",
    fullDescription:
      "CodeForge Debugger agent. Methodically investigates runtime failures, error logs, and stack traces to isolate root causes and formulate minimal verified fixes.",
    icon: "circle-exclamation",
    badgeVariant: "danger",
    accentClass: "text-v2-state-fg-danger",
  },
  reviewer: {
    id: "reviewer",
    name: "Code Reviewer",
    roleTitle: "Quality & Security Audit",
    shortDescription: "Read-only audits of code diffs, detecting bugs, security risks, and regressions",
    fullDescription:
      "CodeForge Code Reviewer agent. Performs strict read-only audits of code diffs, identifying security vulnerabilities, edge-case regressions, and missing tests.",
    icon: "review",
    badgeVariant: "accent",
    accentClass: "text-v2-text-text-base",
  },
  tester: {
    id: "tester",
    name: "Testing",
    roleTitle: "Test Suite & Verification",
    shortDescription: "Test coverage analysis, test suite generation, and automated validation",
    fullDescription:
      "CodeForge Testing agent. Analyzes test coverage across modified modules, drafts new unit and integration test cases, executes test suites, and reports outcomes.",
    icon: "check",
    badgeVariant: "subtle",
    accentClass: "text-v2-text-text-base",
  },
}

export const OPENFORGE_SPECIALIZED_AGENTS = CODEFORGE_SPECIALIZED_AGENTS

/**
 * Returns true if the given identifier corresponds to a CodeForge specialized agent.
 */
export function isCodeForgeAgent(agent: string | undefined): boolean {
  if (!agent) return false
  const normalized = agent.toLowerCase().trim()
  return (
    normalized === "architect" ||
    normalized === "developer" ||
    normalized === "debugger" ||
    normalized === "reviewer" ||
    normalized === "code reviewer" ||
    normalized === "code-reviewer" ||
    normalized === "tester" ||
    normalized === "testing"
  )
}

export const isOpenForgeAgent = isCodeForgeAgent

/**
 * Resolves an agent name or role string to its canonical AgentIdentity.
 * Falls back gracefully to sensible defaults for standard or custom agents.
 */
export function getAgentIdentity(agent: string | undefined): AgentIdentity {
  const normalized = (agent ?? "").toLowerCase().trim()

  if (normalized === "architect") return CODEFORGE_SPECIALIZED_AGENTS.architect
  if (normalized === "developer") return CODEFORGE_SPECIALIZED_AGENTS.developer
  if (normalized === "debugger") return CODEFORGE_SPECIALIZED_AGENTS.debugger
  if (normalized === "reviewer" || normalized === "code reviewer" || normalized === "code-reviewer") {
    return CODEFORGE_SPECIALIZED_AGENTS.reviewer
  }
  if (normalized === "tester" || normalized === "testing") {
    return CODEFORGE_SPECIALIZED_AGENTS.tester
  }

  // Fallbacks for standard agents
  if (normalized === "build") {
    return {
      id: "developer",
      name: "Build",
      roleTitle: "General Development",
      shortDescription: "Build and implementation agent",
      fullDescription: "Standard development agent for building and editing code.",
      icon: "code-slash",
      badgeVariant: "neutral",
      accentClass: "text-v2-text-text-base",
    }
  }

  if (normalized === "plan") {
    return {
      id: "architect",
      name: "Plan",
      roleTitle: "Task Planning",
      shortDescription: "Structured task planning agent",
      fullDescription: "Standard planning agent for analyzing tasks before implementation.",
      icon: "outline-brain",
      badgeVariant: "accent",
      accentClass: "text-v2-text-text-base",
    }
  }

  const capitalized = agent ? agent[0]?.toUpperCase() + agent.slice(1) : "Agent"
  return {
    id: "developer",
    name: capitalized,
    roleTitle: "Assistant Agent",
    shortDescription: `${capitalized} agent persona`,
    fullDescription: `${capitalized} agent persona.`,
    icon: "code-slash",
    badgeVariant: "neutral",
    accentClass: "text-v2-text-text-base",
  }
}

/**
 * Returns the list of all 5 specialized agents in standard lifecycle order:
 * Architect -> Developer -> Debugger -> Reviewer -> Tester
 */
export function listSpecializedAgents(): readonly AgentIdentity[] {
  return [
    CODEFORGE_SPECIALIZED_AGENTS.architect,
    CODEFORGE_SPECIALIZED_AGENTS.developer,
    CODEFORGE_SPECIALIZED_AGENTS.debugger,
    CODEFORGE_SPECIALIZED_AGENTS.reviewer,
    CODEFORGE_SPECIALIZED_AGENTS.tester,
  ]
}
