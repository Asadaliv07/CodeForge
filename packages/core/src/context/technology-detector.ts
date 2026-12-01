/**
 * OpenForge Context Intelligence Engine (OCIE) - Technology Detector
 * Deterministically detects programming languages and application frameworks
 * using multi-signal manifest evidence, configuration anchors, and file distributions.
 */

import type { FileNode, FrameworkDetection, LanguageDetection } from "./types.js"

interface LanguageDefinition {
  readonly name: string
  readonly primaryExtension: string
  readonly extensions: readonly string[]
  readonly manifestIndicators: readonly string[]
}

const SUPPORTED_LANGUAGES: readonly LanguageDefinition[] = [
  {
    name: "TypeScript",
    primaryExtension: ".ts",
    extensions: [".ts", ".tsx", ".mts", ".cts"],
    manifestIndicators: ["tsconfig.json", "typescript"],
  },
  {
    name: "JavaScript",
    primaryExtension: ".js",
    extensions: [".js", ".jsx", ".mjs", ".cjs"],
    manifestIndicators: ["package.json"],
  },
  {
    name: "Python",
    primaryExtension: ".py",
    extensions: [".py", ".pyw", ".ipynb"],
    manifestIndicators: ["pyproject.toml", "requirements.txt", "setup.py", "Pipfile"],
  },
  {
    name: "Go",
    primaryExtension: ".go",
    extensions: [".go"],
    manifestIndicators: ["go.mod", "go.work"],
  },
  {
    name: "Rust",
    primaryExtension: ".rs",
    extensions: [".rs"],
    manifestIndicators: ["Cargo.toml", "Cargo.lock"],
  },
  {
    name: "Java",
    primaryExtension: ".java",
    extensions: [".java"],
    manifestIndicators: ["pom.xml", "build.gradle"],
  },
  {
    name: "Kotlin",
    primaryExtension: ".kt",
    extensions: [".kt", ".kts"],
    manifestIndicators: ["build.gradle.kts"],
  },
  {
    name: "C",
    primaryExtension: ".c",
    extensions: [".c", ".h"],
    manifestIndicators: ["CMakeLists.txt", "Makefile"],
  },
  {
    name: "C++",
    primaryExtension: ".cpp",
    extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hxx"],
    manifestIndicators: ["CMakeLists.txt"],
  },
  {
    name: "C#",
    primaryExtension: ".cs",
    extensions: [".cs"],
    manifestIndicators: [".csproj", ".sln"],
  },
  {
    name: "PHP",
    primaryExtension: ".php",
    extensions: [".php"],
    manifestIndicators: ["composer.json"],
  },
  {
    name: "Ruby",
    primaryExtension: ".rb",
    extensions: [".rb"],
    manifestIndicators: ["Gemfile"],
  },
  {
    name: "Swift",
    primaryExtension: ".swift",
    extensions: [".swift"],
    manifestIndicators: ["Package.swift"],
  },
  {
    name: "Dart",
    primaryExtension: ".dart",
    extensions: [".dart"],
    manifestIndicators: ["pubspec.yaml"],
  },
  {
    name: "HTML",
    primaryExtension: ".html",
    extensions: [".html", ".htm"],
    manifestIndicators: [],
  },
  {
    name: "CSS",
    primaryExtension: ".css",
    extensions: [".css", ".scss", ".sass", ".less"],
    manifestIndicators: [],
  },
  {
    name: "Shell",
    primaryExtension: ".sh",
    extensions: [".sh", ".bash", ".zsh"],
    manifestIndicators: [],
  },
]

export interface ParsedManifest {
  readonly path: string
  readonly type: "npm" | "cargo" | "go" | "python" | "composer" | "maven" | "gradle"
  readonly dependencies: Readonly<Record<string, string>>
  readonly devDependencies: Readonly<Record<string, string>>
}

/**
 * Detects languages present in the repository from file extensions and manifest evidence.
 */
export function detectLanguages(
  files: readonly FileNode[],
  manifestFiles: readonly string[],
  parsedManifests: readonly ParsedManifest[] = [],
): readonly LanguageDetection[] {
  const extensionCounts = new Map<string, number>()
  let totalSourceFiles = 0

  for (const f of files) {
    if (f.category === "source" || f.category === "test") {
      const ext = f.extension.toLowerCase()
      extensionCounts.set(ext, (extensionCounts.get(ext) ?? 0) + 1)
      totalSourceFiles++
    }
  }

  const manifestSet = new Set(manifestFiles.map((m) => m.toLowerCase()))
  const allDeps = new Set<string>()
  for (const m of parsedManifests) {
    for (const d of Object.keys(m.dependencies)) allDeps.add(d.toLowerCase())
    for (const d of Object.keys(m.devDependencies)) allDeps.add(d.toLowerCase())
  }

  const detections: LanguageDetection[] = []

  for (const lang of SUPPORTED_LANGUAGES) {
    let fileCount = 0
    for (const ext of lang.extensions) {
      fileCount += extensionCounts.get(ext) ?? 0
    }

    // Check if manifest anchors confirm this language
    const manifestEvidence = lang.manifestIndicators.filter(
      (ind) => manifestSet.has(ind.toLowerCase()) || allDeps.has(ind.toLowerCase()),
    )

    if (fileCount > 0 || manifestEvidence.length > 0) {
      const percentage = totalSourceFiles > 0 ? (fileCount / totalSourceFiles) * 100 : 0
      const isConfirmed = manifestEvidence.length > 0
      const evidence = isConfirmed
        ? `Confirmed via ${manifestEvidence.join(", ")} and ${fileCount} source files`
        : `Inferred from ${fileCount} files matching extensions (${lang.extensions.join(", ")})`

      detections.push({
        name: lang.name,
        extension: lang.primaryExtension,
        fileCount,
        percentage: Math.round(percentage * 10) / 10,
        isPrimary: false, // Calculated after sorting
        confidence: isConfirmed ? "confirmed" : "inferred",
        evidence,
      })
    }
  }

  // Sort by file count descending
  detections.sort((a, b) => b.fileCount - a.fileCount)

  // Mark the top non-asset language as primary
  if (detections.length > 0) {
    // Prefer code languages over markup/styling if available
    const primaryCandidate =
      detections.find((d) => d.name !== "HTML" && d.name !== "CSS" && d.fileCount > 0) ?? detections[0]
    ;(primaryCandidate as any).isPrimary = true
  }

  return detections
}

