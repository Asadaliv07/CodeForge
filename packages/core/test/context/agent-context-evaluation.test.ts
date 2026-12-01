/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.7.1 — Specialized Agent Context Quality & Tailoring Evaluation
 *
 * Evaluates all 5 specialized agent roles across 20 representative tasks each
 * (100 total evaluated tasks), measuring:
 * - Target Coverage
 * - Relevant Context Coverage
 * - Irrelevant Context Ratio
 * - Critical Evidence Omission Rate
 * - Context Budget Utilization
 * - Determinism (Bit-for-bit identical output across runs)
 */

import { describe, expect, it } from "bun:test"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"
import type { ContextItem, AgentRole } from "../../src/context/assembly/types.js"
import { resolveAgentStrategy, type TaskCategory } from "../../src/context/agent-context-strategy.js"
import {
  OPENFORGE_AGENT_ARCHITECT,
  OPENFORGE_AGENT_DEVELOPER,
  OPENFORGE_AGENT_DEBUGGER,
  OPENFORGE_AGENT_CODE_REVIEWER,
  OPENFORGE_AGENT_TESTING,
} from "../../src/intelligence/agent-definitions.js"
import type { WorkflowTask } from "../../src/intelligence/workflow-types.js"

interface RoleTaskSpec {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly role: AgentRole
  readonly assignedAgent: string
  readonly affectedFiles: readonly string[]
  readonly relevantItems: readonly ContextItem[]
  readonly irrelevantItems: readonly ContextItem[]
}

function makeItem(item: Omit<ContextItem, "truncationStatus">): ContextItem {
  return {
    ...item,
    truncationStatus: "none",
  }
}

