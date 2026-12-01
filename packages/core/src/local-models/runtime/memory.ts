/**
 * Principled memory estimation and safety advisor for local GGUF models.
 * Accounts for model weights, parameter-scaled KV cache, runtime compute graph overhead,
 * and operating-system memory reservation.
 */

export interface MemoryEstimateInput {
  readonly fileSizeBytes: number
  readonly contextLength: number
  readonly parameterCount?: string
  readonly gpuBackend?: "metal" | "cuda" | "cpu"
}

export interface MemoryEstimate {
  readonly weightsBytes: number
  readonly kvCacheBytes: number
  readonly activationOverheadBytes: number
  readonly totalEstimatedBytes: number
  readonly safeAllocationLimitBytes: number
  readonly isSafeToLoad: boolean
  readonly warning?: string
  readonly rejectionReason?: string
}

/**
 * Calculates a conservative, grounded memory requirement estimate and verifies
 * whether the model can safely run on the host without triggering severe memory paging.
 */
export function estimateModelMemory(
  input: MemoryEstimateInput,
  hardware: { readonly totalMemoryBytes?: number; readonly freeMemoryBytes?: number },
): MemoryEstimate {
  // 1. Model weights footprint: file size on disk + ~5% tensor alignment and mmap descriptor overhead
  const weightsBytes = Math.ceil(input.fileSizeBytes * 1.05)

  // 2. KV cache footprint:
  // Key-Value cache in llama.cpp defaults to FP16. Bytes per token scale with model architecture:
  // - 1B-3B models: ~64 KB/token
  // - 7B-9B models: ~128 KB/token
  // - 14B-32B models: ~192 KB/token
  // - 70B+ models: ~320 KB/token
  let bytesPerToken = 131_072 // 128 KB default for 7B-9B models
  const paramUpper = (input.parameterCount ?? "").toUpperCase()
  if (paramUpper.includes("70B") || paramUpper.includes("65B")) {
    bytesPerToken = 327_680 // 320 KB
  } else if (paramUpper.includes("14B") || paramUpper.includes("32B") || paramUpper.includes("27B")) {
    bytesPerToken = 196_608 // 192 KB
  } else if (
    paramUpper.includes("1.5B") ||
    paramUpper.includes("3B") ||
    paramUpper.includes("2B") ||
    paramUpper.includes("0.5B")
  ) {
    bytesPerToken = 65_536 // 64 KB
  }

  const kvCacheBytes = input.contextLength * bytesPerToken

  // 3. Compute graph activations & runtime allocator overhead:
  // Bounded between 500 MB and 1.5 GB based on model weight size
  const activationOverheadBytes = Math.min(1_500_000_000, Math.max(500_000_000, Math.ceil(input.fileSizeBytes * 0.08)))

  const totalEstimatedBytes = weightsBytes + kvCacheBytes + activationOverheadBytes

  const totalMemory = hardware.totalMemoryBytes ?? 0

  // 4. Operating System and Desktop Application Memory Reservation:
  // Total physical RAM is NOT available memory. macOS, Electron, WindowServer, and active apps
  // require a minimum reserved buffer of 25% (or between 2.5 GB and 4.0 GB).
  const osReserveBytes = Math.min(4_000_000_000, Math.max(2_500_000_000, totalMemory * 0.25))
  const safeAllocationLimitBytes = Math.max(0, totalMemory - osReserveBytes)

  let isSafeToLoad = true
  let rejectionReason: string | undefined
  let warning: string | undefined

  if (totalMemory > 0) {
    if (totalEstimatedBytes > safeAllocationLimitBytes) {
      isSafeToLoad = false
      const estGb = (totalEstimatedBytes / 1024 ** 3).toFixed(1)
      const limitGb = (safeAllocationLimitBytes / 1024 ** 3).toFixed(1)
      const totalGb = (totalMemory / 1024 ** 3).toFixed(1)
      rejectionReason = `Estimated memory requirements (~${estGb} GB: weights ${(weightsBytes / 1024 ** 3).toFixed(1)} GB, KV-cache ${(kvCacheBytes / 1024 ** 3).toFixed(1)} GB) exceed safe allocation headroom (~${limitGb} GB) on this ${totalGb} GB system. Loading aborted to protect OS stability.`
    } else if (hardware.freeMemoryBytes && hardware.freeMemoryBytes < 1_200_000_000) {
      const freeMb = Math.round(hardware.freeMemoryBytes / 1024 ** 2)
      warning = `Host is currently under memory pressure (${freeMb} MB free). Loading may cause memory paging.`
    }
  }

  return {
    weightsBytes,
    kvCacheBytes,
    activationOverheadBytes,
    totalEstimatedBytes,
    safeAllocationLimitBytes,
    isSafeToLoad,
    warning,
    rejectionReason,
  }
}
