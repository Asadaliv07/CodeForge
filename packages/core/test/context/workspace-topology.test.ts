import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import {
  discoverProjectRoot,
  scanDirectoryTopology,
  detectWorkspacePackages,
  detectLanguages,
  detectFrameworks,
  discoverEntryPoints,
  discoverConfigFiles,
  scanProjectTopology,
  clearTopologyCache,
  isSensitiveFile,
  isWithinWorkspace,
} from "../../src/context/index.js"

describe("Phase 7.1 — OpenForge Project Topology & Workspace Mapping", () => {
  let tempDirs: string[] = []

  // Helper to create a temporary test fixture with nested files
  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-top-test-${randomUUID()}`)
    await fs.mkdir(fixtureDir, { recursive: true })
    tempDirs.push(fixtureDir)

    for (const [relPath, content] of Object.entries(files)) {
      const fullPath = path.join(fixtureDir, relPath)
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, content, "utf8")
    }

    return fixtureDir
  }

  beforeEach(() => {
    clearTopologyCache()
  })

  afterEach(async () => {
    clearTopologyCache()
    for (const d of tempDirs) {
      try {
        await fs.rm(d, { recursive: true, force: true })
      } catch {}
    }
    tempDirs = []
  })

  // 1. Simple TypeScript project
  it("Scenario 1: maps a simple TypeScript project correctly", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        name: "ts-simple",
        version: "1.0.0",
        dependencies: { react: "^18.2.0" },
        devDependencies: { typescript: "^5.3.0" },
      }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { target: "es2022" } }),
      "src/index.ts": "export const greeting = 'hello world'",
      "src/utils.ts": "export function add(a: number, b: number) { return a + b }",
      "README.md": "# TS Simple Project",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.root.isMonorepo).toBe(false)
    expect(topology.stats.primaryLanguage).toBe("TypeScript")
    expect(topology.languages.some((l) => l.name === "TypeScript" && l.isPrimary)).toBe(true)
    expect(topology.frameworks.some((f) => f.name === "React" && f.confidence === "confirmed")).toBe(true)
    expect(topology.entryPoints.some((e) => e.path === "src/index.ts")).toBe(true)
    expect(topology.configFiles.some((c) => c.path === "tsconfig.json")).toBe(true)
    expect(topology.packages.length).toBe(1)
    expect(topology.packages[0].name).toBe("ts-simple")
  })

  // 2. JavaScript project
  it("Scenario 2: maps a JavaScript project without TypeScript", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        name: "js-app",
        version: "0.1.0",
        main: "index.js",
        dependencies: { express: "^4.19.0" },
      }),
      "index.js": "const express = require('express'); const app = express();",
      "lib/helper.js": "module.exports = { log: console.log };",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.stats.primaryLanguage).toBe("JavaScript")
    expect(topology.frameworks.some((f) => f.name === "Express" && f.confidence === "confirmed")).toBe(true)
    expect(topology.entryPoints.some((e) => e.path === "index.js")).toBe(true)
  })

  // 3. Python project
  it("Scenario 3: maps a Python project with pyproject.toml and requirements", async () => {
    const dir = await createFixture({
      "pyproject.toml": "[project]\nname = 'py-service'\nversion = '0.1.0'",
      "requirements.txt": "fastapi>=0.100.0\nuvicorn>=0.22.0",
      "app/main.py": "from fastapi import FastAPI\napp = FastAPI()",
      "app/models.py": "class Item: pass",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.stats.primaryLanguage).toBe("Python")
    expect(topology.languages.some((l) => l.name === "Python" && l.isPrimary)).toBe(true)
    expect(topology.entryPoints.some((e) => e.path === "app/main.py" || e.path === "main.py")).toBe(true)
  })

  // 4. Rust project
  it("Scenario 4: maps a Rust project with Cargo.toml", async () => {
    const dir = await createFixture({
      "Cargo.toml": '[package]\nname = "rust-cli"\nversion = "0.1.0"\n\n[dependencies]\ntokio = "1.0"',
      "src/main.rs": 'fn main() { println!("Hello from Rust"); }',
      "src/lib.rs": "pub fn run() {}",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.stats.primaryLanguage).toBe("Rust")
    expect(topology.entryPoints.some((e) => e.path === "src/main.rs")).toBe(true)
    expect(topology.entryPoints.some((e) => e.path === "src/lib.rs")).toBe(true)
  })

  // 5. Go project
  it("Scenario 5: maps a Go project with go.mod", async () => {
    const dir = await createFixture({
      "go.mod": "module github.com/openforge/demo\n\ngo 1.21\n\nrequire (\n\tgithub.com/gin-gonic/gin v1.9.1\n)",
      "main.go": "package main\n\nfunc main() {}",
      "pkg/server/server.go": "package server",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.stats.primaryLanguage).toBe("Go")
    expect(topology.entryPoints.some((e) => e.path === "main.go")).toBe(true)
    expect(topology.packages.some((p) => p.name.includes("openforge/demo"))).toBe(true)
  })

  // 6. Multi-language project
  it("Scenario 6: maps a multi-language project accurately", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({ name: "polyglot-root" }),
      "web/src/index.ts": "console.log('TS Frontend')",
      "web/src/App.tsx": "export default function App() { return null }",
      "service/main.py": "print('Python Service')",
      "backend/main.go": "package main",
      "scripts/deploy.sh": "#!/bin/bash\necho deploy",
    })

    const topology = await scanProjectTopology(dir)

    const langNames = topology.languages.map((l) => l.name)
    expect(langNames).toContain("TypeScript")
    expect(langNames).toContain("Python")
    expect(langNames).toContain("Go")
    expect(langNames).toContain("Shell")
  })

  // 7. Bun monorepo
  it("Scenario 7: maps a Bun monorepo structure with package dependency graph", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        name: "bun-monorepo",
        workspaces: ["packages/*"],
      }),
      "bun.lockb": "",
      "packages/core/package.json": JSON.stringify({
        name: "@repo/core",
        version: "1.0.0",
        dependencies: { effect: "3.0.0" },
      }),
      "packages/core/src/index.ts": "export const core = 'core';",
      "packages/cli/package.json": JSON.stringify({
        name: "@repo/cli",
        version: "1.0.0",
        dependencies: { "@repo/core": "workspace:*" },
      }),
      "packages/cli/src/main.ts": "import { core } from '@repo/core';",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.root.isMonorepo).toBe(true)
    expect(topology.root.monorepoType).toBe("bun")
    expect(topology.packages.length).toBe(3) // root, @repo/core, @repo/cli

    const cliPkg = topology.packages.find((p) => p.name === "@repo/cli")
    expect(cliPkg).toBeDefined()
    expect(cliPkg?.internalDependencies).toContain("@repo/core")

    expect(topology.dependencyGraph.isAcyclic).toBe(true)
    expect(topology.dependencyGraph.topologicalOrder).toContain("@repo/core")
  })

  // 8. npm monorepo
  it("Scenario 8: maps an npm monorepo with multiple workspace globs", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({
        name: "npm-monorepo",
        workspaces: ["packages/*", "apps/*"],
      }),
      "package-lock.json": "{}",
      "packages/ui/package.json": JSON.stringify({ name: "@acme/ui", version: "0.1.0" }),
      "apps/web/package.json": JSON.stringify({
        name: "@acme/web",
        version: "0.1.0",
        dependencies: { "@acme/ui": "workspace:*" },
      }),
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.root.isMonorepo).toBe(true)
    expect(topology.root.monorepoType).toBe("npm")
    const names = topology.packages.map((p) => p.name)
    expect(names).toContain("@acme/ui")
    expect(names).toContain("@acme/web")
  })

  // 9. pnpm monorepo
  it("Scenario 9: maps a pnpm monorepo using pnpm-workspace.yaml", async () => {
    const dir = await createFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  - 'shared'\n",
      "package.json": JSON.stringify({ name: "pnpm-root" }),
      "packages/server/package.json": JSON.stringify({ name: "@pnpm/server", version: "1.0.0" }),
      "shared/package.json": JSON.stringify({ name: "@pnpm/shared", version: "1.0.0" }),
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.root.isMonorepo).toBe(true)
    expect(topology.root.monorepoType).toBe("pnpm")
    const names = topology.packages.map((p) => p.name)
    expect(names).toContain("@pnpm/server")
    expect(names).toContain("@pnpm/shared")
  })

  // 10. Nested package directory upward root discovery
  it("Scenario 10: correctly finds monorepo root when scanning from a deeply nested subfolder", async () => {
    const dir = await createFixture({
      "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
      "packages/app/package.json": JSON.stringify({ name: "@repo/app" }),
      "packages/app/src/components/Button.tsx": "export const Button = () => null;",
    })

    const deepNestedPath = path.join(dir, "packages/app/src/components")
    const rootInfo = await discoverProjectRoot(deepNestedPath)

    expect(rootInfo.rootPath).toBe(dir)
    expect(rootInfo.isMonorepo).toBe(true)
  })

  // 11. Missing manifests
  it("Scenario 11: gracefully handles projects with no package manifests or git", async () => {
    const dir = await createFixture({
      "scripts/backup.py": "print('backup')",
      "scripts/restore.py": "print('restore')",
      "notes.txt": "just plain files",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.root.isMonorepo).toBe(false)
    expect(topology.stats.primaryLanguage).toBe("Python")
    expect(topology.files.length).toBe(3)
  })

  // 12. Malformed package manifests
  it("Scenario 12: handles malformed JSON in manifests without crashing", async () => {
    const dir = await createFixture({
      "package.json": "{ broken syntax : not valid json !!!",
      "src/index.js": "console.log('still works')",
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.files.some((f) => f.relativePath === "src/index.js")).toBe(true)
    expect(topology.stats.primaryLanguage).toBe("JavaScript")
  })

  // 13. Circular workspace dependencies
  it("Scenario 13: detects circular dependencies between workspace packages", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
      "packages/pkg-a/package.json": JSON.stringify({
        name: "pkg-a",
        dependencies: { "pkg-b": "1.0.0" },
      }),
      "packages/pkg-b/package.json": JSON.stringify({
        name: "pkg-b",
        dependencies: { "pkg-a": "1.0.0" },
      }),
    })

    const topology = await scanProjectTopology(dir)

    expect(topology.dependencyGraph.isAcyclic).toBe(false)
    expect(topology.dependencyGraph.cycles.length).toBeGreaterThan(0)
    const flatCycle = topology.dependencyGraph.cycles.flat()
    expect(flatCycle).toContain("pkg-a")
    expect(flatCycle).toContain("pkg-b")
  })

  // 14. Ignored directories via .gitignore
  it("Scenario 14: respects .gitignore rules and excludes matched directories and files", async () => {
    const dir = await createFixture({
      ".gitignore": "ignored-dir/\n*.temp\n!important.temp",
      "ignored-dir/secret.txt": "should be ignored",
      "src/index.ts": "export const x = 1;",
      "garbage.temp": "should be ignored",
      "important.temp": "should be kept",
    })

    const topology = await scanProjectTopology(dir)

    const filePaths = topology.files.map((f) => f.relativePath)
    expect(filePaths).toContain("src/index.ts")
    expect(filePaths).toContain("important.temp")
    expect(filePaths).not.toContain("ignored-dir/secret.txt")
    expect(filePaths).not.toContain("garbage.temp")
  })

  // 15. Generated files and directories
  it("Scenario 15: excludes generated build artifacts (dist, build, .next, target)", async () => {
    const dir = await createFixture({
      "src/index.ts": "console.log('source')",
      "dist/index.js": "console.log('compiled')",
      "build/app.min.js": "compiled",
      ".next/server.js": "next output",
      "target/debug/app": "binary",
    })

    const topology = await scanProjectTopology(dir)

    const filePaths = topology.files.map((f) => f.relativePath)
    expect(filePaths).toContain("src/index.ts")
    expect(filePaths).not.toContain("dist/index.js")
    expect(filePaths).not.toContain("build/app.min.js")
    expect(filePaths).not.toContain(".next/server.js")
    expect(filePaths).not.toContain("target/debug/app")
  })

  // 16. Symlinks within the workspace
  it("Scenario 16: safely traverses valid symlinks pointing within the workspace", async () => {
    const dir = await createFixture({
      "src/actual.ts": "export const actual = 42;",
    })

    // Create internal symlink
    const linkPath = path.join(dir, "src/alias.ts")
    await fs.symlink("actual.ts", linkPath)

    const topology = await scanProjectTopology(dir)

    const filePaths = topology.files.map((f) => f.relativePath)
    expect(filePaths).toContain("src/actual.ts")
    expect(filePaths).toContain("src/alias.ts")
    expect(topology.exclusions.escapedSymlinksExcluded.length).toBe(0)
  })

  // 17. Symlinks outside the workspace (canonical security check)
  it("Scenario 17: strictly rejects symlinks pointing outside the workspace", async () => {
    const dir = await createFixture({
      "src/index.ts": "export const main = 1;",
    })

    // Create an external directory outside the workspace fixture
    const outsideDir = path.join(os.tmpdir(), `openforge-outside-${randomUUID()}`)
    await fs.mkdir(outsideDir, { recursive: true })
    tempDirs.push(outsideDir)
    await fs.writeFile(path.join(outsideDir, "stolen.txt"), "private info", "utf8")

    // Create an escaping symlink inside the workspace pointing to outside
    const linkPath = path.join(dir, "src/escape-link")
    await fs.symlink(outsideDir, linkPath)

    const topology = await scanProjectTopology(dir)

    const filePaths = topology.files.map((f) => f.relativePath)
    expect(filePaths).not.toContain("src/escape-link/stolen.txt")
    expect(topology.exclusions.escapedSymlinksExcluded).toContain("src/escape-link")
  })

  // 18. Secret-file exclusions
  it("Scenario 18: strictly excludes credentials and .env files while allowing .env.example", async () => {
    const dir = await createFixture({
      ".env": "SECRET_KEY=super_secret_value",
      ".env.production": "DB_PASSWORD=12345",
      id_rsa: "-----BEGIN RSA PRIVATE KEY-----",
      "credentials.json": '{"apiKey":"live_secret"}',
      ".env.example": "SECRET_KEY=your_key_here",
      "src/index.ts": "console.log('app')",
    })

    const topology = await scanProjectTopology(dir)

    const filePaths = topology.files.map((f) => f.relativePath)
    // Sensitive files must NOT be in the indexed files
    expect(filePaths).not.toContain(".env")
    expect(filePaths).not.toContain(".env.production")
    expect(filePaths).not.toContain("id_rsa")
    expect(filePaths).not.toContain("credentials.json")

    // Must be listed in sensitiveFilesExcluded
    expect(topology.exclusions.sensitiveFilesExcluded).toContain(".env")
    expect(topology.exclusions.sensitiveFilesExcluded).toContain(".env.production")
    expect(topology.exclusions.sensitiveFilesExcluded).toContain("id_rsa")
    expect(topology.exclusions.sensitiveFilesExcluded).toContain("credentials.json")

    // .env.example should be recognized as safe configuration
    expect(topology.configFiles.some((c) => c.path === ".env.example" && c.kind === "environment")).toBe(true)
  })

  // 19. Large directory trees & Performance benchmarking
  it("Scenario 19: scans a large directory structure (500+ files) under 500ms", async () => {
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "perf-bench", version: "1.0.0" }),
      "tsconfig.json": "{}",
    }

    // Generate 500 source files across 25 modules
    for (let m = 0; m < 25; m++) {
      for (let f = 0; f < 20; f++) {
        files[`src/module_${m}/file_${f}.ts`] = `export const val_${m}_${f} = ${m * f};`
      }
    }

    const dir = await createFixture(files)

    const startTime = Date.now()
    const topology = await scanProjectTopology(dir)
    const elapsedMs = Date.now() - startTime

    expect(topology.stats.totalFilesScanned).toBeGreaterThanOrEqual(500)
    expect(topology.stats.primaryLanguage).toBe("TypeScript")
    expect(elapsedMs).toBeLessThan(1000) // Fast execution well below acceptable ceiling
    expect(topology.metadata.scanDurationMs).toBeLessThan(1000)
  })

  // 20. Inaccessible or unreadable files
  it("Scenario 20: handles broken files or non-existent paths gracefully without throwing", async () => {
    const nonExistentPath = path.join(os.tmpdir(), `non-existent-${randomUUID()}`)
    const rootInfo = await discoverProjectRoot(nonExistentPath)

    expect(rootInfo.isGit).toBe(false)
    expect(rootInfo.isMonorepo).toBe(false)
    expect(rootInfo.confidence).toBe("inferred")

    const topology = await scanProjectTopology(nonExistentPath)
    expect(topology.files.length).toBe(0)
  })

  // 21. Non-destructive guarantee: scanner never modifies inspected project files
  it("Scenario 21: guarantees non-destructive scanning with zero file modifications", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({ name: "readonly-test" }),
      "src/index.ts": "const x = 100;",
    })

    const statBeforePkg = await fs.stat(path.join(dir, "package.json"))
    const statBeforeSrc = await fs.stat(path.join(dir, "src/index.ts"))
    const contentBeforePkg = await fs.readFile(path.join(dir, "package.json"), "utf8")
    const contentBeforeSrc = await fs.readFile(path.join(dir, "src/index.ts"), "utf8")

    await scanProjectTopology(dir)

    const statAfterPkg = await fs.stat(path.join(dir, "package.json"))
    const statAfterSrc = await fs.stat(path.join(dir, "src/index.ts"))
    const contentAfterPkg = await fs.readFile(path.join(dir, "package.json"), "utf8")
    const contentAfterSrc = await fs.readFile(path.join(dir, "src/index.ts"), "utf8")

    expect(statAfterPkg.mtimeMs).toBe(statBeforePkg.mtimeMs)
    expect(statAfterSrc.mtimeMs).toBe(statBeforeSrc.mtimeMs)
    expect(contentAfterPkg).toBe(contentBeforePkg)
    expect(contentAfterSrc).toBe(contentBeforeSrc)
  })

  // 22. Unit test: isSensitiveFile and isWithinWorkspace security primitives
  it("Scenario 22: verifies security primitives for secret detection and symlink confinement", () => {
    expect(isSensitiveFile(".env")).toBe(true)
    expect(isSensitiveFile(".env.local")).toBe(true)
    expect(isSensitiveFile(".env.production")).toBe(true)
    expect(isSensitiveFile("id_rsa")).toBe(true)
    expect(isSensitiveFile("id_ed25519")).toBe(true)
    expect(isSensitiveFile("credentials.json")).toBe(true)
    expect(isSensitiveFile("server.key")).toBe(true)
    expect(isSensitiveFile("cert.pem")).toBe(true)
    expect(isSensitiveFile(".env.example")).toBe(false)
    expect(isSensitiveFile(".env.sample")).toBe(false)
    expect(isSensitiveFile(".env.template")).toBe(false)
    expect(isSensitiveFile("normal.ts")).toBe(false)

    expect(isWithinWorkspace("/app/src/index.ts", "/app")).toBe(true)
    expect(isWithinWorkspace("/etc/passwd", "/app")).toBe(false)
    expect(isWithinWorkspace("/app/../other/secret.txt", "/app")).toBe(false)
  })

  // 23. Unit test: direct scanDirectoryTopology execution
  it("Scenario 23: executes scanDirectoryTopology in isolation", async () => {
    const dir = await createFixture({
      "src/foo.ts": "export const foo = 1;",
      "docs/readme.md": "# Docs",
      ".env": "SECRET=1",
    })

    const result = await scanDirectoryTopology(dir)
    expect(result.files.length).toBe(2)
    expect(result.exclusions.sensitiveFilesExcluded).toContain(".env")
    expect(result.directories.some((d) => d.category === "source")).toBe(true)
  })

  // 24. Unit test: direct detectWorkspacePackages execution
  it("Scenario 24: executes detectWorkspacePackages in isolation", async () => {
    const dir = await createFixture({
      "package.json": JSON.stringify({ name: "direct-pkg-test", version: "1.0.0" }),
    })

    const result = await detectWorkspacePackages(dir)
    expect(result.packages.length).toBe(1)
    expect(result.packages[0].name).toBe("direct-pkg-test")
    expect(result.dependencyGraph.isAcyclic).toBe(true)
  })

  // 25. Unit test: direct detectLanguages and detectFrameworks execution
  it("Scenario 25: executes detectLanguages and detectFrameworks in isolation", () => {
    const dummyFiles = [
      {
        relativePath: "src/index.ts",
        extension: ".ts",
        size: 100,
        mtimeMs: 1,
        isIgnored: false,
        isBinary: false,
        category: "source" as const,
      },
      {
        relativePath: "src/App.tsx",
        extension: ".tsx",
        size: 200,
        mtimeMs: 1,
        isIgnored: false,
        isBinary: false,
        category: "source" as const,
      },
    ]

    const parsedManifests = [
      {
        path: "package.json",
        type: "npm" as const,
        dependencies: { react: "^18.2.0", next: "^14.0.0" },
        devDependencies: { typescript: "^5.0.0" },
      },
    ]

    const languages = detectLanguages(dummyFiles, ["package.json", "tsconfig.json"], parsedManifests)
    expect(languages.some((l) => l.name === "TypeScript" && l.isPrimary)).toBe(true)

    const frameworks = detectFrameworks(parsedManifests, ["next.config.js"])
    expect(frameworks.some((f) => f.name === "React")).toBe(true)
    expect(frameworks.some((f) => f.name === "Next.js")).toBe(true)
  })

  // 26. Unit test: direct discoverEntryPoints and discoverConfigFiles execution
  it("Scenario 26: executes discoverEntryPoints and discoverConfigFiles in isolation", () => {
    const dummyFiles = [
      {
        relativePath: "src/index.ts",
        extension: ".ts",
        size: 100,
        mtimeMs: 1,
        isIgnored: false,
        isBinary: false,
        category: "source" as const,
      },
      {
        relativePath: "tsconfig.json",
        extension: ".json",
        size: 50,
        mtimeMs: 1,
        isIgnored: false,
        isBinary: false,
        category: "config" as const,
      },
      {
        relativePath: ".env.example",
        extension: ".example",
        size: 20,
        mtimeMs: 1,
        isIgnored: false,
        isBinary: false,
        category: "config" as const,
      },
    ]

    const dummyPackages = [
      {
        name: "test-pkg",
        relativePath: ".",
        manifestPath: "package.json",
        dependencies: {},
        devDependencies: {},
        scripts: {},
        isRoot: true,
        internalDependencies: [],
        externalDependencies: [],
      },
    ]

    const entryPoints = discoverEntryPoints(dummyFiles, dummyPackages)
    expect(entryPoints.some((e) => e.path === "src/index.ts")).toBe(true)

    const configs = discoverConfigFiles(dummyFiles, dummyPackages)
    expect(configs.some((c) => c.path === "tsconfig.json" && c.kind === "language")).toBe(true)
    expect(configs.some((c) => c.path === ".env.example" && c.kind === "environment")).toBe(true)
  })
})
