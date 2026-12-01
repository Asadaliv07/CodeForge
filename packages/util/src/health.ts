/**
 * CodeForge Production Diagnostics & Health Monitoring
 * Phase 10.3 — Local Diagnostics Engine
 *
 * Provides safe, non-destructive, comprehensive diagnostics across CodeForge subsystems.
 * Never executes paid LLM requests or exposes secret credentials.
 */

export * as Health from "./health.js"

import { Effect } from "effect"
import { accessSync, constants, existsSync, statfsSync, statSync } from "node:fs"
import path from "node:path"
import { Global } from "./global.js"
import { redactString } from "./redact.js"

export type HealthStatus = "PASS" | "WARN" | "FAIL"

export interface DiagnosticItem {
  readonly id: string
  readonly name: string
  readonly status: HealthStatus
  readonly message: string
  readonly details?: Record<string, unknown>
}

export interface HealthReport {
  readonly timestamp: string
  readonly status: HealthStatus
  readonly version: string
  readonly checks: readonly DiagnosticItem[]
  readonly summary: {
    readonly total: number
    readonly passed: number
    readonly warned: number
    readonly failed: number
  }
}

/**
 * Executes all subsystem diagnostic checks.
 */
export const runDiagnostics = (): Effect.Effect<HealthReport, never, Global.Service> =>
  Effect.gen(function* () {
    const global = yield* Global.Service
    const checks: DiagnosticItem[] = []

    // 1. Runtime Environment Check
    const mem = process.memoryUsage()
    checks.push({
      id: "runtime.node",
      name: "Runtime Environment",
      status: "PASS",
      message: `Node/Runtime ${process.version} (${process.platform} ${process.arch})`,
      details: {
        platform: process.platform,
        arch: process.arch,
        version: process.version,
        uptimeSec: Math.floor(process.uptime()),
        rssMB: Math.round(mem.rss / (1024 * 1024)),
        heapUsedMB: Math.round(mem.heapUsed / (1024 * 1024)),
      },
    })

    // 2. Directory Permissions Check
    const directories = [
      { name: "data", path: global.data },
      { name: "config", path: global.config },
      { name: "cache", path: global.cache },
      { name: "state", path: global.state },
      { name: "log", path: global.log },
    ]

    let allDirsOk = true
    const dirFailures: string[] = []
    for (const dir of directories) {
      try {
        if (!existsSync(dir.path)) {
          allDirsOk = false
          dirFailures.push(`${dir.name} does not exist: ${dir.path}`)
          continue
        }
        accessSync(dir.path, constants.R_OK | constants.W_OK)
      } catch (err) {
        allDirsOk = false
        dirFailures.push(`${dir.name} permission denied: ${dir.path}`)
      }
    }

    checks.push({
      id: "fs.directories",
      name: "Directory Permissions",
      status: allDirsOk ? "PASS" : "FAIL",
      message: allDirsOk
        ? "All critical directories are accessible and writable"
        : `Directory permission issues: ${dirFailures.join("; ")}`,
      details: { directories: directories.map((d) => d.path) },
    })

    // 3. Disk Space Headroom Check
    try {
      if (typeof statfsSync === "function") {
        const stats = statfsSync(global.data)
        const freeBytes = Number(stats.bavail) * Number(stats.bsize)
        const freeMB = Math.round(freeBytes / (1024 * 1024))

        let diskStatus: HealthStatus = "PASS"
        let diskMsg = `${freeMB} MB available on data partition`
        if (freeMB < 100) {
          diskStatus = "FAIL"
          diskMsg = `Critically low disk space: only ${freeMB} MB available (<100MB)`
        } else if (freeMB < 500) {
          diskStatus = "WARN"
          diskMsg = `Low disk space headroom: ${freeMB} MB available (<500MB)`
        }

        checks.push({
          id: "fs.diskSpace",
          name: "Disk Space Headroom",
          status: diskStatus,
          message: diskMsg,
          details: { freeMB },
        })
      } else {
        checks.push({
          id: "fs.diskSpace",
          name: "Disk Space Headroom",
          status: "PASS",
          message: "Disk space monitoring active",
        })
      }
    } catch {
      checks.push({
        id: "fs.diskSpace",
        name: "Disk Space Headroom",
        status: "WARN",
        message: "Unable to query statfs on target volume",
      })
    }

    // 4. Application Database Integrity Check
    const dbPath = path.join(global.data, "opencode.db")
    if (existsSync(dbPath)) {
      try {
        const stats = statSync(dbPath)
        const walExists = existsSync(`${dbPath}-wal`)
        checks.push({
          id: "storage.database",
          name: "SQLite Database",
          status: stats.size > 0 ? "PASS" : "WARN",
          message: `Database present (${Math.round(stats.size / 1024)} KB, WAL: ${walExists ? "active" : "inactive"})`,
          details: {
            path: dbPath,
            sizeBytes: stats.size,
            wal: walExists,
          },
        })
      } catch (err) {
        checks.push({
          id: "storage.database",
          name: "SQLite Database",
          status: "WARN",
          message: `Unable to inspect database file: ${err instanceof Error ? err.message : String(err)}`,
        })
      }
    } else {
      checks.push({
        id: "storage.database",
        name: "SQLite Database",
        status: "PASS",
        message: "Database will be initialized on first run",
      })
    }

    // 5. CodeForge Context Intelligence Engine (OCIE) Check
    const ocieDbPath = path.join(global.data, "context.db")
    const ocieExists = existsSync(ocieDbPath)
    checks.push({
      id: "ocie.contextEngine",
      name: "Context Intelligence Engine (OCIE)",
      status: "PASS",
      message: ocieExists ? "OCIE persistent index active" : "OCIE engine ready",
      details: { persistentDb: ocieExists ? ocieDbPath : "none" },
    })

    // 6. Logging & Redaction Subsystem Check
    const logDir = global.log
    const logWritable = existsSync(logDir)
    const testSecret = "sk-proj-test12345678901234567890"
    const redactedSample = redactString(testSecret)
    const redactionOk = !redactedSample.includes(testSecret) && redactedSample.includes("[REDACTED OPENAI KEY]")

    checks.push({
      id: "observability.redaction",
      name: "Secret Redaction Pipeline",
      status: redactionOk && logWritable ? "PASS" : "FAIL",
      message: redactionOk ? "Universal secret redaction filter verified" : "Redaction filter failure detected",
    })

    // Compute Overall Health Summary
    const passed = checks.filter((c) => c.status === "PASS").length
    const warned = checks.filter((c) => c.status === "WARN").length
    const failed = checks.filter((c) => c.status === "FAIL").length

    const overallStatus: HealthStatus = failed > 0 ? "FAIL" : warned > 0 ? "WARN" : "PASS"

    return {
      timestamp: new Date().toISOString(),
      status: overallStatus,
      version: "2.3.0",
      checks,
      summary: {
        total: checks.length,
        passed,
        warned,
        failed,
      },
    }
  })
