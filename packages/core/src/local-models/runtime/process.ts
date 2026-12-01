import { spawn, type ChildProcess } from "node:child_process"
import { RUNTIME_CONFIG, redactSecret } from "./config.js"
import { type RuntimeProcessConfig } from "./types.js"
import { EngineLaunchError, RuntimeCrashError } from "./errors.js"

export interface ProcessLogLine {
  stream: "stdout" | "stderr"
  text: string
  timestamp: number
}

export interface ManagedProcessEvents {
  onExit?: (code: number | null, signal: NodeJS.Signals | null) => void
  onError?: (error: Error) => void
  onStdout?: (line: string) => void
  onStderr?: (line: string) => void
}

/**
 * Safely constructs a sanitized environment map for the inference engine,
 * explicitly stripping cloud credentials, API tokens, and secret keys.
 */
export function buildSanitizedEnvironment(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const allowedKeys = new Set([
    "PATH",
    "HOME",
    "TMPDIR",
    "TEMP",
    "TMP",
    "USER",
    "LOGNAME",
    "SHELL",
    // Dynamic library & loader paths
    "DYLD_LIBRARY_PATH",
    "DYLD_FALLBACK_LIBRARY_PATH",
    "LD_LIBRARY_PATH",
    // Hardware acceleration & GPU paths
    "CUDA_PATH",
    "CUDA_HOME",
    "CUDA_VISIBLE_DEVICES",
    "HIP_VISIBLE_DEVICES",
    "ROCM_PATH",
    "GGML_METAL_PATH_RESOURCES",
    // Windows system variables
    "SYSTEMROOT",
    "COMSPEC",
    "PATHEXT",
    "APPDATA",
    "LOCALAPPDATA",
    "USERPROFILE",
    "WINDIR",
  ])

  const sanitized: NodeJS.ProcessEnv = {}

  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue
    const upperKey = key.toUpperCase()

    // Explicitly reject any variable with credentials/keys
    if (/KEY|TOKEN|SECRET|AUTH|PASSWORD|CREDENTIAL|PRIVATE/i.test(upperKey)) {
      continue
    }

    if (allowedKeys.has(key) || allowedKeys.has(upperKey)) {
      sanitized[key] = value
    }
  }

  // Ensure library paths exist even if empty
  if (baseEnv.DYLD_LIBRARY_PATH) sanitized.DYLD_LIBRARY_PATH = baseEnv.DYLD_LIBRARY_PATH
  if (baseEnv.LD_LIBRARY_PATH) sanitized.LD_LIBRARY_PATH = baseEnv.LD_LIBRARY_PATH

  return sanitized
}

/**
 * Global registry of active managed inference processes to ensure reliable,
 * lifecycle-safe cleanup without hijacking or preventing Electron/Node termination.
 */
const activeInferenceProcesses = new Set<ChildProcess>()
let isGlobalExitHooked = false
const signalMap: Record<string, () => void> = {}

function registerActiveProcess(child: ChildProcess): void {
  activeInferenceProcesses.add(child)

  if (!isGlobalExitHooked) {
    isGlobalExitHooked = true

    // "exit" hook: Node is already terminating; kill any lingering children immediately.
    process.once("exit", () => {
      for (const proc of activeInferenceProcesses) {
        try {
          if (proc.exitCode === null) {
            proc.kill("SIGKILL")
          }
        } catch {
          // Ignored
        }
      }
      activeInferenceProcesses.clear()
    })

    // Signal hooks:
    // If SIGINT, SIGTERM, or SIGHUP is received, terminate all children,
    // detach our listeners, and re-raise the signal so the host runtime (Electron or Node)
    // executes its default exit sequence without being swallowed.
    const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"]
    for (const sig of signals) {
      const onSignal = () => {
        for (const proc of activeInferenceProcesses) {
          try {
            if (proc.exitCode === null) {
              proc.kill("SIGKILL")
            }
          } catch {
            // Ignored
          }
        }
        activeInferenceProcesses.clear()

        // Detach our listeners
        for (const s of signals) {
          if (signalMap[s]) {
            process.removeListener(s, signalMap[s])
          }
        }
        isGlobalExitHooked = false

        // Re-raise signal to allow default / Electron termination
        try {
          process.kill(process.pid, sig)
        } catch {
          process.exit(sig === "SIGINT" ? 130 : 143)
        }
      }
      signalMap[sig] = onSignal
      process.once(sig, onSignal)
    }
  }
}

function unregisterActiveProcess(child: ChildProcess | null): void {
  if (child) {
    activeInferenceProcesses.delete(child)
  }
}

/**
 * Supervised child process wrapper for llama-server.
 */
export class ManagedInferenceProcess {
  private process: ChildProcess | null = null
  private readonly config: RuntimeProcessConfig
  private readonly executablePath: string
  private readonly events: ManagedProcessEvents
  private readonly logBuffer: ProcessLogLine[] = []
  private isTerminating = false
  private exitCode: number | null = null
  private exitSignal: NodeJS.Signals | null = null

  constructor(executablePath: string, config: RuntimeProcessConfig, events: ManagedProcessEvents = {}) {
    this.executablePath = executablePath
    this.config = config
    this.events = events
  }

  get pid(): number | undefined {
    return this.process?.pid
  }

