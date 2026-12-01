export * as NetworkGuard from "./network-guard.js"

import type { PermissionPolicy } from "./policy.js"
import { Wildcard } from "../util/wildcard.js"

export interface NetworkEvaluation {
  readonly effect?: "allow" | "deny"
  readonly hostname: string
  readonly isPrivate: boolean
  readonly reason?: string
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (lower === "localhost" || lower.endsWith(".localhost") || lower === "::1" || lower === "0.0.0.0") {
    return true
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower)
  if (ipv4) {
    const a = Number(ipv4[1])
    const b = Number(ipv4[2])
    if (a === 127) return true
    if (a === 10) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
  }
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) return true
  return false
}

function matchesDomain(hostname: string, pattern: string): boolean {
  const normalizedHost = hostname.toLowerCase()
  const normalizedPattern = pattern.trim().toLowerCase()
  if (!normalizedPattern) return false
  if (normalizedHost === normalizedPattern) return true
  if (normalizedPattern.startsWith("*.")) {
    const suffix = normalizedPattern.slice(1)
    return normalizedHost.endsWith(suffix) || normalizedHost === normalizedPattern.slice(2)
  }
  return Wildcard.match(normalizedHost, normalizedPattern)
}

export function evaluate(rawUrl: string, policy: PermissionPolicy.Settings["network"]): NetworkEvaluation {
  let hostname = ""
  try {
    hostname = new URL(rawUrl).hostname
  } catch {
    return {
      effect: "deny",
      hostname: rawUrl,
      isPrivate: false,
      reason: "Invalid URL format",
    }
  }

  const isPrivate = isPrivateOrLocalHostname(hostname)

  for (const blocked of policy.blockedDomains) {
    if (matchesDomain(hostname, blocked)) {
      return {
        effect: "deny",
        hostname,
        isPrivate,
        reason: `Domain '${hostname}' matches blocked domain '${blocked}'`,
      }
    }
  }

  for (const allowed of policy.allowedDomains) {
    if (matchesDomain(hostname, allowed)) {
      return {
        effect: "allow",
        hostname,
        isPrivate,
      }
    }
  }

  if (policy.blockPrivateNetworks && isPrivate) {
    return {
      effect: "deny",
      hostname,
      isPrivate,
      reason: `Private/local network host '${hostname}' is blocked by SSRF policy`,
    }
  }

  return {
    hostname,
    isPrivate,
  }
}

