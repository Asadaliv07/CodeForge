import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const repoRoot = path.resolve(import.meta.dir, "..")
const excluded = new Set([
  "node_modules",
  "dist",
  "out",
  ".git",
  "bun.lock",
  "benchmark-results.json",
  "NOTICE.md", // legitimate legal attribution
  "LICENSE",
])

let userFacingViolations = 0

function walk(dir: string) {
  for (const name of readdirSync(dir)) {
    if (excluded.has(name) || name.endsWith(".log") || name.endsWith(".png") || name.endsWith(".icns")) continue
    const full = path.join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      walk(full)
    } else if (
      stat.isFile() &&
      (name.endsWith(".tsx") || name.endsWith(".html") || name.endsWith(".json")) &&
      !name.includes(".test.") &&
      !name.includes(".stories.")
    ) {
      if (full.includes("/i18n/") && !name.endsWith("en.ts") && !name.endsWith("desktop-native.ts")) {
        continue // skip non-English language translation dictionaries
      }
      const content = readFileSync(full, "utf-8")
      if (content.includes("OpenForge")) {
        console.error(`User-facing violation in ${path.relative(repoRoot, full)}: contains OpenForge`)
        userFacingViolations++
      }
    }
  }
}

console.log("Running comprehensive CodeForge brand audit across user-facing surfaces...")
walk(path.join(repoRoot, "packages/app"))
walk(path.join(repoRoot, "packages/ui"))

if (userFacingViolations > 0) {
  console.error(`Brand audit failed with ${userFacingViolations} user-facing violations.`)
  process.exit(1)
} else {
  console.log("Brand audit passed: zero unexplained OpenForge references in user-facing UI.")
}

