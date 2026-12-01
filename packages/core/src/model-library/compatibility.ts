import os from "node:os"
import type { CompatibilityTier, HardwareCompatibilityReport } from "@opencode/schema/model-library"
import { estimateModelMemory } from "../local-models/runtime/memory.js"

export class ModelCompatibilityService {
  /**
   * Evaluates hardware and resource compatibility for a model with given file size and parameter profile.
   */
  evaluateCompatibility(
    fileSizeBytes: number,
    parameterCount: string = "7B",
    contextLength: number = 4096,
  ): HardwareCompatibilityReport {
    const totalMemoryBytes = os.totalmem()
    const freeMemoryBytes = os.freemem()

    // Determine GPU acceleration backend
    let gpuBackend: "metal" | "cuda" | "cpu" = "cpu"
    if (process.platform === "darwin" && process.arch === "arm64") {
      gpuBackend = "metal"
    } else if (process.env.CUDA_VISIBLE_DEVICES || process.env.CUDA_PATH) {
      gpuBackend = "cuda"
    }

    const estimate = estimateModelMemory(
      {
        fileSizeBytes,
        contextLength,
        parameterCount,
        gpuBackend,
      },
      {
        totalMemoryBytes,
        freeMemoryBytes,
      },
    )

    let tier: CompatibilityTier = "likely_compatible"
    let warning = estimate.warning

    if (!estimate.isSafeToLoad) {
      tier = "insufficient_resources"
      warning = warning || "Model memory requirement exceeds safe allocation limit."
    } else if (estimate.totalEstimatedBytes > estimate.safeAllocationLimitBytes * 0.85) {
      tier = "potentially_compatible"
      warning = warning
        ? `${warning} Estimated memory is close to safe headroom limit.`
        : "Estimated memory is close to the recommended allocation headroom."
    }

    return {
      tier,
      estimatedWeightsBytes: estimate.weightsBytes,
      estimatedKvCacheBytes: estimate.kvCacheBytes,
      estimatedActivationBytes: estimate.activationOverheadBytes,
      totalEstimatedBytes: estimate.totalEstimatedBytes,
      safeAllocationLimitBytes: estimate.safeAllocationLimitBytes,
      hostTotalMemoryBytes: totalMemoryBytes,
      hostFreeMemoryBytes: freeMemoryBytes,
      gpuBackend,
      isSafeToLoad: estimate.isSafeToLoad,
      warning,
      rejectionReason: estimate.rejectionReason,
    }
  }
}
