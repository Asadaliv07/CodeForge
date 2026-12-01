import { describe, expect, it } from "bun:test"
import os from "node:os"
import { detectHardware } from "../../../src/local-models/runtime/hardware.js"

describe("Local Runtime Hardware Detection", () => {
  it("detects host CPU architecture and RAM capacity", () => {
    const hw = detectHardware()

    expect(hw.platform).toBe(os.platform())
    expect(hw.arch).toBe(os.arch())
    expect(hw.cpuCores).toBeGreaterThan(0)
    expect(hw.totalMemoryBytes).toBeGreaterThan(1024 * 1024 * 1024) // > 1 GB
    expect(hw.freeMemoryBytes).toBeGreaterThan(0)
  })

  it("identifies GPU backend truthfully without false claims", () => {
    const hw = detectHardware()

    expect(["metal", "cuda", "vulkan", "cpu"]).toContain(hw.gpuBackend)

    if (os.platform() === "darwin" && os.arch() === "arm64") {
      expect(hw.gpuBackend).toBe("metal")
      expect(hw.gpuDeviceName).toContain("Apple Silicon")
      expect(hw.gpuVramBytes).toBe(hw.totalMemoryBytes)
    }
  })
})