interface FrameworkRule {
  readonly name: string
  readonly category: FrameworkDetection["category"]
  readonly packageMatches: readonly string[]
  readonly configAnchors?: readonly string[]
}

const FRAMEWORK_RULES: readonly FrameworkRule[] = [
  // Frontend
  {
    name: "React",
    category: "frontend",
    packageMatches: ["react", "react-dom"],
  },
  {
    name: "Next.js",
    category: "fullstack",
    packageMatches: ["next"],
    configAnchors: ["next.config.js", "next.config.ts", "next.config.mjs"],
  },
  {
    name: "Vue",
    category: "frontend",
    packageMatches: ["vue"],
  },
  {
    name: "Nuxt",
    category: "fullstack",
    packageMatches: ["nuxt", "nuxt3"],
    configAnchors: ["nuxt.config.js", "nuxt.config.ts"],
  },
  {
    name: "Angular",
    category: "frontend",
    packageMatches: ["@angular/core"],
    configAnchors: ["angular.json"],
  },
  {
    name: "Svelte",
    category: "frontend",
    packageMatches: ["svelte", "@sveltejs/kit"],
    configAnchors: ["svelte.config.js", "svelte.config.ts"],
  },
  {
    name: "Solid",
    category: "frontend",
    packageMatches: ["solid-js", "@solidjs/router"],
  },
  {
    name: "Astro",
    category: "fullstack",
    packageMatches: ["astro"],
    configAnchors: ["astro.config.mjs", "astro.config.ts"],
  },
  // Backend / APIs
  {
    name: "Express",
    category: "backend",
    packageMatches: ["express"],
  },
  {
    name: "Fastify",
    category: "backend",
    packageMatches: ["fastify"],
  },
  {
    name: "NestJS",
    category: "backend",
    packageMatches: ["@nestjs/core"],
  },
  {
    name: "Hono",
    category: "backend",
    packageMatches: ["hono"],
  },
  {
    name: "Django",
    category: "backend",
    packageMatches: ["django"],
  },
  {
    name: "Flask",
    category: "backend",
    packageMatches: ["flask"],
  },
  {
    name: "FastAPI",
    category: "backend",
    packageMatches: ["fastapi"],
  },
  {
    name: "Laravel",
    category: "backend",
    packageMatches: ["laravel/framework"],
  },
  {
    name: "Spring Boot",
    category: "backend",
    packageMatches: ["org.springframework.boot", "spring-boot"],
  },
  // Desktop / Mobile
  {
    name: "Electron",
    category: "desktop",
    packageMatches: ["electron", "electron-builder", "electron-vite"],
  },
  {
    name: "Tauri",
    category: "desktop",
    packageMatches: ["@tauri-apps/api", "tauri"],
    configAnchors: ["tauri.conf.json"],
  },
  // Tooling / Styling
  {
    name: "TailwindCSS",
    category: "styling",
    packageMatches: ["tailwindcss", "@tailwindcss/vite", "@tailwindcss/postcss"],
    configAnchors: ["tailwind.config.js", "tailwind.config.ts", "tailwind.config.mjs"],
  },
  {
    name: "Vite",
    category: "tooling",
    packageMatches: ["vite"],
    configAnchors: ["vite.config.js", "vite.config.ts", "vite.config.mjs"],
  },
]

/**
 * Detects frameworks present in the repository from parsed manifests and config anchors.
 * Never infers frameworks solely from folder names.
 */
export function detectFrameworks(
  manifests: readonly ParsedManifest[],
  configFiles: readonly string[],
): readonly FrameworkDetection[] {
  const configFileNames = new Set(configFiles.map((c) => c.toLowerCase()))
  const combinedDeps = new Map<string, string>()

  for (const m of manifests) {
    for (const [dep, ver] of Object.entries(m.dependencies)) {
      combinedDeps.set(dep.toLowerCase(), ver)
    }
    for (const [dep, ver] of Object.entries(m.devDependencies)) {
      combinedDeps.set(dep.toLowerCase(), ver)
    }
  }

  const detected: FrameworkDetection[] = []

  for (const rule of FRAMEWORK_RULES) {
    let matchedDep: string | undefined
    let matchedVersion: string | undefined

    for (const pkg of rule.packageMatches) {
      const ver = combinedDeps.get(pkg.toLowerCase())
      if (ver !== undefined) {
        matchedDep = pkg
        matchedVersion = ver
        break
      }
    }

    const matchedConfig = rule.configAnchors?.find((anchor) => configFileNames.has(anchor.toLowerCase()))

    if (matchedDep || matchedConfig) {
      const isConfirmed = Boolean(matchedDep || matchedConfig)
      const evidence = matchedDep
        ? `Manifest dependency "${matchedDep}" (${matchedVersion || "*"})`
        : `Configuration anchor "${matchedConfig}"`

      detected.push({
        name: rule.name,
        category: rule.category,
        version: matchedVersion,
        confidence: isConfirmed ? "confirmed" : "inferred",
        evidence,
      })
    }
  }

  return detected
}
