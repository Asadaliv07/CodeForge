/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.6.1 — Specialized Agent Context Integrity Audit Test Suite
 *
 * Verifies role-specific retrieval differences, hard source exclusions,
 * task classification edge cases (negation, identifiers, role affinity),
 * token budget constraints, mandatory overflow, debugger evidence integrity,
 * prompt de-duplication, and security boundaries.
 */

import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { classifyTaskIntent } from "../../src/context/agent-context-strategy.js"
import { prepareAgentContext } from "../../src/intelligence/context-manager.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import type { WorkflowRecord, WorkflowTask } from "../../src/intelligence/workflow-types.js"
import { SessionAgentExecutor } from "../../src/intelligence/session-executor.js"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"

describe("Phase 7.6.1 — Specialized Agent Context Integrity Audit", () => {
  const baseRecord: WorkflowRecord = {
    id: "wf_audit_761",
    userRequest: "Implement payment processing with Stripe and handle error webhooks",
    rootPath: "/workspace/openforge",
    status: "in_progress",
    tasks: [],
    testResults: [],
    reviews: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }

  // ==========================================================================
  // 1. HARD SOURCE EXCLUSION INTEGRITY (Step 3)
  // ==========================================================================

  describe("Hard Source Exclusion Integrity (Step 3)", () => {
    it("strictly excludes diagnostic_error from Architect context even if errors are supplied", async () => {
      const task: WorkflowTask = {
        id: "arch_task_1",
        title: "Architectural specification for payment package",
        description: "Define boundaries and package interfaces",
        assignedAgent: "architect" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/index.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        diagnosticErrors: [
          {
            code: "ERR_UNWANTED",
            message: "This compiler error should be excluded from architect context",
            file: "packages/core/src/payment/index.ts",
          },
        ],
      })

      const itemsIncluded = payload.assembledPackage?.itemsIncluded ?? []
      const diagIncluded = itemsIncluded.filter((i) => i.sourceType === "diagnostic_error")
      expect(diagIncluded).toHaveLength(0)

      // Verified excluded in diagnostics
      expect(payload.strategyDiagnostics?.excludedSources).toContain("diagnostic_error")
    })

    it("strictly excludes project_topology from Developer context even if metadata is present", async () => {
      const task: WorkflowTask = {
        id: "dev_task_1",
        title: "Implement payment charge processor",
        description: "Add processCharge function in charge.ts",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/charge.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        taskCategory: "implementation",
      })

      const itemsIncluded = payload.assembledPackage?.itemsIncluded ?? []
      const topoIncluded = itemsIncluded.filter((i) => i.sourceType === "project_topology")
      expect(topoIncluded).toHaveLength(0)
      expect(payload.strategyDiagnostics?.excludedSources).toContain("project_topology")
    })

    it("strictly excludes architecture_decision and project_topology from Debugger context", async () => {
      const task: WorkflowTask = {
        id: "debug_task_1",
        title: "Fix Stripe signature mismatch crash",
        description: "Investigate TypeError in webhook signature parser",
        assignedAgent: "debugger" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
        error: "TypeError: Cannot read properties of undefined (reading 'signature')",
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        taskCategory: "bug_investigation",
      })

      const itemsIncluded = payload.assembledPackage?.itemsIncluded ?? []
      const topoItems = itemsIncluded.filter((i) => i.sourceType === "project_topology")
      const adrItems = itemsIncluded.filter((i) => i.sourceType === "architecture_decision")

      expect(topoItems).toHaveLength(0)
      expect(adrItems).toHaveLength(0)
      expect(payload.strategyDiagnostics?.excludedSources).toContain("project_topology")
      expect(payload.strategyDiagnostics?.excludedSources).toContain("architecture_decision")
    })

    it("strictly excludes diagnostic_error from Reviewer context", async () => {
      const task: WorkflowTask = {
        id: "rev_task_1",
        title: "Review PR #99 payment changes",
        description: "Audit security boundaries in webhook.ts",
        assignedAgent: "reviewer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        diagnosticErrors: [{ message: "Stale compiler error from prior run", file: "webhook.ts" }],
      })

      const itemsIncluded = payload.assembledPackage?.itemsIncluded ?? []
      const diagIncluded = itemsIncluded.filter((i) => i.sourceType === "diagnostic_error")
      expect(diagIncluded).toHaveLength(0)
      expect(payload.strategyDiagnostics?.excludedSources).toContain("diagnostic_error")
    })

    it("strictly excludes architecture_decision and project_topology from Tester context", async () => {
      const task: WorkflowTask = {
        id: "test_task_1",
        title: "Add unit tests for charge calculator",
        description: "Verify discount and tax calculations",
        assignedAgent: "tester" as any,
        dependencies: [],
        affectedFiles: ["packages/core/test/calculator.test.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        taskCategory: "testing",
      })

      const itemsIncluded = payload.assembledPackage?.itemsIncluded ?? []
      const adrItems = itemsIncluded.filter((i) => i.sourceType === "architecture_decision")
      const topoItems = itemsIncluded.filter((i) => i.sourceType === "project_topology")
      expect(adrItems).toHaveLength(0)
      expect(topoItems).toHaveLength(0)
    })
  })

  // ==========================================================================
  // 2. TASK INTENT CLASSIFICATION AUDIT (Step 4)
  // ==========================================================================

  describe("Task Intent Classification Edge Cases (Step 4)", () => {
    it("handles negated testing instructions ('Do not write tests')", () => {
      expect(
        classifyTaskIntent({
          title: "Implement checkout endpoint",
          description: "Do not write tests. Implement the payment gateway directly in controller.",
        }),
      ).toBe("implementation")

      expect(
        classifyTaskIntent({
          title: "Build refund service",
          description: "Don't add tests, only implement the core logic",
        }),
      ).toBe("implementation")

      expect(
        classifyTaskIntent({
          title: "Create webhook listener",
          description: "Skip tests for now. Focus on implementation.",
        }),
      ).toBe("implementation")
    })

    it("handles negated refactoring instructions ('Do not refactor')", () => {
      expect(
        classifyTaskIntent({
          title: "Fix null check in handler",
          description: "Do not refactor. Only fix the crash on undefined body.",
        }),
      ).toBe("bug_investigation")
    })

    it("does not falsely classify words containing substrings of keywords", () => {
      // 'latest' contains 'test'
      expect(
        classifyTaskIntent({
          title: "Fetch latest version configuration",
          description: "Retrieve latest release metadata from server",
        }),
      ).toBe("general")

      // 'attest' or 'contest' contains 'test'
      expect(
        classifyTaskIntent({
          title: "Attest payload validity",
          description: "Validate digital signature on message",
        }),
      ).toBe("general")
    })

    it("respects role affinity when keyword conflicts exist", () => {
      // Reviewer assigned task that mentions 'error' or 'crash' in description
      expect(
        classifyTaskIntent(
          {
            title: "Review PR fix for crash in webhook",
            description: "Audit security and code quality for the bugfix",
            assignedAgent: "reviewer",
          },
          undefined,
          "reviewer",
        ),
      ).toBe("code_review")

      // Tester assigned task that mentions 'crash' or 'error handling'
      expect(
        classifyTaskIntent(
          {
            title: "Test error handling in payment checkout",
            description: "Verify that invalid tokens throw proper exceptions",
            assignedAgent: "tester",
          },
          undefined,
          "tester",
        ),
      ).toBe("testing")

      // Architect assigned task that mentions 'buggy legacy architecture'
      expect(
        classifyTaskIntent(
          {
            title: "Architectural plan for decoupled services",
            description: "Design modular boundary replacing legacy architecture",
            assignedAgent: "architect",
          },
          undefined,
          "architect",
        ),
      ).toBe("architecture")
    })

    it("safely handles empty and whitespace-only inputs", () => {
      expect(
        classifyTaskIntent({
          title: "",
          description: "",
        }),
      ).toBe("general")

      expect(
        classifyTaskIntent({
          title: "   ",
          description: "   \n\t  ",
        }),
      ).toBe("general")
    })

    it("safely handles very long task descriptions without throwing", () => {
      const longText = "word ".repeat(5000) + "implement feature"
      expect(
        classifyTaskIntent({
          title: "Long task",
          description: longText,
        }),
      ).toBe("implementation")
    })
  })

  // ==========================================================================
  // 3. CONTEXT BUDGET & MANDATORY OVERFLOW AUDIT (Step 5)
  // ==========================================================================

  describe("Context Budget & Priority Integrity (Step 5)", () => {
    it("respects extremely constrained model context windows without crashing", async () => {
      const task: WorkflowTask = {
        id: "task_tiny",
        title: "Tiny window test",
        description: "Execute under 512 token context ceiling",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/tiny.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        budgetConfig: { contextWindow: 512, reservedOutputTokens: 256 },
      })

      expect(payload.strategyDiagnostics).toBeDefined()
      expect(payload.strategyDiagnostics?.budgetCap).toBeLessThanOrEqual(512)
      expect(payload.assembledPackage?.budget.isConstrained).toBe(true)
    })

    it("reports mandatory overflow when mandatory content exceeds budget ceiling", () => {
      const assembler = new ContextAssembler()
      const longSystemPrompt = "System instructions ".repeat(300) // ~1,200 tokens

      const outcome = assembler.assemble({
        role: "developer",
        userRequest: "Perform simple task",
        systemInstructions: longSystemPrompt,
        budgetConfig: { contextWindow: 512, reservedOutputTokens: 256 },
      })

      // Mandatory instructions must be preserved
      expect(outcome.formattedContext).toContain("System instructions")
      expect(outcome.budget.isMandatoryOverflow).toBe(true)
      expect(outcome.diagnostics.warnings.length).toBeGreaterThan(0)
    })

    it("preserves symbol signatures under severe budget pressure", async () => {
      const task: WorkflowTask = {
        id: "task_symbols",
        title: "Implement processPayment",
        description: "Process credit card charges",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/processor.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        budgetConfig: { contextWindow: 1024, reservedOutputTokens: 512 },
        symbolSignatures: [
          {
            name: "processPayment",
            signature: "export async function processPayment(amount: number): Promise<PaymentResult>",
            filePath: "packages/core/src/payment/processor.ts",
          },
        ],
      })

      const included = payload.assembledPackage?.itemsIncluded ?? []
      const hasSymbol = included.some((i) => i.id === "developer-target-symbols" || i.sourceType === "exact_symbol")
      expect(hasSymbol).toBe(true)
    })
  })

  // ==========================================================================
  // 4. DEBUGGER EVIDENCE INTEGRITY (Step 6)
  // ==========================================================================

  describe("Debugger Evidence Integrity (Step 6)", () => {
    it("preserves multiple and contradictory diagnostic errors", async () => {
      const task: WorkflowTask = {
        id: "task_multi_err",
        title: "Diagnose contradictory compiler errors",
        description: "Investigate conflicting type errors in payment gateway",
        assignedAgent: "debugger" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/gateway.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        diagnosticErrors: [
          {
            code: "TS2322",
            message: "Type 'string' is not assignable to type 'number'",
            file: "packages/core/src/payment/gateway.ts",
            line: 45,
          },
          {
            code: "TS2345",
            message: "Argument of type 'number' is not assignable to parameter of type 'string'",
            file: "packages/core/src/payment/adapter.ts",
            line: 88,
          },
        ],
      })

      const items = payload.assembledPackage?.itemsIncluded ?? []
      const reportedErrors = items.filter(
        (i) => i.sourceType === "diagnostic_error" && i.metadata?.diagnosticCategory === "reported_error",
      )
      expect(reportedErrors.length).toBe(2)

      expect(reportedErrors[0].content).toContain("TS2322")
      expect(reportedErrors[1].content).toContain("TS2345")

      // Verify hypotheses item notes multiple errors
      const hypothesis = items.find((i) => i.id === "debugger-potential-cause")
      expect(hypothesis?.content).toContain("Multi-Error Advisory")
    })

    it("does NOT fabricate a verified source location if file is not specified", async () => {
      const task: WorkflowTask = {
        id: "task_no_file_err",
        title: "Diagnose unlocated runtime error",
        description: "Unknown source location failure",
        assignedAgent: "debugger" as any,
        dependencies: [],
        affectedFiles: [],
        status: "in_progress",
        retryCount: 0,
        error: "FatalError: Network connection reset by peer",
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        diagnosticErrors: [
          {
            message: "FatalError: Network connection reset by peer",
            // No file provided!
          },
        ],
      })

      const items = payload.assembledPackage?.itemsIncluded ?? []
      const verifiedLocations = items.filter((i) => i.metadata?.diagnosticCategory === "verified_source_location")
      expect(verifiedLocations).toHaveLength(0) // Must NOT fabricate verified source location!
    })

    it("redacts sensitive API keys and passwords from error messages and stack traces", async () => {
      const task: WorkflowTask = {
        id: "task_err_secret",
        title: "Diagnose auth failure",
        description: "Investigate crash",
        assignedAgent: "debugger" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/auth.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        diagnosticErrors: [
          {
            code: "AUTH_ERR",
            message: "Failed connecting with token sk-ant-api03-abcdefghijklmn1234567890",
            stackTrace: "at connect (auth.ts:12)\n  using key AKIAIOSFODNN7EXAMPLE",
            file: "packages/core/src/auth.ts",
            line: 12,
          },
        ],
      })

      expect(payload.formattedContext).not.toContain("sk-ant-api03-abcdefghijklmn1234567890")
      expect(payload.formattedContext).not.toContain("AKIAIOSFODNN7EXAMPLE")
      expect(payload.formattedContext).toContain("[REDACTED_SECRET]")
    })
  })

  // ==========================================================================
  // 5. PROMPT INJECTION & DE-DUPLICATION AUDIT (Step 8)
  // ==========================================================================

  describe("Real Execution Wiring & De-duplication (Step 8)", () => {
    it("ensures task instructions are NOT duplicated in the execution prompt", async () => {
      const task: WorkflowTask = {
        id: "task_dedup_prompt",
        title: "Implement secure webhook listener",
        description: "UniqueTaskInstructionString_98765",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const contextPayload = await prepareAgentContext("/workspace/openforge", baseRecord, task)

      let capturedPromptText = ""
      const mockSessionsService = {
        create: () => Effect.sync(() => ({ id: "child_session_audit" })),
        prompt: (params: any) =>
          Effect.sync(() => {
            capturedPromptText = params.text
            return { success: true }
          }),
        messages: () => Effect.sync(() => []),
        diff: () => Effect.sync(() => []),
      }

      const executor = new SessionAgentExecutor({
        sessions: mockSessionsService,
        parentSessionID: "parent_session_audit" as any,
      })

      await executor.execute({
        workflowId: baseRecord.id,
        taskId: task.id,
        assignedAgent: task.assignedAgent,
        title: task.title,
        description: task.description,
        context: contextPayload.formattedContext,
        dependencies: [],
        expectedOutput: "Done",
      })

      // Count occurrences of unique task instruction string in the prompt
      const matches = capturedPromptText.split("UniqueTaskInstructionString_98765").length - 1
      expect(matches).toBe(1) // EXACTLY ONCE! No duplicate instructions!
    })

    it("safely falls back to base workflow context when assembler throws an exception", async () => {
      const task: WorkflowTask = {
        id: "task_fallback",
        title: "Fallback test task",
        description: "Test fallback resilience",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/fallback.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      // Pass an exploding custom item to simulate unexpected assembler failure
      const payload = await prepareAgentContext("/workspace/openforge", baseRecord, task, {
        options: {
          get allowTruncation(): boolean {
            throw new Error("Simulated unexpected assembly crash")
          },
        } as any,
      })

      expect(payload.formattedContext).toBeDefined()
      expect(payload.formattedContext).toContain("### Workflow Context")
      expect(payload.strategyDiagnostics?.fallbackApplied).toBe(true)
    })
  })

  // ==========================================================================
  // 6. AGENT PERMISSIONS VERIFICATION (Step 7)
  // ==========================================================================

  describe("Agent Permission Boundaries Verification (Step 7)", () => {
    it("Architect Agent has strict read-only permissions and cannot edit or write files", () => {
      const perms = OPENFORGE_AGENT_ARCHITECT.permissions
      expect(perms.find((p) => p.action === "edit")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "write")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "patch")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "read")?.effect).toBe("allow")
    })

    it("Code Reviewer Agent is strictly read-only and denies edit, write, shell, and subagents", () => {
      const perms = OPENFORGE_AGENT_CODE_REVIEWER.permissions
      expect(perms.find((p) => p.action === "edit")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "write")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "patch")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "shell")?.effect).toBe("deny")
      expect(perms.find((p) => p.action === "subagent")?.effect).toBe("deny")
    })

    it("Developer, Debugger, and Tester protect sensitive .env files with ask prompt", () => {
      for (const agent of [OPENFORGE_AGENT_DEVELOPER, OPENFORGE_AGENT_DEBUGGER, OPENFORGE_AGENT_TESTING]) {
        const envRule = agent.permissions.find((p) => p.resource === "*.env")
        expect(envRule?.effect).toBe("ask")
      }
    })
  })
})
