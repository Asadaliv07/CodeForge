import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import crypto from "node:crypto"
import {
  ModelIntegrityService,
  ModelStorageService,
  ModelDownloadService,
  isPrivateOrReservedHost,
} from "../../src/model-library/index.js"

describe("Milestone 6.2: Model Integrity & Security Verification", () => {
  let tmpDir: string
  let outsideDir: string
  let integrity: ModelIntegrityService
  let storage: ModelStorageService
  let testFilePath: string
  const sampleData = Buffer.from("GGUF mock binary header and model weights for openforge test", "utf8")
  const expectedHash = crypto.createHash("sha256").update(sampleData).digest("hex")

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-integrity-test-"))
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "openforge-outside-test-"))
    storage = new ModelStorageService()
    storage.setStorageDirectory(tmpDir)
    integrity = new ModelIntegrityService()

    testFilePath = path.join(tmpDir, "test-model.gguf")
    fs.writeFileSync(testFilePath, sampleData)
  })

  afterAll(() => {
    if (fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
    if (fs.existsSync(outsideDir)) {
      fs.rmSync(outsideDir, { recursive: true, force: true })
    }
  })

  describe("Cryptographic SHA-256 and File Verification", () => {
    it("computes accurate SHA-256 checksum via streaming buffer", async () => {
      const computed = await integrity.computeFileSha256(testFilePath)
      expect(computed).toBe(expectedHash)
    })

    it("verifies file successfully when size and hash match", async () => {
      const result = await integrity.verifyFile(testFilePath, sampleData.length, expectedHash)
      expect(result.valid).toBe(true)
      expect(result.actualSha256).toBe(expectedHash)
      expect(result.sizeBytes).toBe(sampleData.length)
      expect(result.error).toBeUndefined()
    })

    it("detects and flags file size mismatch", async () => {
      const wrongSize = sampleData.length + 1024
      const result = await integrity.verifyFile(testFilePath, wrongSize, expectedHash)
      expect(result.valid).toBe(false)
      expect(result.error).toContain("File size mismatch")
    })

    it("detects and flags cryptographic SHA-256 mismatch", async () => {
      const wrongHash = "0000000000000000000000000000000000000000000000000000000000000000"
      const result = await integrity.verifyFile(testFilePath, sampleData.length, wrongHash)
      expect(result.valid).toBe(false)
      expect(result.error).toContain("Cryptographic SHA-256 mismatch")
      expect(result.actualSha256).toBe(expectedHash)
    })

    it("reports invalid when file does not exist", async () => {
      const nonExistent = path.join(tmpDir, "does-not-exist.gguf")
      const result = await integrity.verifyFile(nonExistent, 100)
      expect(result.valid).toBe(false)
      expect(result.error).toContain("File does not exist")
    })
  })

  describe("SSRF Target and Download URL Validation", () => {
    it("allows legitimate public HTTPS download URLs", () => {
      const validUrls = [
        "https://huggingface.co/Qwen/Qwen2.5-Coder-7B-Instruct-GGUF/resolve/main/qwen2.5-coder-7b-instruct-q4_k_m.gguf",
        "https://cdn-lfs.huggingface.co/repos/12/34/model.gguf?download=true",
        "https://github.com/ggerganov/llama.cpp/releases/download/b3000/model.gguf",
      ]

      for (const url of validUrls) {
        const check = integrity.validateDownloadUrl(url)
        expect(check.valid).toBe(true)
        expect(check.normalizedUrl).toBeDefined()
      }
    })

    it("blocks cloud metadata service endpoints (AWS, GCP, Azure)", () => {
      const metadataUrls = [
        "http://169.254.169.254/latest/meta-data/",
        "http://169.254.169.254/computeMetadata/v1/",
        "http://metadata.google.internal/computeMetadata/v1/instance",
        "http://0.0.0.0:8000/model.gguf",
      ]

      for (const url of metadataUrls) {
        const check = integrity.validateDownloadUrl(url)
        expect(check.valid).toBe(false)
        expect(check.error).toContain("blocked for SSRF security")
      }
    })

    it("blocks credential smuggling in URLs", () => {
      const credentialsUrl = "https://admin:supersecret@huggingface.co/model.gguf"
      const check = integrity.validateDownloadUrl(credentialsUrl)
      expect(check.valid).toBe(false)
      expect(check.error).toContain("Smuggling attempt")
    })

    it("blocks non-HTTP protocols (file, ftp, gopher)", () => {
      const forbiddenProtocols = [
        "file:///etc/passwd",
        "ftp://example.com/model.gguf",
        "gopher://evil.com/1",
      ]

      for (const url of forbiddenProtocols) {
        const check = integrity.validateDownloadUrl(url)
        expect(check.valid).toBe(false)
        expect(check.error).toContain("Invalid URL protocol")
      }
    })
  })

  describe("Private, Reserved & Redirect SSRF Hardening", () => {
    it("identifies private RFC 1918, loopback, and link-local ranges", () => {
      expect(isPrivateOrReservedHost("127.0.0.1")).toBe(true)
      expect(isPrivateOrReservedHost("localhost")).toBe(true)
      expect(isPrivateOrReservedHost("my.localhost")).toBe(true)
      expect(isPrivateOrReservedHost("10.0.0.1")).toBe(true)
      expect(isPrivateOrReservedHost("10.255.255.255")).toBe(true)
      expect(isPrivateOrReservedHost("172.16.0.1")).toBe(true)
      expect(isPrivateOrReservedHost("172.31.255.254")).toBe(true)
      expect(isPrivateOrReservedHost("192.168.1.1")).toBe(true)
      expect(isPrivateOrReservedHost("169.254.1.1")).toBe(true)
      expect(isPrivateOrReservedHost("100.64.0.1")).toBe(true)
      expect(isPrivateOrReservedHost("::1")).toBe(true)
      expect(isPrivateOrReservedHost("::ffff:127.0.0.1")).toBe(true)
      expect(isPrivateOrReservedHost("::ffff:192.168.1.1")).toBe(true)
      expect(isPrivateOrReservedHost("fe80::1")).toBe(true)
      expect(isPrivateOrReservedHost("fc00::1")).toBe(true)
      expect(isPrivateOrReservedHost("2130706433")).toBe(true) // 127.0.0.1 in decimal

      // Public hosts should be false
      expect(isPrivateOrReservedHost("huggingface.co")).toBe(false)
      expect(isPrivateOrReservedHost("8.8.8.8")).toBe(false)
      expect(isPrivateOrReservedHost("1.1.1.1")).toBe(false)
    })

    it("strictly blocks redirects targeting private or reserved IP ranges", () => {
      const dangerousRedirects = [
        "http://127.0.0.1:8080/secret.txt",
        "http://localhost:11434/api/generate",
        "http://10.0.0.1/admin",
        "http://192.168.1.1/router",
        "http://172.20.0.5:9000/db",
        "http://[::1]:3000/internal",
        "http://[::ffff:127.0.0.1]:8080/",
        "http://169.254.169.254/latest/meta-data/",
      ]

      for (const target of dangerousRedirects) {
        const check = integrity.validateDownloadUrl(target, { isRedirect: true })
        expect(check.valid).toBe(false)
        expect(check.error).toBeDefined()
      }
    })
  })

  describe("Storage Sandbox, Traversal & Symlink Escape Prevention", () => {
    it("sanitizes dangerous characters, leading dots, and path traversal in filenames", () => {
      expect(storage.sanitizeFilename("../../etc/passwd")).toBe("passwd")
      expect(storage.sanitizeFilename("..")).toContain("model_")
      expect(storage.sanitizeFilename(".hidden.gguf")).toBe("hidden.gguf")
      expect(storage.sanitizeFilename("...model.gguf")).toBe("model.gguf")
      expect(storage.sanitizeFilename("model*file?.gguf")).toBe("model_file_.gguf")
      expect(storage.sanitizeFilename("model file with spaces.gguf")).toBe("model_file_with_spaces.gguf")
      expect(storage.sanitizeFilename("valid-model_v1.0.Q4_K_M.gguf")).toBe("valid-model_v1.0.Q4_K_M.gguf")
    })

    it("ensures resolved destination path stays strictly inside storage directory", () => {
      const resolved = storage.resolveDestinationPath("my-model.gguf")
      expect(resolved.startsWith(tmpDir)).toBe(true)
      expect(path.basename(resolved)).toBe("my-model.gguf")
    })

    it("refuses to delete files outside the storage directory", () => {
      const outsideFile = "/etc/passwd"
      expect(() => storage.deleteModelFile(outsideFile)).toThrow("Cannot delete file outside storage boundary")
    })

    it("detects and rejects symlink escape attempts", () => {
      const externalFile = path.join(outsideDir, "secret.txt")
      fs.writeFileSync(externalFile, "top secret data")

      // Create a rogue symlink inside storage directory pointing outside
      const symlinkPath = path.join(tmpDir, "rogue-link.gguf")
      try {
        fs.symlinkSync(externalFile, symlinkPath)
      } catch {
        // Skip if OS permission prevents symlink creation in unprivileged tests
        return
      }

      // Deleting through symlink must be blocked by storage boundary guard to prevent sandbox escapes
      expect(() => storage.deleteModelFile("rogue-link.gguf")).toThrow("outside storage boundary")
      expect(fs.existsSync(externalFile)).toBe(true) // Outside target preserved!
    })
  })

  describe("Malformed Download Manifest Recovery", () => {
    it("safely prunes corrupted, non-JSON or tampered manifests on startup without crashing", () => {
      const incompleteDir = storage.getIncompleteDirectory()

      // 1. Corrupt syntax manifest
      const corruptManifest = path.join(incompleteDir, "corrupt.json")
      fs.writeFileSync(corruptManifest, "{ invalid json syntax !!", "utf8")

      // 2. Tampered manifest with path traversal attempt
      const tamperedManifest = path.join(incompleteDir, "tampered.json")
      fs.writeFileSync(
        tamperedManifest,
        JSON.stringify({
          id: "tampered",
          filename: "evil.gguf",
          tempPath: "/etc/shadow",
          destinationPath: "/etc/shadow",
          downloadUrl: "http://169.254.169.254/evil",
        }),
        "utf8",
      )

      // Service startup should safely inspect, prune, and purge invalid manifests
      const dlService = new ModelDownloadService(storage, integrity)
      expect(dlService.listJobs().length).toBe(0)
      expect(fs.existsSync(corruptManifest)).toBe(false)
      expect(fs.existsSync(tamperedManifest)).toBe(false)
    })
  })
})
