/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Full Assembler Tests
 */

import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import {
  ContextAssembler,
  ContextAssemblerService,
  contextAssemblerLayer,
} from "../../src/context/assembly/context-assembler.js"
import type { AssemblyInput } from "../../src/context/assembly/types.js"
import type { NormalizedModelCapabilities } from "../../src/routing/types.js"

describe("Phase 7.5 — ContextAssembler Integration Tests", () => {
  const assembler = new ContextAssembler()

  const standardCaps: Partial<NormalizedModelCapabilities> = {
    providerID: "anthropic" as any,
    modelID: "claude-3-5-sonnet" as any,
    name: "Claude 3.5 Sonnet",
    contextWindow: 16_000,
    maxOutputTokens: 4_096,
  }

  it("Scenario 1: assembles a complete, structured context package from multiple sources", () => {
    const input: AssemblyInput = {
      role: "developer",
      userRequest: "Implement authentication service with token validation",
      systemInstructions: "You are OpenForge AI. Adhere to code patterns.",
      task: {
        id: "T-01",
        title: "Create AuthService",
        description: "Implement UserService and validate token claims.",
        assignedAgent: "developer",
        dependencies: ["T-00"],
      },
      projectMetadata: {
        name: "test-pkg",
        rootPath: "/workspace",
        languages: [{ name: "TypeScript", extension: ".ts", isPrimary: true }],
        frameworks: ["Node.js"],
        packageManagers: ["bun"],
        entryPoints: ["src/index.ts"],
      },
      projectKnowledge: {
        version: "1.0.0",
        projectName: "TestApp",
        decisions: [
          {
            id: "ADR-001",
            title: "Use JWT tokens for session auth",
            status: "accepted",
            context: "Need stateless authentication across services",
            decision: "Issue signed HS256 JWT tokens",
            consequences: "Fast verification; token revocation requires blacklist",
            date: "2026-11-20",
          },
        ],
        conventions: [
          {
            id: "C-001",
            category: "security",
            rule: "Validate token expiry before processing claims",
            description: "Tokens expired by more than 0ms must be rejected",
          },
        ],
        notes: [],
        updatedAt: Date.now(),
      },
      activeFile: {
        path: "src/auth/service.ts",
        content: "export class UserService {\n  // Implementation\n}",
      },
      modelCapabilities: standardCaps,
    }

    const pkg = assembler.assemble(input)

    expect(pkg.role).toBe("developer")
    expect(pkg.totalEstimatedTokens).toBeGreaterThan(100)
    expect(pkg.totalEstimatedTokens).toBeLessThan(pkg.budget.maxContextTokens)
    expect(pkg.itemsIncluded.length).toBeGreaterThan(3)
    expect(pkg.formattedContext).toContain("# OpenForge Context Package — [Role: DEVELOPER]")
    expect(pkg.formattedContext).toContain("Implement authentication service with token validation")
    expect(pkg.formattedContext).toContain("src/auth/service.ts")
    expect(pkg.formattedContext).toContain("ADR-001")
    expect(pkg.formattedContext).toContain("Validate token expiry")
    expect(pkg.diagnostics.durationMs).toBeGreaterThan(0)
    expect(pkg.diagnostics.warnings.length).toBe(0)
  })

  it("Scenario 2: strictly enforces token budget limits and prioritizes mandatory items", () => {
    // Highly constrained budget: 3,000 window, reserved 1,024 -> ~1,500 net context
    const input: AssemblyInput = {
      role: "developer",
      userRequest: "Implement feature",
      modelCapabilities: {
        ...standardCaps,
        contextWindow: 3_000,
        maxOutputTokens: 1_024,
      },
      customItems: [
        {
          id: "huge-optional-1",
          sourceType: "retrieved_file",
          sourcePath: "src/huge1.ts",
          title: "Huge File 1",
          content: "const a = 1;\n".repeat(600), // ~1,200 tokens
          basePriority: 500,
          effectivePriority: 500,
          estimatedTokens: 1200,
          isMandatory: false,
          provenance: { sourceType: "retrieved_file", sourceIdentifier: "src/huge1.ts", timestamp: Date.now() },
          dedupKey: "file:huge1",
          truncationStatus: "none",
        },
        {
          id: "huge-optional-2",
          sourceType: "retrieved_file",
          sourcePath: "src/huge2.ts",
          title: "Huge File 2",
          content: "const b = 2;\n".repeat(600), // ~1,200 tokens
          basePriority: 400,
          effectivePriority: 400,
          estimatedTokens: 1200,
          isMandatory: false,
          provenance: { sourceType: "retrieved_file", sourceIdentifier: "src/huge2.ts", timestamp: Date.now() },
          dedupKey: "file:huge2",
          truncationStatus: "none",
        },
      ],
      options: { allowTruncation: false }, // Force exclusion
    }

    const pkg = assembler.assemble(input)

    expect(pkg.totalEstimatedTokens).toBeLessThanOrEqual(pkg.budget.maxContextTokens)
    // Mandatory user request must be included
    expect(pkg.itemsIncluded.some((it) => it.isMandatory)).toBe(true)
    // At least one huge item should be excluded due to budget exhaustion
    expect(pkg.itemsExcluded.some((ex) => ex.reason === "budget_exhausted")).toBe(true)
  })

  it("Scenario 3: adapts context prioritization based on OpenForge agent roles", () => {
    const commonInput: Omit<AssemblyInput, "role"> = {
      userRequest: "Investigate database connection timeout",
      projectMetadata: {
        name: "test-pkg",
        rootPath: "/workspace",
        languages: [{ name: "TypeScript", extension: ".ts", isPrimary: true }],
        frameworks: ["Postgres"],
        packageManagers: ["bun"],
        entryPoints: ["src/index.ts"],
      },
      projectKnowledge: {
        version: "1.0.0",
        projectName: "TestApp",
        decisions: [
          {
            id: "ADR-POOL",
            title: "Database Connection Pooling Architecture",
            status: "accepted",
            context: "High concurrency",
            decision: "Set pool max to 20",
            consequences: "Prevents socket exhaustion",
            date: "2026-11-20",
          },
        ],
        conventions: [],
        notes: [],
        updatedAt: Date.now(),
      },
      diagnosticErrors: [
        {
          code: "ERR_DB_TIMEOUT",
          message: "Connection pool timeout after 5000ms",
          file: "src/db/pool.ts",
          line: 42,
        },
      ],
    }

    // 1. Debugger Role: Diagnostic error should have highest non-mandatory priority
    const debuggerPkg = assembler.assemble({ ...commonInput, role: "debugger" })
    const debugErr = debuggerPkg.itemsIncluded.find((it) => it.sourceType === "diagnostic_error")
    expect(debugErr).toBeDefined()
    expect(debugErr?.effectivePriority).toBeGreaterThanOrEqual(899)

    // 2. Architect Role: Architecture decisions and topology should have high priority
    const architectPkg = assembler.assemble({ ...commonInput, role: "architect" })
    const archDecision = architectPkg.itemsIncluded.find((it) => it.sourceType === "architecture_decision")
    expect(archDecision).toBeDefined()
    expect(archDecision?.effectivePriority).toBe(700) // 550 base + 150 architect boost
  })

  it("Scenario 4: automatically redacts secrets and excludes sensitive files", () => {
    const input: AssemblyInput = {
      role: "developer",
      userRequest: "Connect with api key sk-1234567890abcdef1234567890 and token Bearer mysecrettoken123",
      customItems: [
        {
          id: "env-file",
          sourceType: "retrieved_file",
          sourcePath: ".env.production",
          title: "Production Environment",
          content: "DATABASE_URL=postgres://user:pass@host/db",
          basePriority: 500,
          effectivePriority: 500,
          estimatedTokens: 20,
          isMandatory: false,
          provenance: { sourceType: "retrieved_file", sourceIdentifier: ".env.production", timestamp: Date.now() },
          dedupKey: "file:.env.production",
          truncationStatus: "none",
        },
      ],
    }

    const pkg = assembler.assemble(input)

    // Sensitive file (.env.production) must be completely dropped
    expect(pkg.itemsIncluded.some((it) => it.sourcePath === ".env.production")).toBe(false)
    // Redaction must strip credentials from prompt text
    expect(pkg.formattedContext).not.toContain("sk-1234567890abcdef1234567890")
    expect(pkg.formattedContext).not.toContain("Bearer mysecrettoken123")
  })

  it("Scenario 5: executes cleanly via Effect-TS service Layer", async () => {
    const program = Effect.gen(function* () {
      const service = yield* ContextAssemblerService
      return service.assemble({
        role: "tester",
        userRequest: "Generate unit tests for auth module",
      })
    }).pipe(Effect.provide(contextAssemblerLayer))

    const result = await Effect.runPromise(program)
    expect(result.role).toBe("tester")
    expect(result.itemsIncluded.length).toBeGreaterThan(0)
  })
})
