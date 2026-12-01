import http from "node:http"
import { RUNTIME_CONFIG } from "./config.js"
import { StartupTimeoutError } from "./errors.js"

export interface HealthCheckResult {
  healthy: boolean
  status?: string
  slotsIdle?: number
  slotsProcessing?: number
  errorMessage?: string
}

/**
 * Performs a single HTTP GET request to /health on loopback.
 */
export async function checkHealthOnce(
  port: number,
  apiKey: string,
  timeoutMs: number = 2000,
): Promise<HealthCheckResult> {
  return new Promise<HealthCheckResult>((resolve) => {
    const req = http.request(
      {
        hostname: RUNTIME_CONFIG.LOOPBACK_HOST,
        port,
        path: "/health",
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        timeout: timeoutMs,
      },
      (res) => {
        let rawData = ""
        res.on("data", (chunk) => {
          rawData += chunk
        })
        res.on("end", () => {
          if (res.statusCode === 200) {
            try {
              const parsed = JSON.parse(rawData)
              resolve({
                healthy: true,
                status: parsed.status,
                slotsIdle: parsed.slots_idle,
                slotsProcessing: parsed.slots_processing,
              })
            } catch {
              resolve({ healthy: true, status: "ok" })
            }
          } else {
            resolve({
              healthy: false,
              errorMessage: `HTTP ${res.statusCode}: ${rawData}`,
            })
          }
        })
      },
    )

    req.on("error", (err) => {
      resolve({ healthy: false, errorMessage: err.message })
    })

    req.on("timeout", () => {
      req.destroy()
      resolve({ healthy: false, errorMessage: "Health check timed out" })
    })

    req.end()
  })
}

/**
 * Polls /health repeatedly until the server is ready or timeoutMs expires.
 */
export async function pollHealthUntilReady(
  port: number,
  apiKey: string,
  timeoutMs: number = RUNTIME_CONFIG.STARTUP_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<boolean> {
  const startTime = Date.now()

  while (Date.now() - startTime < timeoutMs) {
    if (signal?.aborted) {
      throw new Error(`Health check aborted: ${signal.reason}`)
    }

    const result = await checkHealthOnce(port, apiKey, 1000)
    if (result.healthy) {
      return true
    }

    await new Promise((res) => setTimeout(res, RUNTIME_CONFIG.HEALTH_POLL_INTERVAL_MS))
  }

  throw new StartupTimeoutError({
    message: `llama-server failed to report healthy on port ${port} within ${timeoutMs}ms`,
    timeoutMs,
  })
}
