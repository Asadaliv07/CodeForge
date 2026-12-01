/**
 * OpenForge Context Intelligence Engine (OCIE) - Entry Point & Configuration Discovery
 * Discovers application entry points (CLI, server, frontend, main, tests, exports)
 * and classifies project configuration files while strictly ignoring secret environment files.
 */

import path from "node:path"
import type { ConfigFileInfo, ConfigKind, EntryPointInfo, EntryPointKind, FileNode, PackageInfo } from "./types.js"

// Common entry point filenames and their typical functional classification
const CONVENTIONAL_ENTRY_POINTS: readonly { path: string; kind: EntryPointKind }[] = [
  // Main
  { path: "src/index.ts", kind: "main" },
  { path: "src/main.ts", kind: "main" },
  { path: "src/index.js", kind: "main" },
  { path: "src/main.js", kind: "main" },
  { path: "index.ts", kind: "main" },
  { path: "index.js", kind: "main" },
  { path: "main.py", kind: "main" },
  { path: "app.py", kind: "main" },
  { path: "app/main.py", kind: "main" },
  { path: "app/app.py", kind: "main" },
  { path: "src/main.py", kind: "main" },
  { path: "src/main.rs", kind: "main" },
  { path: "src/lib.rs", kind: "main" },
  { path: "main.go", kind: "main" },
  { path: "cmd/main.go", kind: "main" },
  // CLI
  { path: "src/cli.ts", kind: "cli" },
  { path: "cli.ts", kind: "cli" },
  { path: "bin/run", kind: "cli" },
  { path: "src/bin.ts", kind: "cli" },
  // Server
  { path: "src/server.ts", kind: "server" },
  { path: "src/server/index.ts", kind: "server" },
  { path: "server.ts", kind: "server" },
  { path: "src/app.ts", kind: "server" },
  // Frontend
  { path: "src/App.tsx", kind: "frontend" },
  { path: "src/main.tsx", kind: "frontend" },
  { path: "src/index.tsx", kind: "frontend" },
  { path: "src/App.vue", kind: "frontend" },
  { path: "src/App.svelte", kind: "frontend" },
  { path: "src/index.html", kind: "frontend" },
  { path: "index.html", kind: "frontend" },
  // Test Setup
  { path: "test/setup.ts", kind: "test" },
  { path: "tests/setup.ts", kind: "test" },
  { path: "src/setupTests.ts", kind: "test" },
]

/**
 * Discovers project entry points using manifest declarations and conventional file paths.
 */
