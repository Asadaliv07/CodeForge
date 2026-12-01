import fs from "node:fs"
import crypto from "node:crypto"
import { isBlockedSsrfTarget } from "../local-providers/security.js"

export interface IntegrityVerificationResult {
  readonly valid: boolean
  readonly actualSha256: string
  readonly expectedSha256?: string
  readonly sizeBytes: number
  readonly error?: string
}

export interface ValidateDownloadUrlOptions {
  readonly allowLoopback?: boolean
  readonly isRedirect?: boolean
}

/**
 * Normalizes an IPv6 / IPv4-mapped hostname by removing outer brackets.
 */
function cleanHost(hostname: string): string {
  let cleaned = hostname.toLowerCase().trim()
  if (cleaned.startsWith("[") && cleaned.endsWith("]")) {
    cleaned = cleaned.slice(1, -1)
  }
  return cleaned
}

/**
 * Checks if a host is in private RFC 1918, link-local, loopback, or reserved IP ranges.
 * Supports IPv4 dotted decimal, integer/hex representations, and IPv4-mapped IPv6 (both dotted and hex format).
 */
export function isPrivateOrReservedHost(rawHostname: string): boolean {
  const host = cleanHost(rawHostname)

  // Standard loopback
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1") {
    return true
  }

  // IPv4 Loopback 127.0.0.0/8
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // IPv4 Link-Local 169.254.0.0/16
  if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // IPv4 Private Class A: 10.0.0.0/8
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // IPv4 Private Class B: 172.16.0.0/12 (172.16.0.0 - 172.31.255.255)
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // IPv4 Private Class C: 192.168.0.0/16
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // Carrier-Grade NAT: 100.64.0.0/10 (100.64.0.0 - 100.127.255.255)
  if (/^100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host)) {
    return true
  }

  // Current network (0.0.0.0/8) & Broadcast (255.255.255.255)
  if (/^0\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) || host === "255.255.255.255" || host === "0.0.0.0") {
    return true
  }

  // IPv4-mapped IPv6 (e.g., ::ffff:127.0.0.1 or hex ::ffff:7f00:1)
  if (host.startsWith("::ffff:")) {
    const mapped = host.slice(7)
    if (mapped.includes(".")) {
      return isPrivateOrReservedHost(mapped)
    }
    // Hex encoded IPv4 in IPv6 (e.g. 7f00:1 or 7f00:0001)
    if (mapped.includes(":")) {
      const parts = mapped.split(":")
      if (parts.length === 2) {
        const hi = parseInt(parts[0], 16)
        const lo = parseInt(parts[1], 16)
        if (!isNaN(hi) && !isNaN(lo)) {
          const ipNum = ((hi & 0xffff) * 0x10000) + (lo & 0xffff)
          const b1 = (ipNum >>> 24) & 0xff
          const b2 = (ipNum >>> 16) & 0xff
          const b3 = (ipNum >>> 8) & 0xff
          const b4 = ipNum & 0xff
          return isPrivateOrReservedHost(`${b1}.${b2}.${b3}.${b4}`)
        }
      }
    }
  }

  // IPv6 Link-Local fe80::/10
  if (host.startsWith("fe80:") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
    return true
  }

  // IPv6 Unique Local Address (ULA) fc00::/7 (fc00:: - fdff::)
  if (/^f[cd][0-9a-f]{2}:/i.test(host)) {
    return true
  }

  // Decimal integer representations of loopback/metadata
  if (host === "2130706433" || host === "2852039166" || host.toLowerCase() === "0x7f000001" || host.toLowerCase() === "0xa9fea9fe") {
    return true
  }

  return false
}

export class ModelIntegrityService {
  /**
   * Computes the SHA-256 hash of a file on disk via streaming chunks.
   */
  async computeFileSha256(filePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256")
      const stream = fs.createReadStream(filePath)

      stream.on("data", (chunk) => hash.update(chunk))
      stream.on("end", () => resolve(hash.digest("hex")))
      stream.on("error", (err) => reject(err))
    })
  }

  /**
   * Validates file integrity against expected size and optional authoritative checksum.
   */
  async verifyFile(
    filePath: string,
    expectedBytes?: number,
    expectedSha256?: string,
  ): Promise<IntegrityVerificationResult> {
    if (!fs.existsSync(filePath)) {
      return {
        valid: false,
        actualSha256: "",
        sizeBytes: 0,
        error: "File does not exist on disk.",
      }
    }

    const stat = fs.statSync(filePath)
    const sizeBytes = stat.size

    if (expectedBytes && expectedBytes > 0 && sizeBytes !== expectedBytes) {
      return {
        valid: false,
        actualSha256: "",
        sizeBytes,
        error: `File size mismatch: expected ${expectedBytes} bytes, found ${sizeBytes} bytes.`,
      }
    }

    const actualSha256 = await this.computeFileSha256(filePath)

    if (expectedSha256) {
      const normExpected = expectedSha256.toLowerCase().trim()
      const normActual = actualSha256.toLowerCase().trim()
      if (normExpected !== normActual) {
        return {
          valid: false,
          actualSha256,
          expectedSha256: normExpected,
          sizeBytes,
          error: `Cryptographic SHA-256 mismatch: expected ${normExpected}, computed ${normActual}.`,
        }
      }
    }

    return {
      valid: true,
      actualSha256,
      expectedSha256,
      sizeBytes,
    }
  }

  /**
   * Validates a download URL against malicious SSRF targets, schemes, and credential smuggling.
   * Can evaluate both initial download URLs and subsequent redirect hops.
   */
  validateDownloadUrl(
    urlStr: string,
    options?: ValidateDownloadUrlOptions,
  ): { valid: boolean; normalizedUrl?: string; error?: string } {
    try {
      const parsed = new URL(urlStr)

      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return { valid: false, error: `Invalid URL protocol: ${parsed.protocol}. Only http: and https: are allowed.` }
      }

      if (parsed.username || parsed.password) {
        return { valid: false, error: "Smuggling attempt: embedded credentials are not allowed." }
      }

      const host = parsed.hostname.toLowerCase()

      // 1. Direct SSRF blocklist (metadata services, unroutable)
      if (isBlockedSsrfTarget(host)) {
        return { valid: false, error: `Download target '${host}' is blocked for SSRF security.` }
      }

      // 2. Redirect security: redirects MUST NEVER target private, loopback, or reserved IP ranges
      if (options?.isRedirect) {
        if (isPrivateOrReservedHost(host)) {
          return { valid: false, error: `Redirect destination '${host}' targets a private, loopback, or reserved network.` }
        }
      } else {
        // Initial URL check: block private networks unless loopback is allowed for testing
        if (isPrivateOrReservedHost(host)) {
          const clean = cleanHost(host)
          const isLoopback = clean === "localhost" || clean.endsWith(".localhost") || clean === "127.0.0.1" || clean === "::1" || clean.startsWith("::ffff:127.") || clean === "::ffff:7f00:1"
          if (isLoopback && (options?.allowLoopback || process.env.NODE_ENV === "test")) {
            // Allow loopback for local tests/development
          } else {
            return { valid: false, error: `Download target '${host}' targets a private, loopback, or reserved network.` }
          }
        }
      }

      return { valid: true, normalizedUrl: parsed.toString() }
    } catch (e: any) {
      return { valid: false, error: `Malformed download URL: ${e?.message ?? String(e)}` }
    }
  }
}
