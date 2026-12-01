import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import {
  discoverProjectRoot,
  scanDirectoryTopology,
  detectWorkspacePackages,
  scanProjectTopology,
  clearTopologyCache,
  GitignoreEngine,
  isSensitiveFile,
} from "../../src/context/index.js"

describe("Phase 7.1.1 — Project Topology Integrity & Security Audit", () => {
  let tempDirs: string[] = []

  async function createFixture(files: Record<string, string>): Promise<string> {
    const fixtureDir = path.join(os.tmpdir(), `openforge-audit-${randomUUID()}`)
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

  // =========================================================================
  // SECTION 2: WORKSPACE GLOB RESOLUTION AUDIT
  // =========================================================================
  describe("Task 2 — Workspace Glob Resolution", () => {
    it("handles recursive workspace patterns (packages/**)", async () => {
      const dir = await createFixture({
        "pnpm-workspace.yaml": "packages:\n  - 'packages/**'\n",
        "package.json": JSON.stringify({ name: "root" }),
        "packages/team-a/client/package.json": JSON.stringify({ name: "@team-a/client" }),
        "packages/team-b/server/package.json": JSON.stringify({ name: "@team-b/server" }),
      })

      const result = await detectWorkspacePackages(dir)
      const names = result.packages.map((p) => p.name)
      expect(names).toContain("@team-a/client")
      expect(names).toContain("@team-b/server")
    })

    it("respects workspace negation exclusions (!packages/legacy)", async () => {
      const dir = await createFixture({
        "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n  - '!packages/legacy'\n",
        "package.json": JSON.stringify({ name: "root" }),
        "packages/active/package.json": JSON.stringify({ name: "@repo/active" }),
        "packages/legacy/package.json": JSON.stringify({ name: "@repo/legacy" }),
      })

      const result = await detectWorkspacePackages(dir)
      const names = result.packages.map((p) => p.name)
      expect(names).toContain("@repo/active")
      expect(names).not.toContain("@repo/legacy")
    })

    it("respects Cargo.toml workspace exclude lists", async () => {
      const dir = await createFixture({
        "Cargo.toml": `
[workspace]
members = ["crates/*"]
exclude = ["crates/broken-crate"]
`,
        "crates/good-crate/Cargo.toml": '[package]\nname = "good-crate"\nversion = "0.1.0"',
        "crates/broken-crate/Cargo.toml": '[package]\nname = "broken-crate"\nversion = "0.1.0"',
      })

      const result = await detectWorkspacePackages(dir)
      const names = result.packages.map((p) => p.name)
      expect(names).toContain("good-crate")
      expect(names).not.toContain("broken-crate")
    })

    it("deduplicates overlapping workspace glob matches", async () => {
      const dir = await createFixture({
        "package.json": JSON.stringify({
          workspaces: ["packages/*", "packages/core"],
        }),
        "packages/core/package.json": JSON.stringify({ name: "@repo/core" }),
      })

      const result = await detectWorkspacePackages(dir)
      const corePackages = result.packages.filter((p) => p.name === "@repo/core")
      expect(corePackages.length).toBe(1)
    })

    it("skips symlinked package directories that escape workspace root", async () => {
      const outsideDir = path.join(os.tmpdir(), `openforge-ext-${randomUUID()}`)
      await fs.mkdir(outsideDir, { recursive: true })
      tempDirs.push(outsideDir)
      await fs.writeFile(path.join(outsideDir, "package.json"), JSON.stringify({ name: "@escaped/package" }), "utf8")

      const dir = await createFixture({
        "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
      })

      // Symlink packages/external to outsideDir
      await fs.mkdir(path.join(dir, "packages"), { recursive: true })
      await fs.symlink(outsideDir, path.join(dir, "packages/external"))

      const result = await detectWorkspacePackages(dir)
      const names = result.packages.map((p) => p.name)
      expect(names).not.toContain("@escaped/package")
    })
  })

  // =========================================================================
  // SECTION 3: .GITIGNORE SEMANTICS AUDIT
  // =========================================================================
  describe("Task 3 — .gitignore Semantics", () => {
    it("respects nested .gitignore files scoped to subdirectories", async () => {
      const dir = await createFixture({
        ".gitignore": "*.log\n",
        "packages/app/.gitignore": "app-local-cache/\n!keep.log\n",
        "root.log": "ignored by root",
        "packages/app/keep.log": "re-included by nested gitignore",
        "packages/app/app-local-cache/file.txt": "ignored by nested gitignore",
        "packages/app/src/index.ts": "export const ok = 1;",
      })

      const result = await scanDirectoryTopology(dir)
      const filePaths = result.files.map((f) => f.relativePath)

      expect(filePaths).not.toContain("root.log")
      expect(filePaths).toContain("packages/app/keep.log")
      expect(filePaths).not.toContain("packages/app/app-local-cache/file.txt")
      expect(filePaths).toContain("packages/app/src/index.ts")
    })

    it("differentiates anchored vs unanchored gitignore patterns", async () => {
      const engine = new GitignoreEngine()
      engine.addRules("doc/api\n/root-only.txt\n*.tmp\n")

      // doc/api has a slash -> anchored to root
      expect(engine.isIgnored("doc/api", false)).toBe(true)
      expect(engine.isIgnored("sub/doc/api", false)).toBe(false)

      // /root-only.txt has a leading slash -> anchored to root
      expect(engine.isIgnored("root-only.txt", false)).toBe(true)
      expect(engine.isIgnored("sub/root-only.txt", false)).toBe(false)

      // *.tmp has no slash -> matches at any depth
      expect(engine.isIgnored("file.tmp", false)).toBe(true)
      expect(engine.isIgnored("sub/deep/file.tmp", false)).toBe(true)
    })

    it("handles trailing spaces, escaped spaces, and comment lines in gitignore", async () => {
      const engine = new GitignoreEngine()
      engine.addRules(`
# This is a comment
\\#literal-hash.txt
spaced\\ folder/
trailing-space-ignored   
`)

      expect(engine.isIgnored("#literal-hash.txt", false)).toBe(true)
      expect(engine.isIgnored("spaced folder", true)).toBe(true)
      expect(engine.isIgnored("trailing-space-ignored", false)).toBe(true)
    })

    it("respects directory-only rule (trailing slash)", async () => {
      const engine = new GitignoreEngine()
      engine.addRules("build/\n")

      // Directory named build should be ignored
      expect(engine.isIgnored("build", true)).toBe(true)
      // File named build should NOT be ignored
      expect(engine.isIgnored("build", false)).toBe(false)
    })
  })

  // =========================================================================
  // SECTION 4: ROOT DISCOVERY AUDIT
  // =========================================================================
  describe("Task 4 — Root Discovery", () => {
    it("stops upward traversal at user home directory", async () => {
      const homeDir = os.homedir()
      // Test starting from a directory inside home
      const subDir = path.join(homeDir, "temp-test-openforge-" + randomUUID())
      await fs.mkdir(subDir, { recursive: true })
      tempDirs.push(subDir)
      await fs.writeFile(path.join(subDir, "main.py"), "print(1)")

      const rootInfo = await discoverProjectRoot(subDir)
      expect(rootInfo.rootPath).toBe(subDir)
      expect(rootInfo.rootPath).not.toBe(homeDir)
    })

    it("prioritizes closest git repository when nested inside an independent repository", async () => {
      const parentDir = path.join(os.tmpdir(), `parent-repo-${randomUUID()}`)
      const childDir = path.join(parentDir, "child-repo")
      await fs.mkdir(path.join(parentDir, ".git"), { recursive: true })
      await fs.mkdir(path.join(childDir, ".git"), { recursive: true })
      await fs.mkdir(path.join(childDir, "src"), { recursive: true })
      tempDirs.push(parentDir)

      const rootInfo = await discoverProjectRoot(path.join(childDir, "src"))
      expect(rootInfo.rootPath).toBe(childDir)
      expect(rootInfo.isGit).toBe(true)
    })

    it("honors explicit user-supplied root regardless of parent markers", async () => {
      const parentDir = path.join(os.tmpdir(), `parent-exp-${randomUUID()}`)
      const subDir = path.join(parentDir, "sub-folder")
      await fs.mkdir(path.join(parentDir, ".git"), { recursive: true })
      await fs.mkdir(subDir, { recursive: true })
      tempDirs.push(parentDir)

      const rootInfo = await discoverProjectRoot(path.join(subDir, "nested"), {
        explicitRoot: subDir,
      })
      expect(rootInfo.rootPath).toBe(subDir)
      expect(rootInfo.confidence).toBe("confirmed")
    })
  })

  // =========================================================================
  // SECTION 5: SECURITY AUDIT
  // =========================================================================
  describe("Task 5 — Security & Confinement", () => {
    it("shields all varieties of secret-bearing files from being indexed", () => {
      const secretFiles = [
        ".env",
        ".env.local",
        ".env.production",
        ".env.development",
        ".env.staging",
        ".env.test",
        ".env.test.local",
        "id_rsa",
        "id_ed25519",
        "id_dsa",
        "id_ecdsa",
        "credentials.json",
        "secrets.json",
        "auth.json",
        "server.key",
        "cert.pem",
        "keystore.pfx",
        ".npmrc",
        ".netrc",
      ]

      for (const secret of secretFiles) {
        expect(isSensitiveFile(secret)).toBe(true)
      }

      // Safe templates must NOT be treated as sensitive
      expect(isSensitiveFile(".env.example")).toBe(false)
      expect(isSensitiveFile(".env.sample")).toBe(false)
      expect(isSensitiveFile(".env.template")).toBe(false)
    })

    it("prevents infinite traversal loops from symlink cycles within the workspace", async () => {
      const dir = await createFixture({
        "src/index.ts": "export const a = 1;",
      })

      // Create a cyclic symlink: src/loop -> src
      const loopLink = path.join(dir, "src/loop")
      await fs.symlink(dir, loopLink)

      const topology = await scanProjectTopology(dir)
      expect(topology.files.some((f) => f.relativePath === "src/index.ts")).toBe(true)
      // Must complete without stack overflow or timeout
      expect(topology.metadata.scanDurationMs).toBeLessThan(1000)
    })
  })

  // =========================================================================
  // SECTION 6 & 7: ENTRYPOINTS & EXPORTS AUDIT
  // =========================================================================
  describe("Task 6 & 7 — Entry Points & Package Exports", () => {
    it("discovers entry points declared in package.json exports map", async () => {
      const dir = await createFixture({
        "package.json": JSON.stringify({
          name: "pkg-with-exports",
          exports: {
            ".": "./src/index.ts",
            "./client": "./src/client.ts",
            "./conditional": {
              import: "./src/entry.mjs",
              default: "./src/entry.js",
            },
          },
        }),
        "src/index.ts": "export const index = true;",
        "src/client.ts": "export const client = true;",
        "src/entry.mjs": "export const mjs = true;",
        "src/entry.js": "module.exports = {};",
      })

      const topology = await scanProjectTopology(dir)
      const entryPaths = topology.entryPoints.map((e) => e.path)

      expect(entryPaths).toContain("src/index.ts")
      expect(entryPaths).toContain("src/client.ts")
      expect(entryPaths).toContain("src/entry.mjs")
      expect(entryPaths).toContain("src/entry.js")

      const exportEntries = topology.entryPoints.filter((e) => e.kind === "export")
      expect(exportEntries.length).toBeGreaterThanOrEqual(3)
    })
  })
})
