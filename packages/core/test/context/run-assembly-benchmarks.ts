/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Benchmark Harness
 *
 * Measures isolated algorithm microbenchmarks (token estimation, deduplication,
 * prioritization, truncation) and end-to-end assembly scenarios (10, 100, 1,000 items).
 */

import fs from "node:fs/promises"
import path from "node:path"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"
import { HeuristicTokenEstimator } from "../../src/context/assembly/token-estimator.js"
import { ContextDeduplicator } from "../../src/context/assembly/context-deduplicator.js"
import { ContextTruncator } from "../../src/context/assembly/context-truncator.js"
import { sortContextItems } from "../../src/context/assembly/context-priority.js"
import { createProvenance } from "../../src/context/assembly/context-provenance.js"
import type { AssemblyInput, ContextItem } from "../../src/context/assembly/types.js"

interface MicrobenchmarkResult {
  readonly name: string
  readonly operationsCount: number
  readonly durationMs: number
  readonly throughputOpsPerSec: number
}

interface AssemblyScenarioResult {
  readonly scenario: string
  readonly totalCandidates: number
  readonly includedCount: number
  readonly totalTokens: number
  readonly durationMs: number
}

interface FullAssemblyBenchmarkReport {
  readonly timestamp: string
  readonly platform: string
  readonly microbenchmarks: readonly MicrobenchmarkResult[]
  readonly assemblyScenarios: readonly AssemblyScenarioResult[]
  readonly memoryRssMb: number
}

