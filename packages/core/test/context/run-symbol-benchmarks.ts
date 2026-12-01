/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.2 — Symbol Extraction & Code Structure Performance Benchmarks
 *
 * Measures performance across:
 * 1. Small Source Project (~10 files)
 * 2. Medium Source Project (~50 files, ~500 symbols)
 * 3. Large Source Project (~250 files, ~2,500 symbols)
 * 4. Multi-Package Workspace (20 packages with cross-package imports)
 * 5. Cold Analysis (Medium Project)
 * 6. Warm Analysis (Medium Project)
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import {
  scanProjectTopology,
  extractSymbolsFromTopology,
  clearTopologyCache,
  findSymbols,
  type SymbolIndex,
} from "../../src/context/index.js"

interface SymbolBenchmarkResult {
  configName: string
  filesParsed: number
  symbolsExtracted: number
  importsExtracted: number
  exportsExtracted: number
  parseFailures: number
  wallClockMs: number
  memoryDeltaMb: number
  peakRssMb: number
}

const tempDirs: string[] = []

async function cleanup(): Promise<void> {
  for (const dir of tempDirs) {
    try {
      await fs.rm(dir, { recursive: true, force: true })
    } catch {}
  }
}

// 1. Small Source Project (~10 files)
async function createSmallFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-symbench-small-${randomUUID()}`)
  await fs.mkdir(path.join(dir, "src"), { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "small-app", version: "1.0.0" }), "utf8")

  for (let i = 0; i < 10; i++) {
    await fs.writeFile(
      path.join(dir, `src/module_${i}.ts`),
      `
import { helper_${(i + 9) % 10} } from "./module_${(i + 9) % 10}";

export interface Config_${i} {
  id: string;
  count: number;
}

export class Service_${i} {
  constructor(private config: Config_${i}) {}
  public async execute(param: string): Promise<boolean> {
    return true;
  }
}

export function helper_${i}(val: number): number {
  return val * 2;
}
`,
      "utf8",
    )
  }

  return dir
}

// 2. Medium Source Project (~50 files)
async function createMediumFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-symbench-medium-${randomUUID()}`)
  await fs.mkdir(path.join(dir, "src/components"), { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ name: "medium-app", version: "2.0.0" }), "utf8")

  for (let i = 0; i < 50; i++) {
    await fs.writeFile(
      path.join(dir, `src/components/Component_${i}.tsx`),
      `
import React from "react";
import { Util_${i % 10} } from "./Component_${i % 10}";

export interface ComponentProps_${i} {
  title: string;
  active: boolean;
  onSelect: (id: string) => void;
}

export type Status_${i} = "idle" | "loading" | "success" | "error";

export enum Variant_${i} {
  Primary = "primary",
  Secondary = "secondary",
}

export const Component_${i}: React.FC<ComponentProps_${i}> = (props) => {
  return <div>{props.title}</div>;
};

export class Controller_${i} {
  public async load(): Promise<Status_${i}> {
    return "success";
  }
}
`,
      "utf8",
    )
  }

  return dir
}

// 3. Large Source Project (~250 files)
async function createLargeFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-symbench-large-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "large-enterprise-app", version: "3.0.0" }),
    "utf8",
  )

  // 10 directories, 25 files each = 250 files
  for (let d = 0; d < 10; d++) {
    const subDir = path.join(dir, `src/features/feature_${d}`)
    await fs.mkdir(subDir, { recursive: true })

    for (let f = 0; f < 25; f++) {
      const idx = d * 25 + f
      await fs.writeFile(
        path.join(subDir, `Service_${idx}.ts`),
        `
export interface Model_${idx} {
  id: string;
  timestamp: number;
}

export class Service_${idx} {
  private cache: Map<string, Model_${idx}> = new Map();
  public async fetch(id: string): Promise<Model_${idx}> {
    return { id, timestamp: Date.now() };
  }
  public save(model: Model_${idx}): void {
    this.cache.set(model.id, model);
  }
}

export function createService_${idx}(): Service_${idx} {
  return new Service_${idx}();
}
`,
        "utf8",
      )
    }
  }

  return dir
}

