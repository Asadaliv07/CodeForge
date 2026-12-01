import { describe, expect, it } from "bun:test"
import { ModelCompatibilityService } from "../../src/model-library/index.js"

describe("Milestone 6.2: Model Compatibility & Hardware Estimation", () => {
  const service = new ModelCompatibilityService()

  it("reports host memory and GPU acceleration environment", () => {
    const report = service.evaluateCompatibility(4_000_000_000, "7B", 4096)

    expect(report.hostTotalMemoryBytes).toBeGreaterThan(0)
    expect(report.hostFreeMemoryBytes).toBeGreaterThan(0)
    expect(["metal", "cuda", "cpu"]).toContain(report.gpuBackend)
    expect(report.safeAllocationLimitBytes).toBeGreaterThan(0)
  })

  it("calculates accurate memory breakdown for standard 7B model at 4K context", () => {
    const fileSize = 4_500_000_000 // 4.5 GB
    const report = service.evaluateCompatibility(fileSize, "7B", 4096)

    // 5% overhead added to weights in memory estimation
    expect(report.estimatedWeightsBytes).toBe(Math.round(fileSize * 1.05))
    expect(report.estimatedKvCacheBytes).toBeGreaterThan(0)
    expect(report.estimatedActivationBytes).toBeGreaterThan(0)
    expect(report.totalEstimatedBytes).toBe(
      report.estimatedWeightsBytes + report.estimatedKvCacheBytes + report.estimatedActivationBytes,
    )
  })

  it("scales KV cache memory with larger context lengths", () => {
    const fileSize = 4_500_000_000
    const report4k = service.evaluateCompatibility(fileSize, "7B", 4096)
    const report16k = service.evaluateCompatibility(fileSize, "7B", 16384)
    const report32k = service.evaluateCompatibility(fileSize, "7B", 32768)

    expect(report16k.estimatedKvCacheBytes).toBeGreaterThan(report4k.estimatedKvCacheBytes)
    expect(report32k.estimatedKvCacheBytes).toBeGreaterThan(report16k.estimatedKvCacheBytes)
  })

  it("classifies small models as likely compatible when well within headroom", () => {
    // 1.5 GB model (e.g. 1.5B or 3B Q4)
    const report = service.evaluateCompatibility(1_500_000_000, "1.5B", 2048)

    if (report.hostTotalMemoryBytes >= 8_000_000_000) {
      expect(report.tier).toBe("likely_compatible")
      expect(report.isSafeToLoad).toBe(true)
    }
  })

  it("classifies gigantic models as insufficient resources when exceeding host limit", () => {
    // 70B model ~ 45 GB weights
    const fileSize = 45_000_000_000
    const report = service.evaluateCompatibility(fileSize, "70B", 8192)

    if (report.hostTotalMemoryBytes < 64_000_000_000) {
      expect(report.tier).toBe("insufficient_resources")
      expect(report.isSafeToLoad).toBe(false)
      expect(report.warning).toBeDefined()
    }
  })
})
