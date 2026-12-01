import { describe, expect, test } from "bun:test"
import { ModelRoutingEngine } from "../../src/routing/routing-engine.js"
import { validateAgentCompatibility, getAgentRequirements } from "../../src/routing/agent-requirements.js"
import { normalizeModelCapabilities } from "../../src/routing/model-capabilities.js"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"

const makeCatalog = (): Model.Info[] => [
  {
    id: Model.ID.make("reasoning-coder"),
    modelID: Model.ID.make("reasoning-coder"),
    providerID: Provider.ID.make("custom"),
    name: "Reasoning Coder 32B",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 64_000, output: 8_192 },
    time: { released: 2025 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [{ id: Model.VariantID.make("high") }],
    compatibility: { reasoningField: "reasoning_content" },
  },
  {
    id: Model.ID.make("basic-coder"),
    modelID: Model.ID.make("basic-coder"),
    providerID: Provider.ID.make("custom"),
    name: "Basic Coder 7B",
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    limit: { context: 32_000, output: 4_096 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
  {
    id: Model.ID.make("no-tools-chat"),
    modelID: Model.ID.make("no-tools-chat"),
    providerID: Provider.ID.make("custom"),
    name: "No-Tools Chat 8B",
    capabilities: { tools: false, input: ["text"], output: ["text"] },
    limit: { context: 32_000, output: 4_096 },
    time: { released: 2024 },
    cost: [],
    status: "active",
    enabled: true,
    variants: [],
  },
]

describe("OpenForge Intelligent Model Routing — Agent-Aware Routing", () => {
  const catalog = makeCatalog()
  const engine = new ModelRoutingEngine({ mode: "smart" })

  test("Architect Agent: Requires reasoning capability and rejects models without reasoning", () => {
    const noToolsCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "no-tools-chat")!)
    const rsnCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "reasoning-coder")!)

    const invalid = validateAgentCompatibility(noToolsCaps, "architect" as any)
    const valid = validateAgentCompatibility(rsnCaps, "architect" as any)

    expect(invalid.valid).toBe(false)
    expect(invalid.reason).toContain("Architect agent requires reasoning")
    expect(valid.valid).toBe(true)

    const decision = engine.route(catalog, {
      agentId: "architect" as any,
      promptText: "Analyze system boundaries for billing subsystem",
    })
    expect(decision.selectedModel).toBe("reasoning-coder" as any)
  })

  test("Developer Agent: Requires tool calling and rejects no-tools models", () => {
    const noToolsCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "no-tools-chat")!)
    const coderCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "basic-coder")!)

    const invalid = validateAgentCompatibility(noToolsCaps, "developer" as any)
    const valid = validateAgentCompatibility(coderCaps, "developer" as any)

    expect(invalid.valid).toBe(false)
    expect(invalid.reason).toContain("Developer agent requires tool-calling")
    expect(valid.valid).toBe(true)

    const decision = engine.route(catalog, {
      agentId: "developer" as any,
      promptText: "Implement a binary search tree in TypeScript",
    })
    expect(decision.selectedModel).not.toBe("no-tools-chat" as any)
  })

  test("Debugger Agent: Requires BOTH tool calling and reasoning", () => {
    const basicCoderCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "basic-coder")!)
    const rsnCoderCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "reasoning-coder")!)

    const invalid = validateAgentCompatibility(basicCoderCaps, "debugger" as any)
    const valid = validateAgentCompatibility(rsnCoderCaps, "debugger" as any)

    expect(invalid.valid).toBe(false)
    expect(invalid.reason).toContain("Debugger agent requires reasoning")
    expect(valid.valid).toBe(true)

    const decision = engine.route(catalog, {
      agentId: "debugger" as any,
      promptText: "Investigate fatal error: deadlock detected in background worker",
    })
    expect(decision.selectedModel).toBe("reasoning-coder" as any)
  })

  test("Code Reviewer Agent: Requires context capacity and code comprehension", () => {
    const req = getAgentRequirements("reviewer" as any)
    expect(req).toBeDefined()
    expect(req?.mandatory.minContextWindow).toBeGreaterThanOrEqual(32_000)

    const decision = engine.route(catalog, {
      agentId: "reviewer" as any,
      promptText: "Audit security diff for potential SQL injection vulnerabilities",
    })
    expect(decision.selectedModel).toBe("reasoning-coder" as any)
  })

  test("Tester Agent: Requires tools for test authoring and execution", () => {
    const noToolsCaps = normalizeModelCapabilities(catalog.find((m) => m.id === "no-tools-chat")!)
    const invalid = validateAgentCompatibility(noToolsCaps, "tester" as any)
    expect(invalid.valid).toBe(false)
    expect(invalid.reason).toContain("Tester agent requires tool-calling")

    const decision = engine.route(catalog, {
      agentId: "tester" as any,
      promptText: "Generate integration tests for the authentication controller",
    })
    expect(decision.selectedModel).not.toBe("no-tools-chat" as any)
  })
})
