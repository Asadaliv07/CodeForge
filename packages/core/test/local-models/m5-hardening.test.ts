import { describe, expect, it } from "bun:test"
import { Effect, Layer } from "effect"
import fs from "node:fs"
import path from "node:path"
import { tmpdir } from "../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database.js"
import * as LocalModelRegistry from "../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../src/local-models/runtime/supervisor.js"
import { buildSanitizedEnvironment, ManagedInferenceProcess } from "../../src/local-models/runtime/process.js"
import { validateCanonicalModelPath, generateBearerToken } from "../../src/local-models/runtime/security.js"
import { detectHardware } from "../../src/local-models/runtime/hardware.js"

describe("Milestone 5: Production Hardening, Security & Stability", () => {
  describe("Phase 1: Security Audit & Process Isolation", () => {
    it("strips sensitive API keys and cloud credentials from child process environment", () => {
      const taintedEnv: NodeJS.ProcessEnv = {
        PATH: "/usr/bin:/usr/local/bin:/opt/homebrew/bin",
        HOME: "/Users/test",
        USER: "testuser",
        DYLD_LIBRARY_PATH: "/opt/homebrew/lib",
        CUDA_PATH: "/usr/local/cuda",
        // Tainted secret environment variables that MUST be stripped:
        OPENAI_API_KEY: "sk-proj-super-secret-key-12345",
        ANTHROPIC_API_KEY: "sk-ant-api03-very-secret-token",
        AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        GITHUB_TOKEN: "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
        DATABASE_PASSWORD: "super-secure-postgres-password",
        PRIVATE_SSH_KEY: "-----BEGIN RSA PRIVATE KEY-----...",
        SESSION_AUTH_SECRET: "jwt-signing-secret",
      }

      const sanitized = buildSanitizedEnvironment(taintedEnv)

      // 1. Verify safe system variables are preserved
      expect(sanitized.PATH).toBe("/usr/bin:/usr/local/bin:/opt/homebrew/bin")
      expect(sanitized.HOME).toBe("/Users/test")
      expect(sanitized.USER).toBe("testuser")
      expect(sanitized.DYLD_LIBRARY_PATH).toBe("/opt/homebrew/lib")
      expect(sanitized.CUDA_PATH).toBe("/usr/local/cuda")

      // 2. Verify all sensitive credentials were strictly stripped
      expect(sanitized.OPENAI_API_KEY).toBeUndefined()
      expect(sanitized.ANTHROPIC_API_KEY).toBeUndefined()
      expect(sanitized.AWS_SECRET_ACCESS_KEY).toBeUndefined()
      expect(sanitized.GITHUB_TOKEN).toBeUndefined()
      expect(sanitized.DATABASE_PASSWORD).toBeUndefined()
      expect(sanitized.PRIVATE_SSH_KEY).toBeUndefined()
      expect(sanitized.SESSION_AUTH_SECRET).toBeUndefined()
    })

    it("generates cryptographically unguessable 32-byte hex tokens", () => {
      const token1 = generateBearerToken()
      const token2 = generateBearerToken()

      expect(token1.length).toBe(64) // 32 bytes in hex = 64 characters
      expect(token2.length).toBe(64)
      expect(token1).not.toBe(token2)
      expect(/^[0-9a-f]{64}$/.test(token1)).toBe(true)
    })

    it("validates canonical model paths and strictly rejects directory traversal and invalid files", () => {
      expect(() => validateCanonicalModelPath("")).toThrow("Model file path cannot be empty")
      expect(() => validateCanonicalModelPath("   ")).toThrow("Model file path cannot be empty")
      expect(() => validateCanonicalModelPath("/non/existent/path/model.gguf")).toThrow("Model file does not exist")

      // Directory should be rejected
      expect(() => validateCanonicalModelPath(process.cwd())).toThrow()
    })
  })

  describe("Phase 2: Lifecycle Hardening & Mutex Concurrency", () => {
    it("handles detached process listener cleanup safely on stop", async () => {
      const proc = new ManagedInferenceProcess("/bin/echo", {
        modelPath: "/tmp/model.gguf",
        modelId: "test",
        port: 49999,
        apiKey: "test-token",
        contextLength: 4096,
        gpuLayers: 0,
        threads: 2,
        flashAttention: false,
        idleTimeoutMinutes: 5,
      })

      // Calling stop when process was never started should succeed cleanly without hanging
      await proc.stop(100)
      expect(proc.isRunning).toBe(false)
    })

    it("enforces pre-flight file integrity check and rejects truncated files under 1MB", async () => {
      await using tmp = await tmpdir()

      // Create a corrupted/truncated 100-byte GGUF file
      const corruptedPath = path.join(tmp.path, "truncated.gguf")
      fs.writeFileSync(corruptedPath, Buffer.alloc(100))

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
      const supLayer = supervisorLayer().pipe(Layer.provide(regLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service
        const supervisor = yield* LocalInferenceSupervisor

        const registered = yield* registry.register({
          name: "Truncated Model",
          filePath: corruptedPath,
          fileSizeBytes: 100,
          architecture: "llama",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 4096,
        })

        const result = yield* supervisor.loadModel(registered.id).pipe(Effect.flip)
        expect(result._tag).toBe("LocalRuntime.ModelLoadError")
        expect((result as any).reason).toBe("file_corrupted")
      })

      await Effect.runPromise(program.pipe(Effect.provide(Layer.merge(regLayer, supLayer)), Effect.scoped))
    })
  })

  describe("Phase 3: Hardware Telemetry & Resource Management", () => {
    it("detects system memory and hardware backend conservatively", () => {
      const hw = detectHardware()
      expect(hw.platform).toBeDefined()
      expect(hw.arch).toBeDefined()
      expect(hw.cpuCores).toBeGreaterThan(0)
      expect(hw.totalMemoryBytes).toBeGreaterThan(0)
      expect(hw.freeMemoryBytes).toBeGreaterThan(0)
      expect(["metal", "cuda", "cpu"]).toContain(hw.gpuBackend)
    })
  })
})
