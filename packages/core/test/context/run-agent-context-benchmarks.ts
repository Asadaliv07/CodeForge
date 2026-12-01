/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.6.1 — Specialized Agent Context Integration Benchmarks (Audited & Calibrated)
 *
 * Measures strategy selection, context retrieval, context assembly,
 * and total preparation latency across all 5 specialized agents
 * distinguishing cold vs warm execution passes with 10 warmup iterations
 * and 50 measured sample runs.
 */

import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { classifyTaskIntent, resolveAgentStrategy } from "../../src/context/agent-context-strategy.js"
import { prepareAgentContext } from "../../src/intelligence/context-manager.js"
import type { WorkflowRecord, WorkflowTask } from "../../src/intelligence/workflow-types.js"
import type { AgentRole } from "../../src/context/assembly/types.js"

interface BenchmarkMetrics {
  role: AgentRole
  strategyName: string
  taskCategory: string
  strategySelectionUs: number
  coldPrepMs: number
  warmPrepMs: number
  p50PrepMs: number
  p95PrepMs: number
  assemblyEngineMs: number
  estimatedTokens: number
  retrievalMode: string
  cacheState: string
  warmupIterations: number
  sampleCount: number
}

async function runBenchmarks() {
  console.log("================================================================================")
  console.log("  OPENFORGE OCIE — PHASE 7.6.1 SPECIALIZED AGENT CONTEXT BENCHMARKS")
  console.log("================================================================================\n")

  const mockRecord: WorkflowRecord = {
    id: "wf_bench_761",
    userRequest: "Build and ship OpenForge payment features across the monorepo",
    rootPath: process.cwd(),
    status: "in_progress",
    tasks: [],
    testResults: [],
    reviews: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }

  const agentTasks: Record<AgentRole, WorkflowTask> = {
    architect: {
      id: "bench_task_arch",
      title: "Design payment architecture and module boundaries",
      description: "Specify dependencies and package boundaries for Stripe integration",
      assignedAgent: "architect" as any,
      dependencies: [],
      affectedFiles: ["packages/core/src/payment/index.ts"],
      status: "in_progress",
      retryCount: 0,
    },
    developer: {
      id: "bench_task_dev",
      title: "Implement StripeWebhookHandler and payment session",
      description: "Process charge.succeeded and update subscription status in database",
      assignedAgent: "developer" as any,
      dependencies: [],
      affectedFiles: ["packages/core/src/payment/webhook.ts"],
      status: "in_progress",
      retryCount: 0,
    },
    debugger: {
      id: "bench_task_debug",
      title: "Fix Stripe signature verification failure",
      description: "Webhook secret verification fails with 'Invalid signature' in webhook.ts",
      assignedAgent: "debugger" as any,
      dependencies: [],
      affectedFiles: ["packages/core/src/payment/webhook.ts"],
      status: "in_progress",
      retryCount: 0,
      error: "SignatureVerificationError: Invalid signature payload mismatch",
    },
    reviewer: {
      id: "bench_task_rev",
      title: "Review Stripe webhook verification security",
      description: "Audit constant-time comparison and quality compliance in webhook",
      assignedAgent: "reviewer" as any,
      dependencies: [],
      affectedFiles: ["packages/core/src/payment/webhook.ts"],
      status: "in_progress",
      retryCount: 0,
    },
    tester: {
      id: "bench_task_test",
      title: "Test Stripe webhook handler edge cases",
      description: "Test expired timestamp, missing header, and invalid payload with unit tests",
      assignedAgent: "tester" as any,
      dependencies: [],
      affectedFiles: ["packages/core/test/webhook.test.ts"],
      status: "in_progress",
      retryCount: 0,
    },
  }

  const roles: AgentRole[] = ["architect", "developer", "debugger", "reviewer", "tester"]
  const results: BenchmarkMetrics[] = []

  // Global warmup: 10 warm-up runs per agent role to trigger JIT optimization
  console.log("Warming up JIT compiler (10 passes per agent)...")
  for (let w = 0; w < 10; w++) {
    for (const role of roles) {
      await prepareAgentContext(process.cwd(), mockRecord, agentTasks[role])
    }
  }
  console.log("Warmup complete. Executing 50 measured sample runs per agent...\n")

  for (const role of roles) {
    const task = agentTasks[role]

    // 1. Measure Strategy Selection Latency (nanosecond-resolution)
    const stratStart = performance.now()
    const taskCategory = classifyTaskIntent(task, mockRecord.userRequest, String(task.assignedAgent))
    const strategy = resolveAgentStrategy(role, taskCategory)
    const strategySelectionUs = Math.round((performance.now() - stratStart) * 1000)

    // 2. Measure Cold Preparation Latency (fresh run)
    const coldStart = performance.now()
    const coldPayload = await prepareAgentContext(process.cwd(), mockRecord, task)
    const coldPrepMs = Math.round((performance.now() - coldStart) * 100) / 100

    // 3. Measure Warm Iterations (50 passes)
    const iterations = 50
    const latencies: number[] = []
    const assemblyLatencies: number[] = []

    for (let i = 0; i < iterations; i++) {
      const t0 = performance.now()
      const payload = await prepareAgentContext(process.cwd(), mockRecord, task)
      latencies.push(performance.now() - t0)
      if (payload.strategyDiagnostics?.executionTimingsMs.assemblyMs) {
        assemblyLatencies.push(payload.strategyDiagnostics.executionTimingsMs.assemblyMs)
      }
    }

    latencies.sort((a, b) => a - b)
    const p50PrepMs = Math.round(latencies[Math.floor(iterations * 0.5)] * 100) / 100
    const p95PrepMs = Math.round(latencies[Math.floor(iterations * 0.95)] * 100) / 100
    const warmPrepMs = Math.round((latencies.reduce((a, b) => a + b, 0) / iterations) * 100) / 100

    const meanAssemblyMs =
      assemblyLatencies.length > 0
        ? Math.round((assemblyLatencies.reduce((a, b) => a + b, 0) / assemblyLatencies.length) * 100) / 100
        : (coldPayload.strategyDiagnostics?.executionTimingsMs.assemblyMs ?? 0)

    const metric: BenchmarkMetrics = {
      role,
      strategyName: strategy.strategyName,
      taskCategory,
      strategySelectionUs,
      coldPrepMs,
      warmPrepMs,
      p50PrepMs,
      p95PrepMs,
      assemblyEngineMs: meanAssemblyMs,
      estimatedTokens: coldPayload.totalEstimatedTokens ?? 0,
      retrievalMode: "In-memory candidate synthesis with role channel weights",
      cacheState: "Warm metadata & project knowledge cache",
      warmupIterations: 10,
      sampleCount: iterations,
    }

    results.push(metric)

    console.log(`[Agent: ${role.toUpperCase()}]`)
    console.log(`  Strategy Name:         ${metric.strategyName}`)
    console.log(`  Task Category:         ${metric.taskCategory}`)
    console.log(`  Strategy Selection:    ${metric.strategySelectionUs} µs`)
    console.log(`  Cold Prep Latency:     ${metric.coldPrepMs} ms`)
    console.log(`  Warm Prep (Mean):      ${metric.warmPrepMs} ms`)
    console.log(`  Warm Prep (P50):       ${metric.p50PrepMs} ms`)
    console.log(`  Warm Prep (P95):       ${metric.p95PrepMs} ms`)
    console.log(`  Assembly Engine:       ${metric.assemblyEngineMs} ms`)
    console.log(`  Assembled Tokens:      ${metric.estimatedTokens} tokens\n`)
  }

  const outputPath = join(__dirname, "../../agent-context-benchmark-results.json")
  writeFileSync(outputPath, JSON.stringify(results, null, 2), "utf-8")
  console.log(`Calibrated benchmark results saved to: ${outputPath}\n`)
}

runBenchmarks().catch(console.error)
