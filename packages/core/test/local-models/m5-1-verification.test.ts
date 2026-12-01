import { describe, expect, it } from "bun:test"
import { estimateModelMemory, type MemoryEstimateInput } from "../../src/local-models/runtime/memory.js"
import { detectHardware } from "../../src/local-models/runtime/hardware.js"

describe("Milestone 5.1: Hardening Verification & Memory Safety", () => {
  describe("Principled Memory Estimation & Bounds", () => {
    it("computes weights overhead at 5% above disk file size", () => {
      const input: MemoryEstimateInput = {
        fileSizeBytes: 4_000_000_000, // 4 GB
        contextLength: 4096,
        parameterCount: "7B",
      }
      const estimate = estimateModelMemory(input, {
        totalMemoryBytes: 16 * 1024 * 1024 * 1024,
        freeMemoryBytes: 8 * 1024 * 1024 * 1024,
      })

      // 4GB * 1.05 = 4.2GB = 4,200,000,000 bytes
      expect(estimate.weightsBytes).toBe(4_200_000_000)
    })

    it("scales KV cache bytes per token according to model parameter architecture", () => {
      // 1. 1.5B model: 64 KB/token
      const est1_5B = estimateModelMemory(
        { fileSizeBytes: 1_000_000_000, contextLength: 4096, parameterCount: "1.5B" },
        { totalMemoryBytes: 16 * 1024 * 1024 * 1024 },
      )
      expect(est1_5B.kvCacheBytes).toBe(4096 * 65_536) // 256 MB

      // 2. 7B-9B model: 128 KB/token
      const est7B = estimateModelMemory(
        { fileSizeBytes: 5_000_000_000, contextLength: 4096, parameterCount: "7B" },
        { totalMemoryBytes: 16 * 1024 * 1024 * 1024 },
      )
      expect(est7B.kvCacheBytes).toBe(4096 * 131_072) // 512 MB

      // 3. 14B model: 192 KB/token
      const est14B = estimateModelMemory(
        { fileSizeBytes: 9_000_000_000, contextLength: 4096, parameterCount: "14B" },
        { totalMemoryBytes: 32 * 1024 * 1024 * 1024 },
      )
      expect(est14B.kvCacheBytes).toBe(4096 * 196_608) // 768 MB

      // 4. 70B model: 320 KB/token
      const est70B = estimateModelMemory(
        { fileSizeBytes: 40_000_000_000, contextLength: 4096, parameterCount: "70B" },
        { totalMemoryBytes: 64 * 1024 * 1024 * 1024 },
      )
      expect(est70B.kvCacheBytes).toBe(4096 * 327_680) // 1.28 GB
    })

    it("verifies context length expansion impacts KV cache linearly", () => {
      const shortContext = estimateModelMemory(
        { fileSizeBytes: 5_000_000_000, contextLength: 4096, parameterCount: "9B" },
        { totalMemoryBytes: 16 * 1024 * 1024 * 1024 },
      )
      const longContext = estimateModelMemory(
        { fileSizeBytes: 5_000_000_000, contextLength: 32768, parameterCount: "9B" },
        { totalMemoryBytes: 16 * 1024 * 1024 * 1024 },
      )

      expect(longContext.kvCacheBytes).toBe(shortContext.kvCacheBytes * 8)
    })

    it("clamps compute graph activation overhead between 500 MB and 1.5 GB", () => {
      // Very small file (e.g. 500 MB): 8% is 40 MB, clamped up to 500 MB
      const smallEst = estimateModelMemory(
        { fileSizeBytes: 500_000_000, contextLength: 2048, parameterCount: "0.5B" },
        { totalMemoryBytes: 16 * 1024 * 1024 * 1024 },
      )
      expect(smallEst.activationOverheadBytes).toBe(500_000_000)

      // Massive file (e.g. 45 GB): 8% is 3.6 GB, clamped down to 1.5 GB
      const largeEst = estimateModelMemory(
        { fileSizeBytes: 45_000_000_000, contextLength: 4096, parameterCount: "70B" },
        { totalMemoryBytes: 64 * 1024 * 1024 * 1024 },
      )
      expect(largeEst.activationOverheadBytes).toBe(1_500_000_000)
    })

    it("enforces safe OS memory reservation limits", () => {
      // 8 GB host: 25% is 2.0 GB -> clamped up to min 2.5 GB
      const host8Gb = 8 * 1024 * 1024 * 1024
      const est8 = estimateModelMemory(
        { fileSizeBytes: 3_000_000_000, contextLength: 2048, parameterCount: "3B" },
        { totalMemoryBytes: host8Gb },
      )
      expect(est8.safeAllocationLimitBytes).toBe(host8Gb - 2_500_000_000)

      // 64 GB host: 25% is 16 GB -> clamped down to max 4.0 GB
      const host64Gb = 64 * 1024 * 1024 * 1024
      const est64 = estimateModelMemory(
        { fileSizeBytes: 20_000_000_000, contextLength: 8192, parameterCount: "32B" },
        { totalMemoryBytes: host64Gb },
      )
      expect(est64.safeAllocationLimitBytes).toBe(host64Gb - 4_000_000_000)
    })

    it("accurately classifies safe vs unsafe models for host memory profile", () => {
      const host16Gb = 16 * 1024 * 1024 * 1024 // ~17.18 GB, headroom ~13.18 GB (or ~12.0 GB depending on binary vs decimal)

      // Safe model: 5.3 GB Qwen 9B with 4096 context
      const safeEst = estimateModelMemory(
        { fileSizeBytes: 5_300_000_000, contextLength: 4096, parameterCount: "9B" },
        { totalMemoryBytes: host16Gb, freeMemoryBytes: 6 * 1024 * 1024 * 1024 },
      )
      expect(safeEst.isSafeToLoad).toBe(true)
      expect(safeEst.rejectionReason).toBeUndefined()

      // Unsafe model: 14 GB model on 16 GB system
      const unsafeEst = estimateModelMemory(
        { fileSizeBytes: 14_000_000_000, contextLength: 8192, parameterCount: "14B" },
        { totalMemoryBytes: host16Gb, freeMemoryBytes: 4 * 1024 * 1024 * 1024 },
      )
      expect(unsafeEst.isSafeToLoad).toBe(false)
      expect(unsafeEst.rejectionReason).toBeDefined()
      expect(unsafeEst.rejectionReason).toContain("exceed safe allocation headroom")
    })

    it("warns when host system is experiencing severe memory pressure (< 1.2 GB free)", () => {
      const host16Gb = 16 * 1024 * 1024 * 1024
      const lowFreeMem = 800 * 1024 * 1024 // 800 MB free

      const est = estimateModelMemory(
        { fileSizeBytes: 3_000_000_000, contextLength: 2048, parameterCount: "3B" },
        { totalMemoryBytes: host16Gb, freeMemoryBytes: lowFreeMem },
      )

      expect(est.isSafeToLoad).toBe(true)
      expect(est.warning).toBeDefined()
      expect(est.warning).toContain("Host is currently under memory pressure")
    })
  })

  describe("Hardware Detection Verification", () => {
    it("detects system architecture, memory, and acceleration backend", async () => {
      const hw = await detectHardware()
      expect(hw.platform).toBe(process.platform)
      expect(hw.arch).toBe(process.arch)
      expect(hw.cpuCores).toBeGreaterThan(0)
      expect(hw.totalMemoryBytes).toBeGreaterThan(0)
      expect(hw.freeMemoryBytes).toBeGreaterThan(0)
      expect(["metal", "cuda", "cpu"]).toContain(hw.gpuBackend)
    })
  })
})
