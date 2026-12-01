/**
 * Phase 7.1.1 — OpenForge Project Topology Performance Benchmarks
 *
 * Measures performance across 6 required configurations:
 * 1. Small single-package project (~10 files)
 * 2. Medium project (~500 files)
 * 3. Large synthetic project (>=5,000 files across 100 modules)
 * 4. Multi-package workspace (>=50 packages)
 * 5. Cold-cache scan
 * 6. Warm-cache scan
 */

import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { scanProjectTopology, clearTopologyCache, type ProjectTopology } from "../../src/context/index.js"

interface BenchmarkResult {
  configName: string
  fileCount: number
  directoryCount: number
  packageCount: number
  primaryLanguage: string
  wallClockMs: number
  internalDurationMs: number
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

// 1. Small single-package project (~10 files)
async function createSmallFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-bench-small-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: "small-app",
        version: "1.0.0",
        main: "src/index.ts",
        scripts: { build: "tsc", test: "bun test" },
        dependencies: { zod: "^3.22.0" },
      },
      null,
      2,
    ),
    "utf8",
  )
  await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "es2022" } }), "utf8")
  await fs.writeFile(path.join(dir, ".gitignore"), "node_modules/\ndist/\n", "utf8")
  await fs.mkdir(path.join(dir, "src"), { recursive: true })
  await fs.writeFile(path.join(dir, "src/index.ts"), 'export const main = () => console.log("hello");', "utf8")
  await fs.writeFile(path.join(dir, "src/utils.ts"), "export const add = (a: number, b: number) => a + b;", "utf8")
  await fs.writeFile(path.join(dir, "src/types.ts"), "export interface User { id: string; name: string; }", "utf8")
  await fs.writeFile(path.join(dir, "src/config.ts"), 'export const CONFIG = { env: "development" };', "utf8")
  await fs.mkdir(path.join(dir, "test"), { recursive: true })
  await fs.writeFile(
    path.join(dir, "test/index.test.ts"),
    'import { test } from "bun:test"; test("ok", () => {});',
    "utf8",
  )
  await fs.writeFile(
    path.join(dir, "test/utils.test.ts"),
    'import { test } from "bun:test"; test("ok", () => {});',
    "utf8",
  )
  await fs.writeFile(path.join(dir, "README.md"), "# Small App\nSample small project for benchmarking.", "utf8")

  return dir
}

// 2. Medium project (~500 files)
async function createMediumFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-bench-medium-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: "medium-app",
        version: "2.0.0",
        main: "src/index.ts",
        scripts: { build: "vite build", test: "vitest" },
        dependencies: { react: "^18.2.0", "react-dom": "^18.2.0" },
      },
      null,
      2,
    ),
    "utf8",
  )
  await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "react-jsx" } }), "utf8")
  await fs.writeFile(path.join(dir, "vite.config.ts"), "export default { plugins: [] };", "utf8")
  await fs.writeFile(path.join(dir, ".gitignore"), "node_modules/\ndist/\nbuild/\n.next/\n*.log\n", "utf8")

  // 25 directories, 20 files each = 500 files
  for (let d = 0; d < 25; d++) {
    const subDir = path.join(dir, `src/components/feature-${d}`)
    await fs.mkdir(subDir, { recursive: true })
    for (let f = 0; f < 20; f++) {
      await fs.writeFile(
        path.join(subDir, `Component_${d}_${f}.tsx`),
        `export const Component_${d}_${f} = () => <div>Feature ${d} Item ${f}</div>;`,
        "utf8",
      )
    }
  }

  return dir
}