// 4. Multi-Package Workspace (20 packages)
async function createMultiPackageFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-symbench-multipkg-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "enterprise-monorepo",
      private: true,
      workspaces: ["packages/*"],
    }),
    "utf8",
  )
  await fs.writeFile(path.join(dir, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n", "utf8")

  for (let p = 0; p < 20; p++) {
    const pkgDir = path.join(dir, `packages/pkg-${p.toString().padStart(2, "0")}`)
    await fs.mkdir(path.join(pkgDir, "src"), { recursive: true })

    const deps: Record<string, string> = {}
    if (p > 0) {
      const prev = `@repo/pkg-${(p - 1).toString().padStart(2, "0")}`
      deps[prev] = "workspace:*"
    }

    await fs.writeFile(
      path.join(pkgDir, "package.json"),
      JSON.stringify({
        name: `@repo/pkg-${p.toString().padStart(2, "0")}`,
        version: "1.0.0",
        dependencies: deps,
      }),
      "utf8",
    )

    const prevImport =
      p > 0 ? `import { PkgConfig_${p - 1} } from "@repo/pkg-${(p - 1).toString().padStart(2, "0")}";\n` : ""

    await fs.writeFile(
      path.join(pkgDir, "src/index.ts"),
      `
${prevImport}export interface PkgConfig_${p} {
  enabled: boolean;
}

export class PkgService_${p} {
  public run(): string {
    return "pkg-${p}";
  }
}
`,
      "utf8",
    )
  }

  return dir
}

async function runBenchmark(
  configName: string,
  fixtureDir: string,
): Promise<{ result: SymbolBenchmarkResult; index: SymbolIndex }> {
  clearTopologyCache()
  const topology = await scanProjectTopology(fixtureDir)

  const memBefore = process.memoryUsage().rss
  const start = performance.now()
  const index = await extractSymbolsFromTopology(topology)
  const wallClockMs = performance.now() - start
  const memAfter = process.memoryUsage().rss

  const stats = index.getStats()
  const memDeltaMb = Math.round(((memAfter - memBefore) / (1024 * 1024)) * 100) / 100
  const peakRssMb = Math.round((memAfter / (1024 * 1024)) * 100) / 100

  const result: SymbolBenchmarkResult = {
    configName,
    filesParsed: stats.totalFiles,
    symbolsExtracted: stats.totalSymbols,
    importsExtracted: stats.totalImports,
    exportsExtracted: stats.totalExports,
    parseFailures: stats.filesByStatus.error,
    wallClockMs: Math.round(wallClockMs * 100) / 100,
    memoryDeltaMb: memDeltaMb,
    peakRssMb: peakRssMb,
  }

  return { result, index }
}

async function main() {
  console.log("==========================================================================")
  console.log("  OPENFORGE CONTEXT INTELLIGENCE ENGINE — SYMBOL BENCHMARKS (PHASE 7.2)   ")
  console.log("==========================================================================\n")

  try {
    console.log("1. Generating Small Project Fixture (~10 files)...")
    const smallDir = await createSmallFixture()

    console.log("2. Generating Medium Project Fixture (~50 files)...")
    const mediumDir = await createMediumFixture()

    console.log("3. Generating Large Project Fixture (~250 files)...")
    const largeDir = await createLargeFixture()

    console.log("4. Generating Multi-Package Monorepo Fixture (20 packages)...")
    const multiPkgDir = await createMultiPackageFixture()

    console.log("\n--- EXECUTING BENCHMARKS ---\n")

    const results: SymbolBenchmarkResult[] = []

    // Config 1: Small Project
    console.log("Running Config 1: Small Source Project (~10 files)...")
    const bench1 = await runBenchmark("Small Source Project (~10 files)", smallDir)
    results.push(bench1.result)

    // Config 2: Medium Project
    console.log("Running Config 2: Medium Source Project (~50 files)...")
    const bench2 = await runBenchmark("Medium Source Project (~50 files)", mediumDir)
    results.push(bench2.result)

    // Config 3: Large Project
    console.log("Running Config 3: Large Source Project (~250 files)...")
    const bench3 = await runBenchmark("Large Source Project (~250 files)", largeDir)
    results.push(bench3.result)

    // Config 4: Multi-Package Workspace
    console.log("Running Config 4: Multi-Package Workspace (20 packages)...")
    const bench4 = await runBenchmark("Multi-Package Workspace (20 packages)", multiPkgDir)
    results.push(bench4.result)

    // Config 5: Cold Analysis on Medium Project
    console.log("Running Config 5: Cold Analysis (Medium Project)...")
    const bench5 = await runBenchmark("Cold Analysis (Medium Project)", mediumDir)
    results.push(bench5.result)

    // Config 6: Warm Query Analysis on Medium Project (using existing index)
    console.log("Running Config 6: Warm Analysis & Index Queries (Medium Project)...")
    const warmMemBefore = process.memoryUsage().rss
    const warmStart = performance.now()
    // Perform 100 queries across symbols
    for (let q = 0; q < 100; q++) {
      findSymbols(bench5.index, { kind: "function", isExported: true })
      findSymbols(bench5.index, { name: `Component_${q % 50}` })
    }
    const warmWallClockMs = performance.now() - warmStart
    const warmMemAfter = process.memoryUsage().rss

    const bench6Result: SymbolBenchmarkResult = {
      configName: "Warm Analysis & Queries (Medium Project, 100 queries)",
      filesParsed: bench5.result.filesParsed,
      symbolsExtracted: bench5.result.symbolsExtracted,
      importsExtracted: bench5.result.importsExtracted,
      exportsExtracted: bench5.result.exportsExtracted,
      parseFailures: 0,
      wallClockMs: Math.round(warmWallClockMs * 100) / 100,
      memoryDeltaMb: Math.round(((warmMemAfter - warmMemBefore) / (1024 * 1024)) * 100) / 100,
      peakRssMb: Math.round((warmMemAfter / (1024 * 1024)) * 100) / 100,
    }
    results.push(bench6Result)

    console.log("\n==========================================================================")
    console.log("                     SYMBOL BENCHMARK RESULTS SUMMARY                     ")
    console.log("==========================================================================\n")

    console.table(
      results.map((r) => ({
        Configuration: r.configName,
        Files: r.filesParsed,
        Symbols: r.symbolsExtracted,
        Imports: r.importsExtracted,
        Exports: r.exportsExtracted,
        Failures: r.parseFailures,
        "Wall Clock (ms)": r.wallClockMs,
        "Delta RSS (MB)": r.memoryDeltaMb,
        "Peak RSS (MB)": r.peakRssMb,
      })),
    )

    const reportData = {
      timestamp: new Date().toISOString(),
      system: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      },
      benchmarks: results,
    }

    const outputPath = path.join(process.cwd(), "symbol-benchmark-results.json")
    await fs.writeFile(outputPath, JSON.stringify(reportData, null, 2), "utf8")
    console.log(`\nResults persisted to: ${outputPath}`)
  } finally {
    console.log("\nCleaning up temporary benchmark fixtures...")
    await cleanup()
    console.log("Cleanup complete.")
  }
}

main().catch((err) => {
  console.error("Benchmark failed with error:", err)
  cleanup()
  process.exit(1)
})
