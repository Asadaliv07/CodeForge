import os from "node:os"
import { execSync } from "node:child_process"
import { type HardwareInfo, type GpuBackend } from "./types.js"

export function detectHardware(): HardwareInfo {
  const platform = os.platform()
  const arch = os.arch()
  const cpuCores = os.cpus().length
  const totalMemoryBytes = os.totalmem()
  const freeMemoryBytes = os.freemem()

  let gpuBackend: GpuBackend = "cpu"
  let gpuDeviceName: string | undefined
  let gpuVramBytes: number | undefined
  let warning: string | undefined

  if (platform === "darwin") {
    if (arch === "arm64") {
      gpuBackend = "metal"
      gpuDeviceName = "Apple Silicon (Metal Unified Memory)"
      gpuVramBytes = totalMemoryBytes // Unified memory architecture
    } else {
      gpuBackend = "cpu"
      warning = "macOS x86_64 detected. Metal acceleration is limited; running with CPU fallback."
    }
  } else if (platform === "win32") {
    try {
      const output = execSync("nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits", {
        encoding: "utf-8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      if (output.length > 0) {
        const parts = output.split(",")
        gpuDeviceName = parts[0]?.trim()
        const vramMb = Number(parts[1]?.trim())
        if (Number.isFinite(vramMb) && vramMb > 0) {
          gpuVramBytes = vramMb * 1024 * 1024
        }
        gpuBackend = "cuda"
      }
    } catch {
      gpuBackend = "cpu"
      warning = "No NVIDIA GPU detected or nvidia-smi unavailable. Running with CPU baseline."
    }
  } else if (platform === "linux") {
    try {
      const output = execSync("nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits", {
        encoding: "utf-8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim()
      if (output.length > 0) {
        const parts = output.split(",")
        gpuDeviceName = parts[0]?.trim()
        const vramMb = Number(parts[1]?.trim())
        if (Number.isFinite(vramMb) && vramMb > 0) {
          gpuVramBytes = vramMb * 1024 * 1024
        }
        gpuBackend = "cuda"
      }
    } catch {
      gpuBackend = "cpu"
      warning = "No NVIDIA GPU detected or nvidia-smi unavailable. Running with CPU baseline."
    }
  }

  return {
    platform,
    arch,
    cpuCores,
    totalMemoryBytes,
    freeMemoryBytes,
    gpuBackend,
    gpuDeviceName,
    gpuVramBytes,
    warning,
  }
}