  get isRunning(): boolean {
    return this.process !== null && this.exitCode === null && this.exitSignal === null
  }

  get port(): number {
    return this.config.port
  }

  get apiKey(): string {
    return this.config.apiKey
  }

  get modelPath(): string {
    return this.config.modelPath
  }

  get modelId(): string {
    return this.config.modelId
  }

  /**
   * Builds the structured CLI arguments array for llama-server.
   */
  public buildArgs(): string[] {
    const args: string[] = [
      "-m",
      this.config.modelPath,
      "--host",
      RUNTIME_CONFIG.LOOPBACK_HOST,
      "--port",
      String(this.config.port),
      "--api-key",
      this.config.apiKey,
      "-c",
      String(this.config.contextLength),
      "-ngl",
      String(this.config.gpuLayers),
      "-t",
      String(this.config.threads),
      "-np",
      "1",
    ]

    if (this.config.flashAttention) {
      args.push("--flash-attn", "on")
    }

    return args
  }

  /**
   * Spawns the child process without shell interpolation.
   */
  public start(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.isRunning) {
        resolve()
        return
      }

      this.isTerminating = false
      this.exitCode = null
      this.exitSignal = null

      const args = this.buildArgs()

      try {
        this.process = spawn(this.executablePath, args, {
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          env: buildSanitizedEnvironment(process.env),
        })

        registerActiveProcess(this.process)
      } catch (err) {
        const error = new EngineLaunchError({
          message: `Failed to spawn llama-server: ${err instanceof Error ? err.message : String(err)}`,
          executablePath: this.executablePath,
        })
        reject(error)
        return
      }

      this.process.on("error", (err) => {
        this.appendLog("stderr", `Process spawn error: ${err.message}`)
        if (!this.isRunning) {
          reject(
            new EngineLaunchError({
              message: `Child process encountered error during spawn: ${err.message}`,
              executablePath: this.executablePath,
            }),
          )
        }
        this.events.onError?.(err)
      })

      this.process.stdout?.on("data", (chunk: Buffer) => {
        const text = redactSecret(chunk.toString("utf-8"), this.config.apiKey)
        this.appendLog("stdout", text)
        this.events.onStdout?.(text)
      })

      this.process.stderr?.on("data", (chunk: Buffer) => {
        const text = redactSecret(chunk.toString("utf-8"), this.config.apiKey)
        this.appendLog("stderr", text)
        this.events.onStderr?.(text)
      })

      this.process.on("exit", (code, signal) => {
        this.exitCode = code
        this.exitSignal = signal
        this.appendLog("stderr", `Process exited with code ${code}, signal ${signal}`)
        unregisterActiveProcess(this.process)

        if (!this.isTerminating && code !== 0) {
          this.events.onError?.(
            new RuntimeCrashError({
              message: `llama-server exited unexpectedly with code ${code ?? "null"} (${signal ?? "none"})`,
              exitCode: code ?? undefined,
              signal: signal ?? undefined,
              stderrTail: this.getStderrTail(15),
            }),
          )
        }

        this.events.onExit?.(code, signal)
      })

      // If process spawned successfully, resolve immediately (health check will verify server readiness)
      resolve()
    })
  }

  /**
   * Gracefully terminates the child process with SIGTERM, escalating to SIGKILL if necessary.
   */
  public async stop(timeoutMs: number = RUNTIME_CONFIG.SHUTDOWN_TIMEOUT_MS): Promise<void> {
    if (!this.process || this.exitCode !== null) {
      unregisterActiveProcess(this.process)
      this.process = null
      return
    }

    this.isTerminating = true

    return new Promise<void>((resolve) => {
      let forceKillTimer: NodeJS.Timeout | null = null

      const cleanup = () => {
        if (forceKillTimer) clearTimeout(forceKillTimer)
        unregisterActiveProcess(this.process)
        this.process = null
        resolve()
      }

      this.process?.once("exit", cleanup)

      try {
        this.process?.kill("SIGTERM")
      } catch {
        cleanup()
        return
      }

      forceKillTimer = setTimeout(() => {
        if (this.process && this.exitCode === null) {
          try {
            this.process.kill("SIGKILL")
          } catch {
            // Ignored
          }
        }
        cleanup()
      }, timeoutMs)
    })
  }

  /**
   * Appends line to bounded ring buffer with secret redaction.
   */
  private appendLog(stream: "stdout" | "stderr", rawText: string): void {
    const text = redactSecret(rawText, this.config.apiKey)
    const lines = text.split("\n").filter((l) => l.trim().length > 0)
    for (const line of lines) {
      this.logBuffer.push({ stream, text: line, timestamp: Date.now() })
      if (this.logBuffer.length > RUNTIME_CONFIG.LOG_BUFFER_MAX_LINES) {
        this.logBuffer.shift()
      }
    }
  }

  /**
   * Returns the tail of stderr logs for diagnostics.
   */
  public getStderrTail(maxLines: number = 20): string {
    return this.logBuffer
      .filter((l) => l.stream === "stderr")
      .slice(-maxLines)
      .map((l) => l.text)
      .join("\n")
  }

  /**
   * Returns all recent logs for diagnostics.
   */
  public getRecentLogs(): readonly ProcessLogLine[] {
    return [...this.logBuffer]
  }
}
