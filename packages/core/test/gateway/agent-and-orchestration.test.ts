import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import fs from "fs"
import os from "os"
import path from "path"
import { LLMGateway } from "../../src/gateway/index.js"
import { testEffect } from "../lib/effect.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_DEVELOPER,
} from "../../src/intelligence/agent-definitions.js"
import { OpenForgeOrchestrator } from "../../src/intelligence/orchestrator.js"
import { createPlan } from "../../src/intelligence/planning.js"
import type { CustomProviderConfig } from "../../src/gateway/types.js"

const it = testEffect(LLMGateway.layer.pipe(Layer.provideMerge(PluginTestLayer)))

describe("OpenForge LLM Gateway - Agent & Orchestration Compatibility", () => {
  it.effect("validates operational requirements for all five OpenForge agents", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service

      // 1. Register two custom models: one with full tool support, one without tools
      const config: CustomProviderConfig = {
        id: "agent-test-gateway",
        name: "Agent Test Gateway",
        baseURL: "http://127.0.0.1:8000/v1",
        models: [
          {
            id: "full-agent-model",
            name: "Full Agent Model",
            capabilities: { tools: true, vision: true },
            contextLength: 64000,
          },
          {
            id: "text-only-model",
            name: "Text Only Model",
            capabilities: { tools: false, vision: false },
            contextLength: 4096,
          },
        ],
      }

      yield* gateway.registerCustomProvider(config)

      // 2. Validate Developer, Debugger, and Tester with full-agent-model
      for (const role of ["developer", "debugger", "tester"] as const) {
        const check = yield* gateway.validateAgentCompatibility(role, "agent-test-gateway", "full-agent-model")
        expect(check.compatible).toBe(true)
        expect(check.missingCapabilities.length).toBe(0)
      }

      // 3. Validate Developer, Debugger, and Tester with text-only-model (must fail compatibility due to missing tools)
      for (const role of ["developer", "debugger", "tester"] as const) {
        const check = yield* gateway.validateAgentCompatibility(role, "agent-test-gateway", "text-only-model")
        expect(check.compatible).toBe(false)
        expect(check.missingCapabilities).toContain("tools")
        expect(check.warnings.some((w) => w.includes("requires function/tool calling"))).toBe(true)
      }

      // 4. Validate Architect and Reviewer (text analysis & code review) with text-only-model
      const architectCheck = yield* gateway.validateAgentCompatibility(
        "architect",
        "agent-test-gateway",
        "text-only-model",
      )
      expect(architectCheck.compatible).toBe(true)
      // Small context window produces a warning
      expect(architectCheck.warnings.some((w) => w.includes("context limit is small"))).toBe(true)

      const reviewerCheck = yield* gateway.validateAgentCompatibility(
        "reviewer",
        "agent-test-gateway",
        "text-only-model",
      )
      expect(reviewerCheck.compatible).toBe(true)
    }),
  )

  test("preserves strict agent permission rulesets regardless of provider", () => {
    // Verify Architect ruleset: strictly read-only (no edit, no write, no patch)
    const architect = OPENFORGE_AGENT_ARCHITECT
    expect(architect.permissions).toBeDefined()
    expect(architect.permissions.some((r) => r.action === "edit" && r.effect === "deny")).toBe(true)
    expect(architect.permissions.some((r) => r.action === "write" && r.effect === "deny")).toBe(true)
    expect(architect.permissions.some((r) => r.action === "patch" && r.effect === "deny")).toBe(true)

    // Verify Reviewer ruleset: strictly read-only (no file modifications, no shell execution)
    const reviewer = OPENFORGE_AGENT_CODE_REVIEWER
    expect(reviewer.permissions).toBeDefined()
    expect(reviewer.permissions.some((r) => r.action === "edit" && r.effect === "deny")).toBe(true)
    expect(reviewer.permissions.some((r) => r.action === "write" && r.effect === "deny")).toBe(true)
    expect(reviewer.permissions.some((r) => r.action === "shell" && r.effect === "deny")).toBe(true)

    // Verify Developer has standard permissions
    const developer = OPENFORGE_AGENT_DEVELOPER
    expect(developer.permissions).toBeDefined()
    expect(developer.permissions.some((r) => r.action === "*" && r.effect === "allow")).toBe(true)
  })

  test("executes end-to-end orchestration workflow lifecycle with custom provider model target", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge_gateway_orch_"))
    try {
      const orchestrator = new OpenForgeOrchestrator({ rootPath: tmpDir })

      // Stage 1: User Request
      const wf = await orchestrator.createWorkflow("Connect enterprise OpenAI-compatible gateway")
      expect(wf.status).toBe("pending")

      // Stage 2: Architect Analysis with custom provider model plan
      const plan = createPlan({
        title: "Enterprise Custom Gateway Architecture",
        objective: "Integrate custom provider",
        architectureOverview: "Use OpenForge LLM Gateway with OpenAI-compatible adapter",
        tasks: [
          {
            id: "t1",
            title: "Configure Custom Provider",
            description: "Register custom provider baseURL and credentials",
            assignedAgent: OPENFORGE_AGENT_DEVELOPER.id,
            dependencies: [],
            affectedFiles: ["src/config.ts"],
          },
        ],
      })

      const analyzed = await orchestrator.startArchitectAnalysis(wf.id, plan)
      expect(analyzed.status).toBe("awaiting_approval")
      expect(analyzed.tasks).toHaveLength(1)

      // Stage 3: Approval Gate - advances workflow through Developer tasks, Testing, Review, and Final Report
      const completed = await orchestrator.approvePlan(wf.id)
      expect(completed.status).toBe("completed")
      expect(completed.tasks[0]?.status).toBe("completed")
      expect(completed.testResults.length).toBeGreaterThan(0)
      expect(completed.reviews.length).toBeGreaterThan(0)
      expect(completed.finalReport).toBeDefined()
      expect(completed.finalReport?.status).toBe("completed")
      expect(completed.finalReport?.markdownSummary).toContain("Connect enterprise OpenAI-compatible gateway")
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  test("workflow cancellation cleanly interrupts execution and marks status cancelled", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge_gateway_cancel_"))
    try {
      const orchestrator = new OpenForgeOrchestrator({ rootPath: tmpDir })

      const wf = await orchestrator.createWorkflow("Task to cancel")
      expect(wf.status).toBe("pending")

      const plan = createPlan({
        title: "Plan to cancel",
        objective: "Cancel before execution",
        architectureOverview: "Overview",
        tasks: [
          {
            id: "t1",
            title: "Task 1",
            description: "Desc",
            assignedAgent: OPENFORGE_AGENT_DEVELOPER.id,
            dependencies: [],
            affectedFiles: [],
          },
        ],
      })

      const analyzed = await orchestrator.startArchitectAnalysis(wf.id, plan)
      expect(analyzed.status).toBe("awaiting_approval")

      // Cancel workflow before approval
      const cancelled = await orchestrator.cancelWorkflow(wf.id, "User requested cancellation")
      expect(cancelled.status).toBe("cancelled")
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
