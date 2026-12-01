import net from "node:net"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { RUNTIME_CONFIG } from "./config.js"
import { PortCollisionError } from "./errors.js"

/**
 * Allocates an available dynamic loopback TCP port using ephemeral socket binding.
 */
export async function allocateLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()

    server.on("error", (err) => {
      reject(
        new PortCollisionError({
          message: `Failed to allocate dynamic port on ${RUNTIME_CONFIG.LOOPBACK_HOST}: ${err.message}`,
          port: 0,
        }),
      )
    })

    server.listen(0, RUNTIME_CONFIG.LOOPBACK_HOST, () => {
      const addr = server.address()
      if (!addr || typeof addr !== "object") {
        server.close()
        reject(
          new PortCollisionError({
            message: `Could not obtain socket address on ${RUNTIME_CONFIG.LOOPBACK_HOST}`,
            port: 0,
          }),
        )
        return
      }

      const port = addr.port
      server.close((closeErr) => {
        if (closeErr) {
          reject(
            new PortCollisionError({
              message: `Failed to release ephemeral port probe ${port}: ${closeErr.message}`,
              port,
            }),
          )
        } else {
          resolve(port)
        }
      })
    })
  })
}

/**
 * Generates an ephemeral cryptographically secure 32-byte hex token.
 */
export function generateBearerToken(): string {
  return crypto.randomBytes(32).toString("hex")
}

/**
 * Validates and canonicalizes a model file path to prevent directory traversal or invalid files.
 */
export function validateCanonicalModelPath(rawPath: string): { canonicalPath: string; fileSizeBytes: number } {
  if (!rawPath || typeof rawPath !== "string" || rawPath.trim().length === 0) {
    throw new Error(`Model file path cannot be empty`)
  }

  const resolved = path.resolve(rawPath.trim())
  if (!fs.existsSync(resolved)) {
    throw new Error(`Model file does not exist on disk: ${resolved}`)
  }

  let canonical: string
  try {
    canonical = fs.realpathSync(resolved)
  } catch (e) {
    throw new Error(`Failed to resolve canonical path: ${e instanceof Error ? e.message : String(e)}`)
  }

  const stats = fs.statSync(canonical)
  if (!stats.isFile()) {
    throw new Error(`Model path is not a regular file: ${canonical}`)
  }

  if (path.extname(canonical).toLowerCase() !== ".gguf") {
    throw new Error(`Model file must have .gguf extension: ${canonical}`)
  }

  return { canonicalPath: canonical, fileSizeBytes: stats.size }
}