// 3. Large synthetic project (>=5,000 files across 100 modules)
async function createLargeFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-bench-large-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: "large-enterprise-app",
        version: "5.0.0",
        main: "src/main.ts",
        scripts: { build: "turbo build", test: "turbo test" },
        dependencies: { express: "^4.18.0", typescript: "^5.3.0" },
      },
      null,
      2,
    ),
    "utf8",
  )
  await fs.writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "es2022" } }), "utf8")
  await fs.writeFile(path.join(dir, ".gitignore"), "node_modules/\ndist/\nbuild/\n*.log\ncoverage/\n", "utf8")

  // 100 modules, 50 files each = 5,000 files
  for (let m = 0; m < 100; m++) {
    const modDir = path.join(dir, `src/modules/module-${m.toString().padStart(3, "0")}`)
    await fs.mkdir(modDir, { recursive: true })
    for (let f = 0; f < 50; f++) {
      await fs.writeFile(
        path.join(modDir, `handler_${m}_${f}.ts`),
        `export function handle_${m}_${f}(req: any) { return { mod: ${m}, file: ${f} }; }`,
        "utf8",
      )
    }
  }

  return dir
}

// 4. Multi-package workspace (>=50 packages)
async function createMultiPackageFixture(): Promise<string> {
  const dir = path.join(os.tmpdir(), `openforge-bench-multipkg-${randomUUID()}`)
  await fs.mkdir(dir, { recursive: true })
  tempDirs.push(dir)

  await fs.writeFile(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: "enterprise-monorepo",
        private: true,
        workspaces: ["packages/*"],
      },
      null,
      2,
    ),
    "utf8",
  )
  await fs.writeFile(path.join(dir, "pnpm-workspace.yaml"), "packages:\n  - 'packages/*'\n", "utf8")
  await fs.writeFile(path.join(dir, ".gitignore"), "node_modules/\ndist/\n", "utf8")

  // 52 packages with interdependencies
  for (let p = 0; p < 52; p++) {
    const pkgDir = path.join(dir, `packages/pkg-${p.toString().padStart(2, "0")}`)
    await fs.mkdir(path.join(pkgDir, "src"), { recursive: true })

    const deps: Record<string, string> = {}
    if (p > 0) {
      // depend on previous package (DAG)
      const prev = `@repo/pkg-${(p - 1).toString().padStart(2, "0")}`
      deps[prev] = "workspace:*"
    }

    await fs.writeFile(
      path.join(pkgDir, "package.json"),
      JSON.stringify(
        {
          name: `@repo/pkg-${p.toString().padStart(2, "0")}`,
          version: "1.0.0",
          main: "src/index.ts",
          dependencies: deps,
        },
        null,
        2,
      ),
      "utf8",
    )
    await fs.writeFile(
      path.join(pkgDir, "src/index.ts"),
      `export const PKG_${p} = { id: ${p}, name: "package-${p}" };`,
      "utf8",
    )
  }

  return dir
}

async function runBenchmark(
  configName: string,
  fixtureDir: string,
  useColdCache: boolean,
): Promise<{ result: BenchmarkResult; topology: ProjectTopology }> {
  if (useColdCache) {
    clearTopologyCache()
  }

  const memBefore = process.memoryUsage().rss
  const start = performance.now()
  const topology = await scanProjectTopology(fixtureDir)
  const wallClockMs = performance.now() - start
  const memAfter = process.memoryUsage().rss

  const memDeltaMb = Math.round(((memAfter - memBefore) / (1024 * 1024)) * 100) / 100
  const peakRssMb = Math.round((memAfter / (1024 * 1024)) * 100) / 100

  const result: BenchmarkResult = {
    configName,
    fileCount: topology.stats.totalFilesScanned,
    directoryCount: topology.stats.totalDirectoriesScanned,
    packageCount: topology.packages.length,
    primaryLanguage: topology.stats.primaryLanguage,
    wallClockMs: Math.round(wallClockMs * 100) / 100,
    internalDurationMs: topology.metadata.scanDurationMs,
    memoryDeltaMb: memDeltaMb,
    peakRssMb: peakRssMb,
  }

  return { result, topology }
}