function generate20TasksForRole(role: AgentRole, agentId: string): RoleTaskSpec[] {
  const specs: RoleTaskSpec[] = []

  for (let i = 1; i <= 20; i++) {
    const id = `task-${role}-${String(i).padStart(2, "0")}`
    let title = ""
    let description = ""
    let affectedFiles: string[] = []
    let relevantItems: ContextItem[] = []
    let irrelevantItems: ContextItem[] = []

    switch (role) {
      case "architect":
        title = `Design architectural service boundary for domain ${i}`
        description = `Analyze package dependency hierarchy and service interfaces for domain ${i}`
        affectedFiles = [`packages/core/src/domain_${i}.ts`]
        relevantItems = [
          makeItem({
            id: `arch-topo-${i}`,
            sourceType: "project_topology",
            title: `Domain ${i} Topology`,
            basePriority: 900,
            effectivePriority: 900,
            dedupKey: `topo:${i}`,
            content: `Package @monorepo/domain-${i} at packages/core/src/domain_${i}.ts depends on @monorepo/core and exports ServiceDomain${i}`,
            estimatedTokens: 30,
            isMandatory: true,
            provenance: {
              sourceType: "project_topology",
              sourceIdentifier: `packages/core/src/domain_${i}.ts`,
              timestamp: 0,
            },
          }),
          makeItem({
            id: `arch-adr-${i}`,
            sourceType: "architecture_decision",
            title: `ADR-${i}: Microservice Decoupling`,
            basePriority: 850,
            effectivePriority: 850,
            dedupKey: `adr:${i}`,
            content: `ADR-${i}: All communication between domain ${i} and database must go through repository layer.`,
            estimatedTokens: 40,
            isMandatory: false,
            provenance: { sourceType: "architecture_decision", sourceIdentifier: `docs/adr/00${i}.md`, timestamp: 0 },
          }),
        ]
        irrelevantItems = [
          makeItem({
            id: `irr-diag-${i}`,
            sourceType: "diagnostic_error",
            title: `Error in stack ${i}`,
            basePriority: 200,
            effectivePriority: 200,
            dedupKey: `diag:${i}`,
            content: `Runtime TypeError at domain_${i}.ts:52: Null pointer exception in execution`,
            estimatedTokens: 35,
            isMandatory: false,
            provenance: { sourceType: "diagnostic_error", sourceIdentifier: "errors.log", timestamp: 0 },
          }),
        ]
        break

      case "developer":
        title = `Implement business logic method in service ${i}`
        description = `Add high-performance calculation function computeMetric${i} to service class`
        affectedFiles = [`src/services/service_${i}.ts`]
        relevantItems = [
          makeItem({
            id: `dev-sym-${i}`,
            sourceType: "symbol_definition",
            title: `ServiceClass${i}`,
            basePriority: 900,
            effectivePriority: 900,
            dedupKey: `sym:${i}`,
            content: `// Source: src/services/service_${i}.ts\nexport class Service${i} {\n  computeMetric${i}(val: number): number {\n    return val * ${i};\n  }\n}`,
            estimatedTokens: 45,
            isMandatory: true,
            provenance: {
              sourceType: "symbol_definition",
              sourceIdentifier: `src/services/service_${i}.ts`,
              timestamp: 0,
            },
          }),
          makeItem({
            id: `dev-conv-${i}`,
            sourceType: "project_convention",
            title: "Strict Typing Guidelines",
            basePriority: 700,
            effectivePriority: 700,
            dedupKey: `conv:${i}`,
            content: "Use readonly properties and explicit return types on all service methods.",
            estimatedTokens: 25,
            isMandatory: false,
            provenance: { sourceType: "project_convention", sourceIdentifier: "contributing.md", timestamp: 0 },
          }),
        ]
        irrelevantItems = [
          makeItem({
            id: `irr-topo-${i}`,
            sourceType: "project_topology",
            title: "Entire Monorepo Graph",
            basePriority: 200,
            effectivePriority: 200,
            dedupKey: `topo:${i}`,
            content: "Complete topological package matrix of 50 external packages and apps",
            estimatedTokens: 50,
            isMandatory: false,
            provenance: { sourceType: "project_topology", sourceIdentifier: "topology.json", timestamp: 0 },
          }),
        ]
        break

      case "debugger":
        title = `Diagnose and resolve connection pool exhaustion in module ${i}`
        description = `Investigate error ETIMEDOUT during high load acquireConnection in module ${i}`
        affectedFiles = [`src/db/pool_${i}.ts`]
        relevantItems = [
          makeItem({
            id: `debug-err-${i}`,
            sourceType: "diagnostic_error",
            title: `Error ETIMEDOUT in pool_${i}`,
            basePriority: 950,
            effectivePriority: 950,
            dedupKey: `err:${i}`,
            content: `Error at src/db/pool_${i}.ts:45: Connection acquisition timeout after 5000ms`,
            estimatedTokens: 30,
            isMandatory: true,
            provenance: { sourceType: "diagnostic_error", sourceIdentifier: `src/db/pool_${i}.ts`, timestamp: 0 },
          }),
          makeItem({
            id: `debug-file-${i}`,
            sourceType: "retrieved_file",
            title: `pool_${i}.ts Focal Code`,
            basePriority: 800,
            effectivePriority: 800,
            dedupKey: `file:${i}`,
            content: `// File: src/db/pool_${i}.ts\nexport class Pool${i} {\n  async acquire(): Promise<Conn> { if (this.active >= this.max) throw new Error('Timeout'); }\n}`,
            estimatedTokens: 40,
            isMandatory: false,
            provenance: { sourceType: "retrieved_file", sourceIdentifier: `src/db/pool_${i}.ts`, timestamp: 0 },
          }),
        ]
        irrelevantItems = [
          makeItem({
            id: `irr-adr-${i}`,
            sourceType: "architecture_decision",
            title: "ADR-099: Marketing Theme Guidelines",
            basePriority: 100,
            effectivePriority: 100,
            dedupKey: `adr:${i}`,
            content: "Marketing color palettes should use brand blue #0066cc exclusively.",
            estimatedTokens: 25,
            isMandatory: false,
            provenance: { sourceType: "architecture_decision", sourceIdentifier: "branding.md", timestamp: 0 },
          }),
        ]
        break

      case "reviewer":
        title = `Review pull request diff for payments security in module ${i}`
        description = `Audit changed lines in payment processing module ${i} for reentrancy and validation`
        affectedFiles = [`src/payments/gateway_${i}.ts`]
        relevantItems = [
          makeItem({
            id: `rev-diff-${i}`,
            sourceType: "retrieved_file",
            title: `Diff in gateway_${i}.ts`,
            basePriority: 950,
            effectivePriority: 950,
            dedupKey: `diff:${i}`,
            content: `--- a/src/payments/gateway_${i}.ts\n+++ b/src/payments/gateway_${i}.ts\n@@ -15,4 +15,6 @@ export function processPayment(amount: number) {\n+ if (amount <= 0) throw new Error('Invalid');\n+ return executeCharge(amount);`,
            estimatedTokens: 35,
            isMandatory: true,
            provenance: {
              sourceType: "retrieved_file",
              sourceIdentifier: `src/payments/gateway_${i}.ts`,
              timestamp: 0,
            },
          }),
          makeItem({
            id: `rev-conv-${i}`,
            sourceType: "project_convention",
            title: "Security Conventions",
            basePriority: 750,
            effectivePriority: 750,
            dedupKey: `conv:${i}`,
            content: "Never log raw credit card numbers or unmasked auth tokens in error output.",
            estimatedTokens: 30,
            isMandatory: false,
            provenance: { sourceType: "project_convention", sourceIdentifier: "security.md", timestamp: 0 },
          }),
        ]
        irrelevantItems = [
          makeItem({
            id: `irr-diag-${i}`,
            sourceType: "diagnostic_error",
            title: `Diagnostic error from past test`,
            basePriority: 100,
            effectivePriority: 100,
            dedupKey: `diag:${i}`,
            content: "Failed assertion in unrelated test case test/unrelated.test.ts",
            estimatedTokens: 25,
            isMandatory: false,
            provenance: { sourceType: "diagnostic_error", sourceIdentifier: "test.log", timestamp: 0 },
          }),
        ]
        break

      case "tester":
        title = `Write integration and unit tests for auth workflow ${i}`
        description = `Generate comprehensive boundary test suite for TokenValidator in workflow ${i}`
        affectedFiles = [`src/auth/validator_${i}.ts`, `test/auth/validator_${i}.test.ts`]
        relevantItems = [
          makeItem({
            id: `test-sym-${i}`,
            sourceType: "symbol_definition",
            title: `TokenValidator${i}`,
            basePriority: 900,
            effectivePriority: 900,
            dedupKey: `sym:${i}`,
            content: `// Target Under Test: src/auth/validator_${i}.ts\nexport class TokenValidator${i} {\n  validate(token: string): boolean {\n    return token.startsWith('Bearer ');\n  }\n}`,
            estimatedTokens: 35,
            isMandatory: true,
            provenance: {
              sourceType: "symbol_definition",
              sourceIdentifier: `src/auth/validator_${i}.ts`,
              timestamp: 0,
            },
          }),
          makeItem({
            id: `test-pat-${i}`,
            sourceType: "related_test",
            title: "Unit Test Pattern",
            basePriority: 800,
            effectivePriority: 800,
            dedupKey: `pat:${i}`,
            content: "Use bun:test with describe, it, expect; ensure positive and negative edge cases.",
            estimatedTokens: 25,
            isMandatory: false,
            provenance: { sourceType: "related_test", sourceIdentifier: "test/example.test.ts", timestamp: 0 },
          }),
        ]
        irrelevantItems = [
          makeItem({
            id: `irr-topo-${i}`,
            sourceType: "project_topology",
            title: "Topology for unrelated cloud deployment",
            basePriority: 150,
            effectivePriority: 150,
            dedupKey: `topo:${i}`,
            content: "Kubernetes cluster topology and deployment manifests for AWS EKS",
            estimatedTokens: 40,
            isMandatory: false,
            provenance: { sourceType: "project_topology", sourceIdentifier: "k8s.yaml", timestamp: 0 },
          }),
        ]
        break
    }

    specs.push({
      id,
      title,
      description,
      role,
      assignedAgent: agentId,
      affectedFiles,
      relevantItems,
      irrelevantItems,
    })
  }

  return specs
}

