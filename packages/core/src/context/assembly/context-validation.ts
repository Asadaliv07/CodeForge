/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Context Validation
 *
 * Enforces security, budget boundaries, mandatory item invariants, and sanitization
 * verification on assembled context packages before delivery to sessions.
 */

import { isSensitiveFile } from "../directory-scanner.js"
import type { AssembledContextPackage } from "./types.js"

// Strict credential and secret patterns
const SECRET_VERIFICATION_PATTERNS = [
  /sk-[a-zA-Z0-9]{20,}/, // OpenAI keys
  /sk-ant-[a-zA-Z0-9_\-]{20,}/, // Anthropic keys
  /AKIA[0-9A-Z]{16}/, // AWS access keys
  /ghp_[a-zA-Z0-9]{20,}/, // GitHub tokens
  /glpat-[a-zA-Z0-9\-_]{20,}/, // GitLab tokens
  /bearer\s+[a-zA-Z0-9._\-~+/]+=*/i, // Bearer tokens
  /-----BEGIN\s+[A-Z ]*PRIVATE\s+KEY-----/, // Private keys
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/, // JWT headers
  /https?:\/\/[^/\s:@]+:[^/\s:@]+@/, // Basic-auth credentials in URLs
]

export interface ValidationReport {
  readonly isValid: boolean
  readonly errors: readonly string[]
  readonly warnings: readonly string[]
}

/**
 * Validates an assembled context package against security, budget, and structural rules.
 */
export function validateContextPackage(pkg: AssembledContextPackage): ValidationReport {
  const errors: string[] = []
  const warnings: string[] = []

  // 1. Budget integrity check
  // Package tokens should not exceed maxContextTokens unless mandatory items alone exceeded it
  if (pkg.totalEstimatedTokens > pkg.budget.maxContextTokens) {
    if (pkg.budget.allocatedMandatoryTokens > pkg.budget.maxContextTokens) {
      warnings.push(
        `Assembled tokens (${pkg.totalEstimatedTokens}) exceeded budget limit (${pkg.budget.maxContextTokens}) because mandatory instructions alone consume ${pkg.budget.allocatedMandatoryTokens} tokens.`,
      )
    } else {
      errors.push(
        `Budget violation: Total tokens (${pkg.totalEstimatedTokens}) strictly exceeded context ceiling (${pkg.budget.maxContextTokens}).`,
      )
    }
  }

  // 2. Mandatory items check
  const missingMandatory = pkg.itemsIncluded.filter((item) => item.isMandatory).length
  if (missingMandatory === 0) {
    warnings.push("No mandatory instruction or user task items were included in package.")
  }

  // 3. Sensitive file exclusion & path traversal check
  for (const item of pkg.itemsIncluded) {
    if (item.sourcePath) {
      if (isSensitiveFile(item.sourcePath)) {
        errors.push(`Security violation: Sensitive file '${item.sourcePath}' was included in context package!`)
      }
      if (item.sourcePath.includes("../") || item.sourcePath.includes("..\\")) {
        errors.push(`Security violation: Path traversal sequence detected in source path '${item.sourcePath}'!`)
      }
    }
  }

  // 4. Secret pattern leak check in formatted text
  for (const pattern of SECRET_VERIFICATION_PATTERNS) {
    if (pattern.test(pkg.formattedContext)) {
      errors.push("Security violation: Potential unredacted credential or API token detected in formatted context.")
      break
    }
  }

  // 5. Check for empty formatted context
  if (pkg.formattedContext.trim().length === 0) {
    errors.push("Assembled context text is empty.")
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  }
}