async function runBenchmarks() {
  console.log("=== OpenForge OCIE Phase 7.5 Assembly & Token Budget Benchmarks ===\n")

  const estimator = new HeuristicTokenEstimator()
  const deduplicator = new ContextDeduplicator()
  const truncator = new ContextTruncator(estimator)
  const assembler = new ContextAssembler(estimator)

  const microbenchmarks: MicrobenchmarkResult[] = []

  // --------------------------------------------------------------------------
  // MICROBENCHMARK 1: Token Estimation Throughput (Text & Code)
  // --------------------------------------------------------------------------
  {
    const sampleCode = `
export class UserAuthenticationManager {
  constructor(private readonly db: DatabasePool, private readonly hasher: CryptoHasher) {}

  public async authenticate(username: string, token: string): Promise<UserSession | null> {
    const record = await this.db.findUser(username);
    if (!record) return null;
    const isValid = await this.hasher.verify(token, record.hash);
    return isValid ? { userId: record.id, username, roles: record.roles } : null;
  }
}`
    const iterations = 50_000
    const start = performance.now()
    for (let i = 0; i < iterations; i++) {
      estimator.estimate(sampleCode, "code")
    }
    const duration = performance.now() - start
    const ops = Math.round(iterations / (duration / 1000))

    console.log(
      `[Microbenchmark 1] Token Estimation: ${ops.toLocaleString()} ops/sec (${duration.toFixed(2)}ms for ${iterations} calls)`,
    )
    microbenchmarks.push({
      name: "Token Estimation Throughput",
      operationsCount: iterations,
      durationMs: Math.round(duration * 100) / 100,
      throughputOpsPerSec: ops,
    })
  }

  // --------------------------------------------------------------------------
  // MICROBENCHMARK 2: Priority Sorting & Tie-Breaking (10,000 items)
  // --------------------------------------------------------------------------
  {
    const items: ContextItem[] = Array.from({ length: 10_000 }, (_, i) => ({
      id: `item-${i}`,
      sourceType: i % 2 === 0 ? "retrieved_file" : "symbol_definition",
      sourcePath: `src/module_${i % 50}/file_${i}.ts`,
      title: `Item ${i}`,
      content: `const val${i} = ${i};`,
      basePriority: 400 + (i % 400),
      effectivePriority: 400 + (i % 400),
      relevanceScore: (i % 100) / 100,
      estimatedTokens: 10 + (i % 50),
      isMandatory: i === 0,
      provenance: createProvenance("retrieved_file", `file_${i}`),
      dedupKey: `file:${i}`,
      truncationStatus: "none",
    }))

    const start = performance.now()
    sortContextItems(items)
    const duration = performance.now() - start
    const ops = Math.round(items.length / (duration / 1000))

    console.log(
      `[Microbenchmark 2] Priority Sorting: ${ops.toLocaleString()} items/sec (${duration.toFixed(2)}ms for ${items.length} items)`,
    )
    microbenchmarks.push({
      name: "Priority Sorting & Tie-Breaking",
      operationsCount: items.length,
      durationMs: Math.round(duration * 100) / 100,
      throughputOpsPerSec: ops,
    })
  }

  // --------------------------------------------------------------------------
  // MICROBENCHMARK 3: Context Deduplication Throughput (10,000 items with 30% duplicates)
  // --------------------------------------------------------------------------
  {
    const items: ContextItem[] = Array.from({ length: 10_000 }, (_, i) => {
      const actualIndex = i % 7_000 // 30% duplicate keys
      return {
        id: `item-${i}`,
        sourceType: "retrieved_file",
        sourcePath: `src/file_${actualIndex}.ts`,
        title: `File ${actualIndex}`,
        content: `export const x${actualIndex} = 1;`,
        basePriority: 500,
        effectivePriority: 500,
        estimatedTokens: 15,
        isMandatory: false,
        provenance: createProvenance("retrieved_file", `file_${actualIndex}`),
        dedupKey: `file:src/file_${actualIndex}.ts`,
        truncationStatus: "none",
      }
    })

    const start = performance.now()
    const result = deduplicator.deduplicate(items)
    const duration = performance.now() - start
    const ops = Math.round(items.length / (duration / 1000))

    console.log(
      `[Microbenchmark 3] Deduplication Throughput: ${ops.toLocaleString()} items/sec (${duration.toFixed(2)}ms; ${result.uniqueItems.length} unique, ${result.excludedDuplicates.length} duplicates)`,
    )
    microbenchmarks.push({
      name: "Deduplication Throughput",
      operationsCount: items.length,
      durationMs: Math.round(duration * 100) / 100,
      throughputOpsPerSec: ops,
    })
  }

  // --------------------------------------------------------------------------
  // MICROBENCHMARK 4: Truncation Speed (1,000 large source files)
  // --------------------------------------------------------------------------
  {
    const largeContent = Array.from({ length: 60 }, (_, i) => `  public method${i}() { return ${i}; }`).join("\n")
    const fullCode = `export class BigClass {\n${largeContent}\n}`
    const item: ContextItem = {
      id: "big-item",
      sourceType: "retrieved_file",
      sourcePath: "src/big.ts",
      title: "Big File",
      content: fullCode,
      basePriority: 600,
      effectivePriority: 600,
      estimatedTokens: estimator.estimate(fullCode, "code"),
      isMandatory: false,
      provenance: createProvenance("retrieved_file", "src/big.ts"),
      dedupKey: "file:src/big.ts",
      truncationStatus: "none",
    }

    const iterations = 5_000
    const start = performance.now()
    for (let i = 0; i < iterations; i++) {
      truncator.truncateToFit(item, 80)
    }
    const duration = performance.now() - start
    const ops = Math.round(iterations / (duration / 1000))

    console.log(
      `[Microbenchmark 4] Truncator Speed: ${ops.toLocaleString()} truncations/sec (${duration.toFixed(2)}ms for ${iterations} calls)`,
    )
    microbenchmarks.push({
      name: "Structure-Aware Truncation Speed",
      operationsCount: iterations,
      durationMs: Math.round(duration * 100) / 100,
      throughputOpsPerSec: ops,
    })
  }

  // --------------------------------------------------------------------------
  // END-TO-END SCENARIOS: 10, 100, 1,000 Items Assembly
  // --------------------------------------------------------------------------
  console.log("\n--- Running End-to-End Assembly Scenarios (with JIT Warmup) ---")
  const assemblyScenarios: AssemblyScenarioResult[] = []

  // JIT Warm-up to eliminate cold-start compilation artifacts
  {
    const warmupItems: ContextItem[] = Array.from({ length: 15 }, (_, i) => ({
      id: `warmup-${i}`,
      sourceType: "retrieved_file",
      sourcePath: `src/warmup_${i}.ts`,
      title: `Warmup ${i}`,
      content: `export const warm_${i} = ${i};`,
      basePriority: 500,
      effectivePriority: 500,
      estimatedTokens: 10,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", `warmup_${i}`),
      dedupKey: `warmup:${i}`,
      truncationStatus: "none",
    }))
    for (let w = 0; w < 30; w++) {
      assembler.assemble({
        role: "developer",
        userRequest: "JIT Warmup pass",
        customItems: warmupItems,
      })
    }
  }

  // Scenario A: 10 Context Items (Typical single-task context)
  {
    const items: ContextItem[] = Array.from({ length: 10 }, (_, i) => ({
      id: `item-${i}`,
      sourceType: i < 3 ? "retrieved_file" : i < 6 ? "related_test" : "project_convention",
      sourcePath: `src/auth/file_${i}.ts`,
      title: `Auth Component ${i}`,
      content: `export function func${i}() { return "${i}"; }\n`.repeat(5),
      basePriority: 500 + i * 10,
      effectivePriority: 500 + i * 10,
      relevanceScore: 0.75 + i * 0.02,
      estimatedTokens: 35,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", `file_${i}`),
      dedupKey: `file:${i}`,
      truncationStatus: "none",
    }))

    const input: AssemblyInput = {
      role: "developer",
      userRequest: "Implement authentication logic",
      customItems: items,
    }

    const runs = 10
    const start = performance.now()
    let lastPkg: any
    for (let r = 0; r < runs; r++) {
      lastPkg = assembler.assemble(input)
    }
    const duration = (performance.now() - start) / runs

    console.log(
      `[Scenario A: 10 Items] Duration: ${duration.toFixed(2)}ms (mean over ${runs} warm runs), Included: ${lastPkg.itemsIncluded.length}, Tokens: ${lastPkg.totalEstimatedTokens}`,
    )
    assemblyScenarios.push({
      scenario: "10 Items (Small Context)",
      totalCandidates: 10,
      includedCount: lastPkg.itemsIncluded.length,
      totalTokens: lastPkg.totalEstimatedTokens,
      durationMs: Math.round(duration * 100) / 100,
    })
  }

  // Scenario B: 100 Context Items (Medium Monorepo Context)
  {
    const items: ContextItem[] = Array.from({ length: 100 }, (_, i) => ({
      id: `item-${i}`,
      sourceType: i < 40 ? "retrieved_file" : i < 70 ? "related_test" : "architecture_decision",
      sourcePath: `packages/pkg_${i % 5}/src/file_${i}.ts`,
      title: `Monorepo Module ${i}`,
      content: `export class Class${i} { run() { return ${i}; } }\n`.repeat(4),
      basePriority: 400 + (i % 300),
      effectivePriority: 400 + (i % 300),
      relevanceScore: (i % 100) / 100,
      estimatedTokens: 30,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", `file_${i}`),
      dedupKey: `file:${i}`,
      truncationStatus: "none",
    }))

    const input: AssemblyInput = {
      role: "developer",
      userRequest: "Refactor monorepo packages",
      customItems: items,
      options: { maxItems: 30 },
    }

    const runs = 10
    const start = performance.now()
    let lastPkg: any
    for (let r = 0; r < runs; r++) {
      lastPkg = assembler.assemble(input)
    }
    const duration = (performance.now() - start) / runs

    console.log(
      `[Scenario B: 100 Items] Duration: ${duration.toFixed(2)}ms (mean over ${runs} warm runs), Included: ${lastPkg.itemsIncluded.length}, Tokens: ${lastPkg.totalEstimatedTokens}`,
    )
    assemblyScenarios.push({
      scenario: "100 Items (Medium Context)",
      totalCandidates: 100,
      includedCount: lastPkg.itemsIncluded.length,
      totalTokens: lastPkg.totalEstimatedTokens,
      durationMs: Math.round(duration * 100) / 100,
    })
  }

  // Scenario C: 1,000 Context Items (Stress Test)
  {
    const items: ContextItem[] = Array.from({ length: 1_000 }, (_, i) => ({
      id: `item-${i}`,
      sourceType: "retrieved_file",
      sourcePath: `src/sub_${i % 20}/file_${i}.ts`,
      title: `Stress File ${i}`,
      content: `export const val${i} = "data_${i}";\n`,
      basePriority: 300 + (i % 500),
      effectivePriority: 300 + (i % 500),
      relevanceScore: (i % 100) / 100,
      estimatedTokens: 12,
      isMandatory: false,
      provenance: createProvenance("retrieved_file", `file_${i}`),
      dedupKey: `file:${i}`,
      truncationStatus: "none",
    }))

    const input: AssemblyInput = {
      role: "architect",
      userRequest: "Analyze large-scale architecture",
      customItems: items,
      options: { maxItems: 50 },
    }

    const runs = 5
    const start = performance.now()
    let lastPkg: any
    for (let r = 0; r < runs; r++) {
      lastPkg = assembler.assemble(input)
    }
    const duration = (performance.now() - start) / runs

    console.log(
      `[Scenario C: 1,000 Items] Duration: ${duration.toFixed(2)}ms (mean over ${runs} warm runs), Included: ${lastPkg.itemsIncluded.length}, Tokens: ${lastPkg.totalEstimatedTokens}`,
    )
    assemblyScenarios.push({
      scenario: "1,000 Items (Stress Test)",
      totalCandidates: 1000,
      includedCount: lastPkg.itemsIncluded.length,
      totalTokens: lastPkg.totalEstimatedTokens,
      durationMs: Math.round(duration * 100) / 100,
    })
  }

  const memoryRssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 100) / 100

  const report: FullAssemblyBenchmarkReport = {
    timestamp: new Date().toISOString(),
    platform: `${process.platform} ${process.arch}`,
    microbenchmarks,
    assemblyScenarios,
    memoryRssMb,
  }

  const outputPath = path.resolve(import.meta.dir, "../../assembly-benchmark-results.json")
  await fs.writeFile(outputPath, JSON.stringify(report, null, 2), "utf8")
  console.log(`\nBenchmark results successfully persisted to: ${outputPath}`)
}

runBenchmarks().catch(console.error)