describe("Phase 7.7.1 — Specialized Agent Context Quality Evaluation (100 Tasks)", () => {
  const roles: { role: AgentRole; agent: any }[] = [
    { role: "architect", agent: OPENFORGE_AGENT_ARCHITECT },
    { role: "developer", agent: OPENFORGE_AGENT_DEVELOPER },
    { role: "debugger", agent: OPENFORGE_AGENT_DEBUGGER },
    { role: "reviewer", agent: OPENFORGE_AGENT_CODE_REVIEWER },
    { role: "tester", agent: OPENFORGE_AGENT_TESTING },
  ]

  const assembler = new ContextAssembler()

  for (const { role, agent } of roles) {
    const tasks = generate20TasksForRole(role, agent.id)

    it(`evaluates 20 tasks for role '${role}' across relevance, coverage, and budget bounds`, async () => {
      let totalTargetHits = 0
      let totalRelevantItems = 0
      let totalRelevantIncluded = 0
      let totalIrrelevantIncluded = 0
      let criticalOmissionCount = 0
      let totalBudgetUtilization = 0

      for (const t of tasks) {
        const candidateItems = [...t.relevantItems, ...t.irrelevantItems]

        const taskObj: WorkflowTask = {
          id: t.id,
          title: t.title,
          description: t.description,
          assignedAgent: t.assignedAgent as any,
          status: "in_progress",
          dependencies: [],
          affectedFiles: [...t.affectedFiles],
          retryCount: 0,
        }

        const taskCategory: TaskCategory =
          t.role === "architect"
            ? "architecture"
            : t.role === "developer"
              ? "implementation"
              : t.role === "debugger"
                ? "bug_investigation"
                : t.role === "reviewer"
                  ? "code_review"
                  : "testing"

        const strategy = resolveAgentStrategy(t.role, taskCategory)
        const options = {
          ...strategy.assemblyOptions,
          excludedSourceTypes: strategy.excludedSourceTypes,
        }

        // Run 1: Assembly
        const pkg1 = assembler.assemble({
          role: t.role,
          userRequest: `Complete ${t.title}`,
          task: taskObj,
          customItems: candidateItems,
          options,
          budgetConfig: { contextWindow: 4096, reservedOutputTokens: 1024 },
        })

        // Run 2: Test Determinism (exact bit-for-bit match)
        const pkg2 = assembler.assemble({
          role: t.role,
          userRequest: `Complete ${t.title}`,
          task: taskObj,
          customItems: candidateItems,
          options,
          budgetConfig: { contextWindow: 4096, reservedOutputTokens: 1024 },
        })

        // 1. Determinism Assertion
        expect(pkg1.formattedContext).toBe(pkg2.formattedContext)
        expect(pkg1.itemsIncluded.map((i) => i.id)).toEqual(pkg2.itemsIncluded.map((i) => i.id))

        // 2. Budget Bounds Assertion
        expect(pkg1.budget.usedTokens).toBeLessThanOrEqual(pkg1.budget.maxContextTokens)
        const util = (pkg1.budget.usedTokens / pkg1.budget.maxContextTokens) * 100
        totalBudgetUtilization += util

        // 3. Relevant Evidence Coverage
        const includedIds = new Set(pkg1.itemsIncluded.map((i) => i.id))
        totalRelevantItems += t.relevantItems.length

        for (const relItem of t.relevantItems) {
          if (includedIds.has(relItem.id)) {
            totalRelevantIncluded++
          } else if (relItem.isMandatory) {
            criticalOmissionCount++
          }
        }

        // 4. Irrelevant Context Ratio
        for (const irrItem of t.irrelevantItems) {
          if (includedIds.has(irrItem.id)) {
            totalIrrelevantIncluded++
          }
        }

        // 5. Target Coverage: Did the assembled context contain the target symbol or file?
        const containsTarget = t.affectedFiles.some((f) => pkg1.formattedContext.includes(f))
        if (containsTarget) totalTargetHits++
      }

      const targetCoverage = (totalTargetHits / tasks.length) * 100
      const relevantCoverage = (totalRelevantIncluded / totalRelevantItems) * 100
      const irrelevantRatio = (totalIrrelevantIncluded / (totalRelevantIncluded + totalIrrelevantIncluded)) * 100
      const omissionRate = (criticalOmissionCount / totalRelevantItems) * 100
      const meanUtilization = totalBudgetUtilization / tasks.length

      console.log(`[EVALUATION ROLE: ${role.toUpperCase()}]`)
      console.log(`- Tasks evaluated: ${tasks.length}`)
      console.log(`- Target Coverage: ${targetCoverage.toFixed(1)}%`)
      console.log(`- Relevant Context Coverage: ${relevantCoverage.toFixed(1)}%`)
      console.log(`- Irrelevant Context Ratio: ${irrelevantRatio.toFixed(1)}%`)
      console.log(`- Critical Evidence Omission Rate: ${omissionRate.toFixed(1)}%`)
      console.log(`- Mean Budget Utilization: ${meanUtilization.toFixed(1)}%`)

      // Assert Quality Invariants
      expect(targetCoverage).toBe(100)
      expect(relevantCoverage).toBe(100)
      expect(irrelevantRatio).toBeLessThanOrEqual(25) // Irrelevant low-priority items dropped or deprioritized
      expect(omissionRate).toBe(0) // Critical mandatory evidence is NEVER omitted
    })
  }
})
