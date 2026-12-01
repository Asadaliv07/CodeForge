import { describe, expect, it } from "bun:test"
import {
  ARCHITECT_PROMPT,
  DEVELOPER_PROMPT,
  DEBUGGER_PROMPT,
  CODE_REVIEWER_PROMPT,
  TESTING_PROMPT,
  CODEFORGE_AGENTS,
} from "../../src/intelligence/agent-definitions"

describe("CodeForge Agent Prompts & Identities", () => {
  it("brands all agent system prompts as CodeForge", () => {
    expect(ARCHITECT_PROMPT).toContain("You are the CodeForge Architect Agent.")
    expect(DEVELOPER_PROMPT).toContain("You are the CodeForge Developer Agent.")
    expect(DEBUGGER_PROMPT).toContain("You are the CodeForge Debugger Agent.")
    expect(CODE_REVIEWER_PROMPT).toContain("You are the CodeForge Code Reviewer Agent.")
    expect(TESTING_PROMPT).toContain("You are the CodeForge Testing Agent.")

    expect(ARCHITECT_PROMPT).not.toContain("OpenForge")
    expect(DEVELOPER_PROMPT).not.toContain("OpenForge")
  })

  it("exports CODEFORGE_AGENTS array with CodeForge descriptions", () => {
    expect(CODEFORGE_AGENTS.length).toBe(5)
    for (const agent of CODEFORGE_AGENTS) {
      expect(agent.description).toContain("CodeForge")
      expect(agent.description).not.toContain("OpenForge")
    }
  })
})
