import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { spawnSync } from "node:child_process"
import { type EngineDiscoveryResult } from "./types.js"

export interface DiscoveryOptions {
  customPath?: string
}

/**
 * Safely discovers and verifies a supported llama-server inference engine binary on the host system.
 */
export function discoverEngine(options: DiscoveryOptions = {}): EngineDiscoveryResult {
  const isWin = os.platform() === "win32"
  const binaryName = isWin ? "llama-server.exe" : "llama-server"

  const candidatePaths: string[] = []

  // 1. Explicit user/caller provided path
  if (options.customPath && options.customPath.trim().length > 0) {
    const custom = options.customPath.trim()
    if (fs.existsSync(custom)) {
      return inspectBinary(custom)
    }
    return {
      available: false,
      executablePath: custom,
      diagnostic: `Inference engine binary ('llama-server') not found at specified custom path: ${custom}`,
    }
  }

  // 2. Environment variable override
  if (process.env.OPENFORGE_LLAMA_SERVER_PATH) {
    candidatePaths.push(process.env.OPENFORGE_LLAMA_SERVER_PATH.trim())
  }

  // 3. OpenForge user data / home runtime directory
  candidatePaths.push(path.join(os.homedir(), ".openforge", "bin", binaryName))

  // 4. Packaged resources path (if running inside Electron packaged app)
  if ((process as any).resourcesPath) {
    candidatePaths.push(path.join((process as any).resourcesPath, "bin", binaryName))
  }

  // 5. Standard platform locations
  if (os.platform() === "darwin") {
    candidatePaths.push(path.join("/opt/homebrew/bin", binaryName))
    candidatePaths.push(path.join("/usr/local/bin", binaryName))
  } else if (os.platform() === "linux") {
    candidatePaths.push(path.join("/usr/local/bin", binaryName))
    candidatePaths.push(path.join("/usr/bin", binaryName))
    candidatePaths.push(path.join(os.homedir(), ".local/bin", binaryName))
  }

  // Search each candidate path
  for (const candidate of candidatePaths) {
    try {
      if (fs.existsSync(candidate)) {
        const stats = fs.statSync(candidate)
        if (stats.isFile()) {
          const inspected = inspectBinary(candidate)
          if (inspected.available) {
            return inspected
          }
        }
      }
    } catch {
      // Continue searching next candidate
    }
  }

  // Fallback: check PATH
  try {
    const pathDelimiter = isWin ? ";" : ":"
    const systemPaths = (process.env.PATH || "").split(pathDelimiter)
    for (const p of systemPaths) {
      const fullPath = path.join(p, binaryName)
      if (fs.existsSync(fullPath)) {
        const inspected = inspectBinary(fullPath)
        if (inspected.available) {
          return inspected
        }
      }
    }
  } catch {
    // Ignored
  }

  return {
    available: false,
    diagnostic:
      `Inference engine binary ('${binaryName}') not found in approved locations: ` +
      `${candidatePaths.join(", ")}. Please install llama.cpp (e.g. 'brew install llama.cpp' on macOS) ` +
      `or configure OPENFORGE_LLAMA_SERVER_PATH.`,
  }
}

/**
 * Validates and queries a candidate binary using --version.
 */
function inspectBinary(executablePath: string): EngineDiscoveryResult {
  try {
    const resolved = executablePath
    let output = ""

    if (typeof Bun !== "undefined" && typeof (Bun as any).spawnSync === "function") {
      const proc = (Bun as any).spawnSync([resolved, "--version"])
      output = (proc.stdout ? proc.stdout.toString() : "") + "\n" + (proc.stderr ? proc.stderr.toString() : "")
    } else {
      const proc = spawnSync(resolved, ["--version"], {
        encoding: "utf-8",
        timeout: 3000,
      })
      if (proc.error) {
        throw proc.error
      }
      output = (proc.stdout || "") + "\n" + (proc.stderr || "")
    }

    const versionMatch = output.match(/version:\s*([^\s(]+)(?:\s*\(build\s*(\d+),\s*commit\s*([0-9a-fA-F]+)\))?/i)
    const buildMatch = output.match(/built with\s+(.+)/i)

    const version = versionMatch ? versionMatch[1] : undefined
    const commit = versionMatch ? versionMatch[3] : undefined
    const buildInfo = buildMatch ? buildMatch[0].trim() : undefined

    let backend = "CPU"
    if (output.toLowerCase().includes("metal") || (os.platform() === "darwin" && os.arch() === "arm64")) {
      backend = "Metal"
    } else if (output.toLowerCase().includes("cuda")) {
      backend = "CUDA"
    } else if (output.toLowerCase().includes("vulkan")) {
      backend = "Vulkan"
    }

    return {
      available: true,
      executablePath: resolved,
      version: version ?? "unknown",
      commit,
      backend,
      buildInfo,
      diagnostic: `Engine verified: ${version ?? "unknown"} (${backend}) at ${resolved}`,
    }
  } catch (e) {
    return {
      available: false,
      executablePath,
      diagnostic: `Failed to execute binary at ${executablePath}: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}
