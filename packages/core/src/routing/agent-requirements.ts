export * as AgentRequirements from "./agent-requirements.js"

import type { Agent } from "@opencode/schema/agent"
import type { NormalizedModelCapabilities } from "./types.js"

export interface AgentCapabilityRequirements {
  readonly agentId: Agent.ID
  readonly agentName: string
  readonly mandatory: {
    readonly requiresTools: boolean
    readonly requiresReasoning: boolean
    readonly minContextWindow: number
  }
  readonly preferred: {
    readonly preferredFamilies?: readonly string[]
    readonly minOutputTokens?: number
    readonly highReasoningDepth?: boolean
  }
  readonly description: string
}

const AGENT_REQUIREMENTS: ReadonlyMap<string, AgentCapabilityRequirements> = new Map([
  [
    "architect",
    {
      agentId: "architect" as Agent.ID,
      agentName: "Architect",
      mandatory: {
        requiresTools: false, // Read-only agent by design
        requiresReasoning: true,
        minContextWindow: 32_000,
      },
      preferred: {
        minOutputTokens: 8_000,
        highReasoningDepth: true,
      },
      description:
        "Requires deep strategic planning, system design, and large context capacity for repository mapping.",
    },
  ],
  [
    "developer",
    {
      agentId: "developer" as Agent.ID,
      agentName: "Developer",
      mandatory: {
        requiresTools: true, // Needs edit, write, patch
        requiresReasoning: false,
        minContextWindow: 16_000,
      },
      preferred: {
        minOutputTokens: 8_000,
      },
      description: "Requires full tool-calling capabilities to execute disciplined code edits and file creation.",
    },
  ],
  [
    "debugger",
    {
      agentId: "debugger" as Agent.ID,
      agentName: "Debugger",
      mandatory: {
        requiresTools: true, // Needs test and execution tools
        requiresReasoning: true, // Needs diagnostic reasoning
        minContextWindow: 32_000,
      },
      preferred: {
        highReasoningDepth: true,
      },
      description:
        "Requires root-cause reasoning and tool execution to systematically investigate and reproduce defects.",
    },
  ],
  [
    "reviewer",
    {
      agentId: "reviewer" as Agent.ID,
      agentName: "Code Reviewer",
      mandatory: {
        requiresTools: false, // Strictly read-only
        requiresReasoning: true,
        minContextWindow: 32_000,
      },
      preferred: {
        minOutputTokens: 4_096,
      },
      description:
        "Requires thorough code comprehension to audit diffs and detect regressions without file modification.",
    },
  ],
  [
    "tester",
    {
      agentId: "tester" as Agent.ID,
      agentName: "Tester",
      mandatory: {
        requiresTools: true, // Needs shell and file tools for test suite authoring and execution
        requiresReasoning: false,
        minContextWindow: 16_000,
      },
      preferred: {
        minOutputTokens: 4_096,
      },
      description: "Requires code generation and command tool execution to write tests and verify passing suites.",
    },
  ],
])

/**
 * Returns the capability requirements for a given agent ID.
 */
export function getAgentRequirements(agentId?: Agent.ID): AgentCapabilityRequirements | undefined {
  if (!agentId) return undefined
  return AGENT_REQUIREMENTS.get(String(agentId).toLowerCase())
}

/**
 * Validates whether a model satisfies an agent's non-negotiable requirements.
 * Returns { valid: true } or { valid: false, reason: string }.
 */
export function validateAgentCompatibility(
  capabilities: NormalizedModelCapabilities,
  agentId?: Agent.ID,
): { readonly valid: boolean; readonly reason?: string } {
  if (!agentId) return { valid: true }
  const req = getAgentRequirements(agentId)
  if (!req) return { valid: true }

  if (req.mandatory.requiresTools && !capabilities.supportsTools) {
    return {
      valid: false,
      reason: `${req.agentName} agent requires tool-calling support, but ${capabilities.name} does not support tools.`,
    }
  }

  if (req.mandatory.requiresReasoning && !capabilities.supportsReasoning) {
    return {
      valid: false,
      reason: `${req.agentName} agent requires reasoning capabilities, but ${capabilities.name} lacks reasoning support.`,
    }
  }

  if (capabilities.contextWindow < req.mandatory.minContextWindow) {
    return {
      valid: false,
      reason: `${req.agentName} agent requires at least ${req.mandatory.minContextWindow.toLocaleString()} context tokens, but ${capabilities.name} only provides ${capabilities.contextWindow.toLocaleString()}.`,
    }
  }

  return { valid: true }
}
