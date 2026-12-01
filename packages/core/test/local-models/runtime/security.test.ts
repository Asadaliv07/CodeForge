import { describe, expect, it } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import {
  allocateLoopbackPort,
  generateBearerToken,
  validateCanonicalModelPath,
} from "../../../src/local-models/runtime/security.js"

describe("Local Runtime Security & Isolation", () => {
  it("allocates an unprivileged dynamic loopback port", async () => {
    const port1 = await allocateLoopbackPort()
    const port2 = await allocateLoopbackPort()

    expect(port1).toBeGreaterThan(1024)
    expect(port2).toBeGreaterThan(1024)
    expect(port1).toBeLessThan(65536)
  })

  it("generates 32-byte cryptographically secure hex bearer token", () => {
    const token1 = generateBearerToken()
    const token2 = generateBearerToken()

    expect(token1.length).toBe(64) // 32 bytes in hex = 64 chars
    expect(token2.length).toBe(64)
    expect(token1).not.toBe(token2)
    expect(/^[0-9a-f]{64}$/.test(token1)).toBe(true)
  })

  it("validates and canonicalizes valid model paths", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-sec-test-"))
    const testFile = path.join(tmpDir, "valid-model.gguf")
    fs.writeFileSync(testFile, Buffer.from("test-gguf"))

    try {
      const result = validateCanonicalModelPath(testFile)
      expect(result.canonicalPath).toBe(fs.realpathSync(testFile))
      expect(result.fileSizeBytes).toBe(9)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("rejects non-existent file path", () => {
    expect(() => validateCanonicalModelPath("/path/to/nonexistent/model.gguf")).toThrow(
      /Model file does not exist on disk/,
    )
  })

  it("rejects non-gguf file extension", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-sec-test-"))
    const testFile = path.join(tmpDir, "not-a-model.txt")
    fs.writeFileSync(testFile, Buffer.from("not-gguf"))

    try {
      expect(() => validateCanonicalModelPath(testFile)).toThrow(/must have \.gguf extension/)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("rejects directories as model paths", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-sec-test-"))
    try {
      expect(() => validateCanonicalModelPath(tmpDir)).toThrow()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