async function main() {
  console.log("==========================================================================")
  console.log("  OPENFORGE CONTEXT INTELLIGENCE ENGINE — BENCHMARK SUITE (PHASE 7.1.1)")
  console.log("==========================================================================\n")

  try {
    console.log("1. Generating Small Project Fixture (~10 files)...")
    const smallDir = await createSmallFixture()

    console.log("2. Generating Medium Project Fixture (~500 files)...")
    const mediumDir = await createMediumFixture()

    console.log("3. Generating Large Project Fixture (>=5,000 files across 100 modules)...")
    const largeDir = await createLargeFixture()

    console.log("4. Generating Multi-Package Monorepo Fixture (>=50 packages)...")
    const multiPkgDir = await createMultiPackageFixture()

    console.log("\n--- EXECUTING BENCHMARKS ---\n")

    const results: BenchmarkResult[] = []

    // Config 1: Small Single-Package
    console.log("Running Config 1: Small Single-Package Project...")
    const bench1 = await runBenchmark("Small Single-Package (~10 files)", smallDir, true)
    results.push(bench1.result)

    // Config 2: Medium Project (~500 files)
    console.log("Running Config 2: Medium Project (~500 files)...")
    const bench2 = await runBenchmark("Medium Project (~500 files)", mediumDir, true)
    results.push(bench2.result)

    // Config 3: Large Project (>=5,000 files)
    console.log("Running Config 3: Large Project (>=5,000 files across 100 modules)...")
    const bench3 = await runBenchmark("Large Project (>=5,000 files)", largeDir, true)
    results.push(bench3.result)

    // Config 4: Multi-Package Monorepo (>=50 packages)
    console.log("Running Config 4: Multi-Package Workspace (>=50 packages)...")
    const bench4 = await runBenchmark("Multi-Package Workspace (52 packages)", multiPkgDir, true)
    results.push(bench4.result)

    // Config 5: Cold-Cache on Medium Project
    console.log("Running Config 5: Cold-Cache Baseline (Medium Project)...")
    const bench5 = await runBenchmark("Cold-Cache Scan (Medium Project)", mediumDir, true)
    results.push(bench5.result)

    // Config 6: Warm-Cache on Medium Project (Immediately following Config 5)
    console.log("Running Config 6: Warm-Cache Scan (Medium Project)...")
    const bench6 = await runBenchmark("Warm-Cache Scan (Medium Project)", mediumDir, false)
    results.push(bench6.result)

    console.log("\n==========================================================================")
    console.log("                         BENCHMARK RESULTS SUMMARY                        ")
    console.log("==========================================================================\n")

    console.table(
      results.map((r) => ({
        Configuration: r.configName,
        Files: r.fileCount,
        Dirs: r.directoryCount,
        Pkgs: r.packageCount,
        Lang: r.primaryLanguage,
        "Wall Clock (ms)": r.wallClockMs,
        "Scanner (ms)": r.internalDurationMs,
        "Delta RSS (MB)": r.memoryDeltaMb,
        "Peak RSS (MB)": r.peakRssMb,
      })),
    )

    const coldTime = bench5.result.wallClockMs
    const warmTime = bench6.result.wallClockMs
    const speedup = (coldTime / Math.max(warmTime, 0.01)).toFixed(1)
    console.log(`\nWarm Cache Acceleration: ${speedup}x speedup (${coldTime}ms cold vs ${warmTime}ms warm)`)

    // Save JSON output for audit report embedding
    const reportData = {
      timestamp: new Date().toISOString(),
      system: {
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      },
      benchmarks: results,
      warmCacheSpeedupRatio: `${speedup}x`,
    }

    const outputPath = path.join(process.cwd(), "benchmark-results.json")
    await fs.writeFile(outputPath, JSON.stringify(reportData, null, 2), "utf8")
    console.log(`\nResults persisted to: ${outputPath}`)
  } finally {
    console.log("\nCleaning up benchmark temporary directories...")
    await cleanup()
    console.log("Cleanup complete.")
  }
}

main().catch((err) => {
  console.error("Benchmark failed with error:", err)
  cleanup()
  process.exit(1)
})
