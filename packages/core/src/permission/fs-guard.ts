export * as FilesystemGuard from "./fs-guard.js"

import fs from "fs"
import os from "os"
import path from "path"
import type { PermissionPolicy } from "./policy.js"
import { Wildcard } from "../util/wildcard.js"

export interface FilesystemEvaluation {
  readonly effect?: "allow" | "deny"
  readonly sensitive: boolean
  readonly reason?: string
}

function normalizeTarget(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  try {
    return fs.realpathSync(resolved)
  } catch {
    const parent = path.dirname(resolved)
    try {
      return path.join(fs.realpathSync(parent), path.basename(resolved))
    } catch {
      return resolved
    }
  }
}

function expandHome(pattern: string): string {
  const trimmed = pattern.trim()
  if (trimmed === "~") return os.homedir()
  if (trimmed.startsWith("~/")) return path.join(os.homedir(), trimmed.slice(2))
  return trimmed
}

function matchesPathRule(normalizedPath: string, rule: string): boolean {
  const expanded = expandHome(rule)
  if (!expanded) return false
  const slashPath = normalizedPath.replaceAll("\\", "/")
  const slashRule = expanded.replaceAll("\\", "/")
  if (slashPath === slashRule || slashPath.startsWith(slashRule.endsWith("/") ? slashRule : `${slashRule}/`)) {
    return true
  }
  return Wildcard.match(slashPath, slashRule)
}

function isSensitivePath(normalizedPath: string, mode: "read" | "write"): string | undefined {
  const home = os.homedir().replaceAll("\\", "/")
  const slashPath = normalizedPath.replaceAll("\\", "/")
  const base = path.basename(slashPath)

  const sensitiveHomeDirs = [".ssh", ".aws", ".gnupg", ".kube"]
  for (const dir of sensitiveHomeDirs) {
    const prefix = `${home}/${dir}`
    if (slashPath === prefix || slashPath.startsWith(`${prefix}/`)) {
      return `Access to sensitive directory ~/${dir} is protected`
    }
  }

  const sensitiveHomeFiles = [".npmrc", ".netrc", ".git-credentials", ".docker/config.json"]
  for (const file of sensitiveHomeFiles) {
    if (slashPath === `${home}/${file}`) {
      return `Access to sensitive credential file ~/${file} is protected`
    }
  }

  if (base === ".env" || base.startsWith(".env.")) {
    return `Access to environment secret file ${base} is protected`
  }

  if (base === "id_rsa" || base === "id_ed25519" || base.endsWith(".pem") || base.endsWith(".key")) {
    return `Access to private key file ${base} is protected`
  }

  if (slashPath === "/etc/shadow" || slashPath === "/etc/sudoers" || slashPath.startsWith("/etc/sudoers.d/")) {
    return "Access to privileged system file is protected"
  }

  if (
    mode === "write" &&
    (slashPath.startsWith("/etc/") ||
      slashPath.startsWith("/System/") ||
      slashPath.startsWith("/Library/LaunchDaemons/"))
  ) {
    return "Writing to protected system directory is blocked"
  }

  return undefined
}

export function evaluate(
  targetPath: string,
  mode: "read" | "write",
  policy: PermissionPolicy.Settings["filesystem"],
): FilesystemEvaluation {
  const normalized = normalizeTarget(targetPath)

  for (const blocked of policy.blockedPaths) {
    if (matchesPathRule(normalized, blocked)) {
      return {
        effect: "deny",
        sensitive: false,
        reason: `Path matches blocked path rule '${blocked}'`,
      }
    }
  }

  if (mode === "write") {
    for (const ro of policy.readOnlyPaths) {
      if (matchesPathRule(normalized, ro)) {
        return {
          effect: "deny",
          sensitive: false,
          reason: `Path matches read-only rule '${ro}'`,
        }
      }
    }
  }

  for (const allowed of policy.allowedPaths) {
    if (matchesPathRule(normalized, allowed)) {
      return {
        effect: "allow",
        sensitive: false,
      }
    }
  }

  if (policy.protectSensitivePaths) {
    const sensitiveReason = isSensitivePath(normalized, mode)
    if (sensitiveReason) {
      return {
        effect: "deny",
        sensitive: true,
        reason: sensitiveReason,
      }
    }
  }

  return { sensitive: false }
}

