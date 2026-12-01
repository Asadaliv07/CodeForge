/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.6 — Specialized Agent Context Integration Test Suite
 *
 * Verifies role-aware, task-aware context selection, retrieval strategies,
 * multi-channel channel weights, evidence classification, cross-agent divergence,
 * security boundaries, and end-to-end execution flow.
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

describe("Phase 7.6 — Specialized Agent Context Integration", () => {
  const mockRecord: WorkflowRecord = {
    id: "wf_test_76",
    userRequest: "Implement payment checkout gateway integration with Stripe API",
    rootPath: "/workspace/openforge",
    status: "in_progress",
    tasks: [],
    testResults: [],
    reviews: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }

  // ==========================================================================
  // 1. TASK INTENT CLASSIFICATION TESTS
  // ==========================================================================

  describe("Task Intent Classification (classifyTaskIntent)", () => {
    it("classifies error tasks and diagnostic keywords as bug_investigation", () => {
      expect(
        classifyTaskIntent({
          title: "Fix crash on invalid payload",
          description: "Runtime TypeError thrown in checkout controller",
          error: "TypeError: Cannot read property 'id' of undefined",
        }),
      ).toBe("bug_investigation")

      expect(
        classifyTaskIntent({
          title: "Diagnose failing connection pool",
          description: "Database connection timeout under load",
        }),
      ).toBe("bug_investigation")
    })

    it("classifies review and audit tasks as code_review", () => {
      expect(
        classifyTaskIntent({
          title: "Review PR #42",
          description: "Audit security boundaries and diff in payment adapter",
        }),
      ).toBe("code_review")
    })

    it("classifies test tasks and test files as testing", () => {
      expect(
        classifyTaskIntent({
          title: "Add unit tests for payment calculator",
          description: "Increase test coverage for discount calculation",
          affectedFiles: ["packages/core/test/payment.test.ts"],
        }),
      ).toBe("testing")
    })

    it("classifies architecture and design tasks as architecture", () => {
      expect(
        classifyTaskIntent({
          title: "Architectural specification for multi-tenant auth",
          description: "Design modular boundary and package topology",
        }),
      ).toBe("architecture")
    })

    it("classifies feature development as implementation", () => {
      expect(
        classifyTaskIntent({
          title: "Implement checkout endpoint",
          description: "Add POST /api/checkout route and controller",
        }),
      ).toBe("implementation")
    })

    it("falls back to general when intent is ambiguous", () => {
      expect(
        classifyTaskIntent({
          title: "Quick note",
          description: "Check status",
        }),
      ).toBe("general")
    })
  })

  // ==========================================================================
  // 2. ARCHITECT AGENT CONTEXT STRATEGY TESTS
  // ==========================================================================

  describe("Architect Agent Strategy", () => {
    it("prioritizes topology, ADRs, dependencies and excludes low-level diagnostics", async () => {
      const task: WorkflowTask = {
        id: "task_arch",
        title: "Design payment architecture and module boundaries",
        description: "Specify dependencies and package boundaries for Stripe integration",
        assignedAgent: "architect" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/index.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        taskCategory: "architecture",
        inferredArchitecturalNotes: ["Payment adapter should live in packages/core/payment"],
        verifiedTopologyNotes: ["Core package is isolated from UI"],
      })

      expect(payload.strategyDiagnostics?.role).toBe("architect")
      expect(payload.strategyDiagnostics?.strategyName).toBe("OpenForgeArchitectContextStrategy")
      expect(payload.strategyDiagnostics?.primarySources).toContain("project_topology")
      expect(payload.strategyDiagnostics?.primarySources).toContain("architecture_decision")
      expect(payload.strategyDiagnostics?.excludedSources).toContain("diagnostic_error")

      // Check structural channel emphasis
      expect(payload.strategyDiagnostics?.channelWeights.structural).toBe(0.4)

      // Verify separation of Verified Topology vs Inferred Architectural Notes
      const items = payload.assembledPackage?.itemsIncluded ?? []
      const verifiedItem = items.find((i) => i.id === "verified-project-topology")
      const inferredItem = items.find((i) => i.id === "inferred-architectural-scope")

      expect(verifiedItem).toBeDefined()
      expect(verifiedItem?.metadata?.isVerifiedTopology).toBe(true)
      expect(verifiedItem?.content).toContain("Verified Repository Topology")

      expect(inferredItem).toBeDefined()
      expect(inferredItem?.metadata?.isInferredArchitecture).toBe(true)
      expect(inferredItem?.content).toContain("Inferred Architectural Scope")

      // Verify formatted markdown output contains architecture sections
      expect(payload.formattedContext).toContain("Verified Repository Topology")
      expect(payload.formattedContext).toContain("Inferred Architectural Scope")
    })
  })

  // ==========================================================================
  // 3. DEVELOPER AGENT CONTEXT STRATEGY TESTS
  // ==========================================================================

  describe("Developer Agent Strategy", () => {
    it("prioritizes exact symbols, active file, and preserves symbols under budget pressure", async () => {
      const task: WorkflowTask = {
        id: "task_dev",
        title: "Implement StripeWebhookHandler",
        description: "Process charge.succeeded and update subscription status",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        taskCategory: "implementation",
        symbolSignatures: [
          {
            name: "handleWebhookEvent",
            signature: "export async function handleWebhookEvent(event: StripeEvent): Promise<Result>",
            filePath: "packages/core/src/payment/webhook.ts",
          },
        ],
        activeFile: {
          path: "packages/core/src/payment/webhook.ts",
          content: "export async function handleWebhookEvent(event: StripeEvent) {\n  return { success: true }\n}",
        },
      })

      expect(payload.strategyDiagnostics?.role).toBe("developer")
      expect(payload.strategyDiagnostics?.channelWeights.symbol).toBe(0.5) // Strong symbol weight
      expect(payload.strategyDiagnostics?.primarySources).toContain("exact_symbol")
      expect(payload.strategyDiagnostics?.primarySources).toContain("active_file")

      const items = payload.assembledPackage?.itemsIncluded ?? []
      const symbolItem = items.find((i) => i.id === "developer-target-symbols")
      expect(symbolItem).toBeDefined()
      expect(symbolItem?.content).toContain("export async function handleWebhookEvent")
      expect(symbolItem?.metadata?.isExactMatch).toBe(true)

      // Test budget pressure: under small budget, symbols and active files are preserved
      const constrainedPayload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        budgetConfig: { contextWindow: 2048, reservedOutputTokens: 1024 },
        symbolSignatures: [
          {
            name: "handleWebhookEvent",
            signature: "export async function handleWebhookEvent(event: StripeEvent): Promise<Result>",
            filePath: "packages/core/src/payment/webhook.ts",
          },
        ],
      })

      const includedConstrained = constrainedPayload.assembledPackage?.itemsIncluded ?? []
      const preservedSymbol = includedConstrained.find(
        (i) => i.sourceType === "exact_symbol" || i.id === "developer-target-symbols",
      )
      expect(preservedSymbol).toBeDefined()
    })
  })

  // ==========================================================================
  // 4. DEBUGGER AGENT CONTEXT STRATEGY TESTS
  // ==========================================================================

  describe("Debugger Agent Strategy", () => {
    it("prioritizes diagnostics and partitions into Reported Error, Verified Location, and Potential Cause", async () => {
      const task: WorkflowTask = {
        id: "task_debug",
        title: "Fix Stripe signature verification failure",
        description: "Webhook secret verification fails with 'Invalid signature' in webhook.ts",
        assignedAgent: "debugger" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
        error: "SignatureVerificationError: No signatures found matching the expected signature for payload",
      }

      const payload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        diagnosticErrors: [
          {
            code: "ERR_SIG_VERIFY",
            message: "SignatureVerificationError: No signatures found matching the expected signature",
            file: "packages/core/src/payment/webhook.ts",
            line: 42,
            stackTrace:
              "at verifySignature (packages/core/src/payment/webhook.ts:42:15)\nat async handleWebhook (packages/core/src/payment/webhook.ts:88:5)",
          },
        ],
      })

      expect(payload.strategyDiagnostics?.role).toBe("debugger")
      expect(payload.strategyDiagnostics?.channelWeights.lexical).toBe(0.45) // High lexical for error matching
      expect(payload.strategyDiagnostics?.primarySources).toContain("diagnostic_error")

      const items = payload.assembledPackage?.itemsIncluded ?? []

      // 1. Reported Error
      const reportedItem = items.find((i) => i.id === "debugger-reported-error")
      expect(reportedItem).toBeDefined()
      expect(reportedItem?.metadata?.diagnosticCategory).toBe("reported_error")
      expect(reportedItem?.isMandatory).toBe(true) // Mandatory for debugger
      expect(reportedItem?.content).toContain("SignatureVerificationError")

      // 2. Verified Source Location
      const verifiedLocItem = items.find((i) => i.id.startsWith("debugger-verified-location"))
      expect(verifiedLocItem).toBeDefined()
      expect(verifiedLocItem?.metadata?.diagnosticCategory).toBe("verified_source_location")
      expect(verifiedLocItem?.content).toContain("Line 42")

      // 3. Potential Cause
      const causeItem = items.find((i) => i.id === "debugger-potential-cause")
      expect(causeItem).toBeDefined()
      expect(causeItem?.metadata?.diagnosticCategory).toBe("potential_cause")
      expect(causeItem?.content).toContain("Potential Cause Analysis")
      expect(causeItem?.content).toContain("unverified diagnostic hypotheses")
    })
  })

  // ==========================================================================
  // 5. REVIEWER AGENT CONTEXT STRATEGY TESTS
  // ==========================================================================

  describe("Reviewer Agent Strategy", () => {
    it("prioritizes modified scope, surrounding context, conventions and excludes unrelated files", async () => {
      const task: WorkflowTask = {
        id: "task_rev",
        title: "Review Stripe webhook verification security",
        description: "Verify constant-time comparison and error logging compliance",
        assignedAgent: "reviewer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/webhook.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        modifiedFiles: ["packages/core/src/payment/webhook.ts"],
        gitDiff:
          "@@ -40,4 +40,6 @@\n- return sig === expectedSig\n+ return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))",
      })

      expect(payload.strategyDiagnostics?.role).toBe("reviewer")
      expect(payload.strategyDiagnostics?.primarySources).toContain("active_file")
      expect(payload.strategyDiagnostics?.primarySources).toContain("project_convention")
      expect(payload.strategyDiagnostics?.excludedSources).toContain("diagnostic_error")

      const items = payload.assembledPackage?.itemsIncluded ?? []
      const scopeItem = items.find((i) => i.id === "reviewer-modified-scope")
      expect(scopeItem).toBeDefined()
      expect(scopeItem?.content).toContain("Review Target: Modified Scope")
      expect(scopeItem?.content).toContain("crypto.timingSafeEqual")
    })
  })

  // ==========================================================================
  // 6. TESTER AGENT CONTEXT STRATEGY TESTS
  // ==========================================================================

  describe("Tester Agent Strategy", () => {
    it("partitions testing into Tested Features and Target Features Needing Tests", async () => {
      const task: WorkflowTask = {
        id: "task_test",
        title: "Test Stripe webhook handler edge cases",
        description: "Test expired timestamp, missing header, and invalid payload",
        assignedAgent: "tester" as any,
        dependencies: [],
        affectedFiles: ["packages/core/test/webhook.test.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext("/workspace/openforge", mockRecord, task, {
        testedFeatures: ["Signature validation with valid secret", "Standard payload parsing"],
        untestedFeatures: ["Timestamp replay attack protection", "Empty raw body rejection"],
      })

      expect(payload.strategyDiagnostics?.role).toBe("tester")
      expect(payload.strategyDiagnostics?.channelWeights.symbol).toBe(0.45)
      expect(payload.strategyDiagnostics?.primarySources).toContain("related_test")

      const items = payload.assembledPackage?.itemsIncluded ?? []

      // 1. Tested Features
      const testedItem = items.find((i) => i.id === "tester-tested-features")
      expect(testedItem).toBeDefined()
      expect(testedItem?.metadata?.testingScope).toBe("tested_features")
      expect(testedItem?.content).toContain("Signature validation with valid secret")

      // 2. Target Features Needing Tests
      const targetItem = items.find((i) => i.id === "tester-target-features")
      expect(targetItem).toBeDefined()
      expect(targetItem?.metadata?.testingScope).toBe("target_features_needing_tests")
      expect(targetItem?.content).toContain("Timestamp replay attack protection")
    })
  })

  // ==========================================================================
  // 7. CROSS-AGENT DIVERGENCE TESTS
  // ==========================================================================

  describe("Cross-Agent Divergence on Same Repository & Task Input", () => {
    it("generates distinct, specialized context packages across all 5 agents", async () => {
      const sharedTask: WorkflowTask = {
        id: "shared_task",
        title: "Payment gateway integration and error verification",
        description: "Implement, test, review and debug payment gateway",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/gateway.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      // 1. Architect
      const archPayload = await prepareAgentContext("/workspace/openforge", mockRecord, {
        ...sharedTask,
        assignedAgent: "architect" as any,
      })

      // 2. Developer
      const devPayload = await prepareAgentContext("/workspace/openforge", mockRecord, {
        ...sharedTask,
        assignedAgent: "developer" as any,
      })

      // 3. Debugger
      const debugPayload = await prepareAgentContext("/workspace/openforge", mockRecord, {
        ...sharedTask,
        assignedAgent: "debugger" as any,
        error: "Error: Connection refused",
      })

      // 4. Reviewer
      const revPayload = await prepareAgentContext("/workspace/openforge", mockRecord, {
        ...sharedTask,
        assignedAgent: "reviewer" as any,
      })

      // 5. Tester
      const testPayload = await prepareAgentContext("/workspace/openforge", mockRecord, {
        ...sharedTask,
        assignedAgent: "tester" as any,
      })

      // Verify every agent has a unique strategy name
      const strategies = [
        archPayload.strategyDiagnostics?.strategyName,
        devPayload.strategyDiagnostics?.strategyName,
        debugPayload.strategyDiagnostics?.strategyName,
        revPayload.strategyDiagnostics?.strategyName,
        testPayload.strategyDiagnostics?.strategyName,
      ]
      const uniqueStrategies = new Set(strategies)
      expect(uniqueStrategies.size).toBe(5)

      // Verify channel weights diverge according to role requirements
      expect(archPayload.strategyDiagnostics?.channelWeights.structural).toBeGreaterThan(
        devPayload.strategyDiagnostics?.channelWeights.structural!,
      )
      expect(devPayload.strategyDiagnostics?.channelWeights.symbol).toBeGreaterThan(
        archPayload.strategyDiagnostics?.channelWeights.symbol!,
      )
      expect(debugPayload.strategyDiagnostics?.channelWeights.lexical).toBeGreaterThan(
        devPayload.strategyDiagnostics?.channelWeights.lexical!,
      )

      // Verify context content divergence
      expect(archPayload.formattedContext).toContain("Verified Repository Topology")
      expect(debugPayload.formattedContext).toContain("Reported Error")
      expect(testPayload.formattedContext).toContain("Existing Tested Features")
    })
  })

  // ==========================================================================
  // 8. SECURITY & PERMISSIONS INVARIANTS
  // ==========================================================================

  describe("Security & Permission Invariants", () => {
    it("enforces strict read-only permissions for Architect and Reviewer", () => {
      const archPerms = OPENFORGE_AGENT_ARCHITECT.permissions
      expect(archPerms.find((p) => p.action === "edit")?.effect).toBe("deny")
      expect(archPerms.find((p) => p.action === "write")?.effect).toBe("deny")
      expect(archPerms.find((p) => p.action === "patch")?.effect).toBe("deny")

      const revPerms = OPENFORGE_AGENT_CODE_REVIEWER.permissions
      expect(revPerms.find((p) => p.action === "edit")?.effect).toBe("deny")
      expect(revPerms.find((p) => p.action === "write")?.effect).toBe("deny")
      expect(revPerms.find((p) => p.action === "shell")?.effect).toBe("deny")
      expect(revPerms.find((p) => p.action === "subagent")?.effect).toBe("deny")
    })

    it("protects .env files for Developer, Debugger, and Tester", () => {
      for (const agent of [OPENFORGE_AGENT_DEVELOPER, OPENFORGE_AGENT_DEBUGGER, OPENFORGE_AGENT_TESTING]) {
        const envPerm = agent.permissions.find((p) => p.resource === "*.env")
        expect(envPerm?.effect).toBe("ask")
      }
    })

    it("redacts sensitive secrets in formatted context and specialized items", async () => {
      const task: WorkflowTask = {
        id: "task_secret",
        title: "Secret handling test",
        description: "Process request with key: sk-ant-api03-abcdefghijklmn1234567890",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/auth.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      const payload = await prepareAgentContext(
        "/workspace/openforge",
        {
          ...mockRecord,
          userRequest: "Test request with AWS AKIAIOSFODNN7EXAMPLE key",
        },
        task,
      )

      expect(payload.formattedContext).not.toContain("sk-ant-api03-abcdefghijklmn1234567890")
      expect(payload.formattedContext).not.toContain("AKIAIOSFODNN7EXAMPLE")
      expect(payload.formattedContext).toContain("[REDACTED_SECRET]")
    })
  })

  // ==========================================================================
  // 9. END-TO-END VALIDATION WITH MOCKED SESSION EXECUTOR (Step 13)
  // ==========================================================================

  describe("End-to-End Task Lifecycle Execution", () => {
    it("completes full flow: task -> classification -> strategy -> assembly -> prompt -> session execution", async () => {
      const task: WorkflowTask = {
        id: "e2e_task_1",
        title: "Implement payment refund processor",
        description: "Add refund endpoint handling partial and full refunds",
        assignedAgent: "developer" as any,
        dependencies: [],
        affectedFiles: ["packages/core/src/payment/refund.ts"],
        status: "in_progress",
        retryCount: 0,
      }

      // Step A: Prepare specialized context
      const contextPayload = await prepareAgentContext("/workspace/openforge", mockRecord, task)
      expect(contextPayload.strategyDiagnostics?.role).toBe("developer")
      expect(contextPayload.formattedContext.length).toBeGreaterThan(100)

      // Step B: Mock Session Execution Service
      let capturedSessionParams: any = null
      let capturedPromptParams: any = null

      const mockSessionsService = {
        create: (params: any) =>
          Effect.sync(() => {
            capturedSessionParams = params
            return { id: "session_child_123" }
          }),
        prompt: (params: any) =>
          Effect.sync(() => {
            capturedPromptParams = params
            return { success: true }
          }),
        messages: () =>
          Effect.sync(() => [
            {
              type: "assistant",
              content: [{ type: "text", text: "Successfully implemented refund processor with unit tests." }],
            },
          ]),
        diff: () => Effect.sync(() => [{ file: "packages/core/src/payment/refund.ts" }]),
      }

      const executor = new SessionAgentExecutor({
        sessions: mockSessionsService,
        parentSessionID: "session_parent_001" as any,
      })

      // Step C: Execute delegated task
      const result = await executor.execute({
        workflowId: mockRecord.id,
        taskId: task.id,
        assignedAgent: task.assignedAgent,
        title: task.title,
        description: task.description,
        context: contextPayload.formattedContext,
        dependencies: [],
        expectedOutput: "Refund processor implementation",
      })

      // Verify execution outcome
      expect(result.status).toBe("completed")
      expect(result.output).toContain("Successfully implemented refund processor")
      expect(result.modifiedFiles).toContain("packages/core/src/payment/refund.ts")

      // Verify that specialized context was injected directly into prompt
      expect(capturedSessionParams?.agent).toBe(task.assignedAgent)
      expect(capturedPromptParams?.text).toContain(contextPayload.formattedContext)
      expect(capturedPromptParams?.text).toContain("**Instructions:** " + task.description)
    })
  })
})
