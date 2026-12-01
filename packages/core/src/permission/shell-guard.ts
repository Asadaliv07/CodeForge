export * as ShellGuard from "./shell-guard.js"

import type { PermissionPolicy } from "./policy.js"
import { Wildcard } from "../util/wildcard.js"

export interface ShellEvaluation {
  readonly risk: PermissionPolicy.RiskLevel
  readonly effect?: "allow" | "deny"
  readonly forceAsk: boolean
  readonly reason?: string
}

const CRITICAL_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+(\/|~\/?\s*$|\/\*)/, reason: "Destructive recursive delete on root or home directory" },
  { pattern: /\brm\s+-[a-zA-Z]*f[a-zA-Z]*r[a-zA-Z]*\s+(\/|~\/?\s*$|\/\*)/, reason: "Destructive recursive delete on root or home directory" },
  { pattern: /\bmkfs(\.\w+)?\b/, reason: "Filesystem formatting command (mkfs)" },
  { pattern: /\bdd\s+if=.*of=\/dev\//, reason: "Raw disk write via dd" },
  { pattern: /:\(\)\s*\{\s*:\|\:&\s*\};\s*:/, reason: "Fork bomb pattern detected" },
  { pattern: /\b(curl|wget)\b[^|]*\|\s*(sh|bash|zsh)\b/, reason: "Piping remote script directly into shell" },
  { pattern: /\b(shutdown|reboot|halt|poweroff)\b/, reason: "System power control command" },
  { pattern: /\bdiskutil\s+(eraseDisk|eraseVolume|partitionDisk)\b/, reason: "Destructive diskutil operation" },
]

const HIGH_RISK_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\bsudo\b/, reason: "Privilege escalation (sudo)" },
  { pattern: /\brm\s+-[a-zA-Z]*r/, reason: "Recursive deletion (rm -r)" },
  { pattern: /\bgit\s+push\s+.*(--force|-f)\b/, reason: "Force git push" },
  { pattern: /\bgit\s+reset\s+--hard\b/, reason: "Hard git reset" },
  { pattern: /\b(chmod|chown)\s+(-R\s+)?[0-7]{3,4}/, reason: "Permission or ownership change" },
  { pattern: /\b(kill\s+-9|killall|pkill)\b/, reason: "Process termination command" },
  { pattern: /\b(launchctl|systemctl|osascript)\b/, reason: "System service or automation command" },
]

const MODERATE_RISK_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\b(curl|wget|nc|ncat|ssh|scp|rsync)\b/, reason: "Network transfer or remote access command" },
  { pattern: /\b(npm\s+publish|pip\s+install|brew\s+install)\b/, reason: "Package installation or publishing" },
]

export function classifyCommand(command: string): { risk: PermissionPolicy.RiskLevel; reason?: string } {
  const trimmed = command.trim()
  for (const item of CRITICAL_PATTERNS) {
    if (item.pattern.test(trimmed)) return { risk: "critical", reason: item.reason }
  }
  for (const item of HIGH_RISK_PATTERNS) {
    if (item.pattern.test(trimmed)) return { risk: "high", reason: item.reason }
  }
  for (const item of MODERATE_RISK_PATTERNS) {
    if (item.pattern.test(trimmed)) return { risk: "moderate", reason: item.reason }
  }
  return { risk: "low" }
}

function matchesPattern(command: string, pattern: string): boolean {
  const trimmed = pattern.trim()
  if (!trimmed) return false
  if (Wildcard.match(command, trimmed)) return true
  return command.includes(trimmed)
}

export function evaluate(command: string, policy: PermissionPolicy.Settings["terminal"]): ShellEvaluation {
  const { risk, reason } = classifyCommand(command)

  for (const deny of policy.denyPatterns) {
    if (matchesPattern(command, deny)) {
      return {
        risk,
        effect: "deny",
        forceAsk: false,
        reason: `Command matched blocked pattern '${deny}'`,
      }
    }
  }

  if (policy.blockDangerous && risk === "critical") {
    return {
      risk,
      effect: "deny",
      forceAsk: false,
      reason: reason ?? "Critical-risk shell command blocked by policy",
    }
  }

  if (policy.requireApprovalForHighRisk && (risk === "high" || risk === "critical")) {
    return {
      risk,
      forceAsk: true,
      reason,
    }
  }

  for (const allow of policy.allowPatterns) {
    if (matchesPattern(command, allow)) {
      return {
        risk,
        effect: "allow",
        forceAsk: false,
      }
    }
  }

  return { risk, forceAsk: false, reason }
}