export function discoverEntryPoints(
  files: readonly FileNode[],
  packages: readonly PackageInfo[],
): readonly EntryPointInfo[] {
  const filePathSet = new Set(files.map((f) => f.relativePath.replace(/\\/g, "/")))
  const discovered: EntryPointInfo[] = []
  const seenPaths = new Set<string>()

  // 1. Inspect package manifest explicit declarations (highest confidence)
  for (const pkg of packages) {
    const pkgPrefix = pkg.relativePath === "." ? "" : `${pkg.relativePath}/`

    // (a) Package 'bin' field -> CLI entry points
    const rawPkg = (pkg as any)._rawManifest
    if (rawPkg?.bin) {
      if (typeof rawPkg.bin === "string") {
        const binRel = `${pkgPrefix}${rawPkg.bin}`.replace(/^\.\//, "")
        if (filePathSet.has(binRel) || filePathSet.has(rawPkg.bin)) {
          const finalPath = filePathSet.has(binRel) ? binRel : rawPkg.bin
          if (!seenPaths.has(finalPath)) {
            seenPaths.add(finalPath)
            discovered.push({
              path: finalPath,
              kind: "cli",
              confidence: "confirmed",
              evidence: `Declared in ${pkg.name} package.json "bin" field`,
              package: pkg.name,
            })
          }
        }
      } else if (typeof rawPkg.bin === "object") {
        for (const [binName, binPath] of Object.entries(rawPkg.bin)) {
          if (typeof binPath === "string") {
            const binRel = `${pkgPrefix}${binPath}`.replace(/^\.\//, "")
            const target = filePathSet.has(binRel) ? binRel : binPath
            if (!seenPaths.has(target)) {
              seenPaths.add(target)
              discovered.push({
                path: target,
                kind: "cli",
                confidence: "confirmed",
                evidence: `Declared as CLI binary "${binName}" in ${pkg.name} package.json`,
                package: pkg.name,
              })
            }
          }
        }
      }
    }

    // (b) Package 'main' / 'module' fields
    for (const field of ["main", "module"] as const) {
      const fieldVal = rawPkg?.[field]
      if (typeof fieldVal === "string") {
        const mainRel = `${pkgPrefix}${fieldVal}`.replace(/^\.\//, "")
        if (filePathSet.has(mainRel)) {
          if (!seenPaths.has(mainRel)) {
            seenPaths.add(mainRel)
            discovered.push({
              path: mainRel,
              kind: "main",
              confidence: "confirmed",
              evidence: `Declared as "${field}" entrypoint in ${pkg.name} package.json`,
              package: pkg.name,
            })
          }
        }
      }
    }

    // (c) Package 'exports' field
    const rawExports = rawPkg?.exports
    if (rawExports) {
      extractPackageExports(rawExports, pkgPrefix, filePathSet, seenPaths, discovered, pkg.name)
    }
  }

  // 2. Inspect conventional entry points across files
  for (const conv of CONVENTIONAL_ENTRY_POINTS) {
    if (filePathSet.has(conv.path) && !seenPaths.has(conv.path)) {
      seenPaths.add(conv.path)
      discovered.push({
        path: conv.path,
        kind: conv.kind,
        confidence: "inferred",
        evidence: `Matches standard project structure convention (${conv.path})`,
      })
    }
  }

  // 3. Check for subpackage conventional entry points (e.g. packages/foo/src/index.ts)
  for (const pkg of packages) {
    if (pkg.relativePath === ".") continue
    for (const conv of CONVENTIONAL_ENTRY_POINTS) {
      const subPath = `${pkg.relativePath}/${conv.path}`
      if (filePathSet.has(subPath) && !seenPaths.has(subPath)) {
        seenPaths.add(subPath)
        discovered.push({
          path: subPath,
          kind: conv.kind,
          confidence: "inferred",
          evidence: `Conventional package entrypoint for ${pkg.name} (${subPath})`,
          package: pkg.name,
        })
      }
    }
  }

  return discovered
}

/**
 * Discovers and classifies configuration files across workspace and subpackages.
 * Strictly ignores secret environment files (.env, .env.local, etc.).
 */
export function discoverConfigFiles(
  files: readonly FileNode[],
  packages: readonly PackageInfo[],
): readonly ConfigFileInfo[] {
  const configs: ConfigFileInfo[] = []
  const seenPaths = new Set<string>()

  for (const f of files) {
    const rel = f.relativePath.replace(/\\/g, "/")
    const fileName = path.basename(rel)
    const lower = fileName.toLowerCase()

    // Explicitly reject secret-bearing files
    if (
      lower.startsWith(".env") &&
      !lower.includes("example") &&
      !lower.includes("sample") &&
      !lower.includes("template")
    ) {
      continue
    }

    const classification = classifyConfigFile(fileName, rel)
    if (classification) {
      if (!seenPaths.has(rel)) {
        seenPaths.add(rel)
        // Determine if scoped to a subpackage or root workspace
        const matchingPkg = packages.find((p) => p.relativePath !== "." && rel.startsWith(`${p.relativePath}/`))

        configs.push({
          path: rel,
          kind: classification.kind,
          scope: matchingPkg ? "package" : "workspace",
          format: classification.format,
          package: matchingPkg?.name,
        })
      }
    }
  }

  return configs
}

function classifyConfigFile(
  fileName: string,
  relPath: string,
): { kind: ConfigKind; format: ConfigFileInfo["format"] } | null {
  const lower = fileName.toLowerCase()
  const ext = path.extname(fileName).toLowerCase()

  const getFormat = (): ConfigFileInfo["format"] => {
    if (ext === ".json") return "json"
    if (ext === ".yaml" || ext === ".yml") return "yaml"
    if (ext === ".toml") return "toml"
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return "js"
    if (ext === ".ts" || ext === ".mts") return "ts"
    return "other"
  }

  // TypeScript / Language
  if (lower.startsWith("tsconfig") && lower.endsWith(".json")) {
    return { kind: "language", format: "json" }
  }

  // Bundlers / Builders
  if (
    lower.startsWith("vite.config.") ||
    lower.startsWith("webpack.config.") ||
    lower.startsWith("rollup.config.") ||
    lower.startsWith("esbuild.") ||
    lower.startsWith("electron-builder.") ||
    lower.startsWith("electron.vite.") ||
    lower === "turbo.json" ||
    lower === "nx.json"
  ) {
    return { kind: "build", format: getFormat() }
  }

  // Frameworks
  if (
    lower.startsWith("next.config.") ||
    lower.startsWith("nuxt.config.") ||
    lower.startsWith("svelte.config.") ||
    lower.startsWith("astro.config.") ||
    lower.startsWith("tailwind.config.") ||
    lower.startsWith("postcss.config.") ||
    lower === "angular.json" ||
    lower === "tauri.conf.json"
  ) {
    return { kind: "framework", format: getFormat() }
  }

  // Linters / Formatters
  if (
    lower.startsWith("eslint.config.") ||
    lower.startsWith(".eslintrc") ||
    lower.startsWith("prettier.config.") ||
    lower.startsWith(".prettierrc") ||
    lower === "biome.json" ||
    lower === ".editorconfig"
  ) {
    return { kind: "linter", format: getFormat() }
  }

  // Testing
  if (
    lower.startsWith("vitest.config.") ||
    lower.startsWith("jest.config.") ||
    lower.startsWith("playwright.config.")
  ) {
    return { kind: "test", format: getFormat() }
  }

  // Container / DevOps
  if (lower.startsWith("dockerfile") || lower.startsWith("docker-compose") || lower === "containerfile") {
    return { kind: "container", format: getFormat() }
  }

  // Environment Example Templates
  if (lower === ".env.example" || lower === ".env.sample" || lower === ".env.template" || lower === ".env.defaults") {
    return { kind: "environment", format: "other" }
  }

  // Manifests as config
  if (lower === "package.json") return { kind: "build", format: "json" }
  if (lower === "cargo.toml") return { kind: "build", format: "toml" }
  if (lower === "go.mod" || lower === "go.work") return { kind: "build", format: "other" }
  if (lower === "pyproject.toml") return { kind: "build", format: "toml" }
  if (lower === "pnpm-workspace.yaml") return { kind: "build", format: "yaml" }
  if (lower === "lerna.json") return { kind: "build", format: "json" }

  return null
}

function extractPackageExports(
  exportsField: unknown,
  pkgPrefix: string,
  filePathSet: Set<string>,
  seenPaths: Set<string>,
  discovered: EntryPointInfo[],
  pkgName: string,
): void {
  if (typeof exportsField === "string") {
    const rel = `${pkgPrefix}${exportsField}`.replace(/^\.\//, "")
    if (filePathSet.has(rel) && !seenPaths.has(rel)) {
      seenPaths.add(rel)
      discovered.push({
        path: rel,
        kind: "export",
        confidence: "confirmed",
        evidence: `Declared in ${pkgName} package.json "exports" field`,
        package: pkgName,
      })
    }
    return
  }

  if (typeof exportsField === "object" && exportsField !== null) {
    for (const [subpath, target] of Object.entries(exportsField)) {
      if (typeof target === "string") {
        const rel = `${pkgPrefix}${target}`.replace(/^\.\//, "")
        if (filePathSet.has(rel) && !seenPaths.has(rel)) {
          seenPaths.add(rel)
          discovered.push({
            path: rel,
            kind: "export",
            confidence: "confirmed",
            evidence: `Declared export "${subpath}" in ${pkgName} package.json`,
            package: pkgName,
          })
        }
      } else if (typeof target === "object" && target !== null) {
        for (const [cond, condPath] of Object.entries(target)) {
          if (typeof condPath === "string") {
            const rel = `${pkgPrefix}${condPath}`.replace(/^\.\//, "")
            if (filePathSet.has(rel) && !seenPaths.has(rel)) {
              seenPaths.add(rel)
              discovered.push({
                path: rel,
                kind: "export",
                confidence: "confirmed",
                evidence: `Declared conditional export "${subpath}" (${cond}) in ${pkgName} package.json`,
                package: pkgName,
              })
            }
          }
        }
      }
    }
  }
}
