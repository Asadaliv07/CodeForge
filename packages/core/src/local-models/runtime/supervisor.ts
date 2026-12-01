import { Context, Effect, Layer, Option, Semaphore } from "effect"
import os from "node:os"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Provider } from "../../provider.js"
import * as LocalModelRegistry from "../registry.js"
import { Service as LocalModelRegistryService, PROVIDER_ID, resolveEffectiveContextLength } from "../registry.js"
import { RUNTIME_CONFIG } from "./config.js"
import { detectHardware } from "./hardware.js"
import { discoverEngine, type DiscoveryOptions } from "./discovery.js"
import { allocateLoopbackPort, generateBearerToken, validateCanonicalModelPath } from "./security.js"
import { ManagedInferenceProcess } from "./process.js"
import { checkHealthOnce, pollHealthUntilReady } from "./health.js"
import { streamInference, generateText, type GenerationResult } from "./inference.js"
import { estimateModelMemory } from "./memory.js"
import {
  type RuntimeStatus,
  type RuntimeStatusReport,
  type InferenceRequest,
  type InferenceStreamEvent,
  type EngineDiscoveryResult,
  type HardwareInfo,
} from "./types.js"
import { EngineNotFoundError, ModelNotReadyError, ModelLoadError } from "./errors.js"

export interface ActiveEndpoint {
  readonly port: number
  readonly apiKey: string
  readonly modelId: string
  readonly modelPath: string
}

export interface LocalInferenceSupervisorInterface {
  readonly getStatusReport: () => Effect.Effect<RuntimeStatusReport>
  readonly getActiveEndpoint: () => Effect.Effect<ActiveEndpoint | undefined>
  readonly loadModel: (
    modelId: string,
  ) => Effect.Effect<RuntimeStatusReport & { readonly apiKey?: string }, ModelLoadError | EngineNotFoundError>
  readonly unloadModel: () => Effect.Effect<void>
  readonly infer: (request: InferenceRequest) => Effect.Effect<AsyncIterable<InferenceStreamEvent>, ModelNotReadyError>
  readonly generate: (request: InferenceRequest) => Effect.Effect<GenerationResult, ModelNotReadyError>
  readonly checkHealth: () => Effect.Effect<boolean>
  readonly shutdown: () => Effect.Effect<void>
  readonly subscribe?: (listener: () => void) => () => void
}

export class LocalInferenceSupervisor extends Context.Service<
  LocalInferenceSupervisor,
  LocalInferenceSupervisorInterface
>()("@opencode/LocalInferenceSupervisor") {}

export interface SupervisorOptions {
  discovery?: DiscoveryOptions
  idleTimeoutMinutes?: number
}

export const layer = (
  options: SupervisorOptions = {},
): Layer.Layer<LocalInferenceSupervisor, never, LocalModelRegistryService> =>
  Layer.effect(
    LocalInferenceSupervisor,
    Effect.gen(function* () {
      const registry = yield* LocalModelRegistryService
      const context = yield* Effect.context<never>()
      const providerServiceOption = Context.getOption(context, Provider.Service)

      let currentStatus: RuntimeStatus = "stopped"
      let engineInfo: EngineDiscoveryResult = discoverEngine(options.discovery)
      let hardwareInfo: HardwareInfo = detectHardware()
      let activeProcess: ManagedInferenceProcess | null = null
      let activeModelId: string | undefined
      let activeModelPath: string | undefined
      let startedAt: number | undefined
      let lastActivityTime: number | undefined
      let errorMessage: string | undefined

      const idleTimeoutMinutes = options.idleTimeoutMinutes ?? RUNTIME_CONFIG.DEFAULT_IDLE_TIMEOUT_MINUTES
      let idleTimer: NodeJS.Timeout | null = null
      let healthWatchdog: NodeJS.Timeout | null = null
      const lifecycleLock = Semaphore.makeUnsafe(1)
      const listeners = new Set<() => void>()

      const subscribe = (listener: () => void) => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      }

      const notifyListeners = () => {
        for (const listener of listeners) {
          try {
            listener()
          } catch {
            // Ignore listener errors
          }
        }
      }

      if (!engineInfo.available) {
        currentStatus = "unavailable"
      }

      function transitionStatus(newStatus: RuntimeStatus) {
        currentStatus = newStatus
      }

      function clearIdleTimer() {
        if (idleTimer) {
          clearTimeout(idleTimer)
          idleTimer = null
        }
      }

      function resetIdleTimer() {
        clearIdleTimer()
        if (idleTimeoutMinutes <= 0) return

        idleTimer = setTimeout(
          () => {
            if (currentStatus === "loaded" || currentStatus === "ready") {
              Effect.runPromise(unloadInternal("idle_timeout")).catch(() => {})
            }
          },
          idleTimeoutMinutes * 60 * 1000,
        )
      }

      function startHealthWatchdog() {
        stopHealthWatchdog()
        healthWatchdog = setInterval(async () => {
          if (!activeProcess || !activeProcess.isRunning) return
          const health = await checkHealthOnce(activeProcess.port, activeProcess.apiKey, 2000)
          if (!health.healthy) {
            errorMessage = `Runtime health check failed: ${health.errorMessage}`
            transitionStatus("error")
          }
        }, 10_000)
      }

      function stopHealthWatchdog() {
        if (healthWatchdog) {
          clearInterval(healthWatchdog)
          healthWatchdog = null
        }
      }

      const getStatusReport = () =>
        Effect.sync((): RuntimeStatusReport => {
          // Refresh discovery if previously unavailable
          if (!engineInfo.available) {
            engineInfo = discoverEngine(options.discovery)
            if (engineInfo.available && currentStatus === "unavailable") {
              currentStatus = "stopped"
            }
          }

          return {
            status: currentStatus,
            engine: engineInfo,
            hardware: hardwareInfo,
            activeModelId,
            activeModelPath,
            port: activeProcess?.port,
            pid: activeProcess?.pid,
            startedAt,
            idleTimeoutMinutes,
            lastActivityTime,
            errorMessage,
          }
        })

      const unloadInternal = (_reason: string = "explicit"): Effect.Effect<void, never, never> =>
        Effect.gen(function* () {
          clearIdleTimer()
          stopHealthWatchdog()

          if (!activeProcess) {
            transitionStatus(engineInfo.available ? "stopped" : "unavailable")
            activeModelId = undefined
            activeModelPath = undefined
            return
          }

          transitionStatus("unloading")
          const proc = activeProcess
          activeProcess = null

          yield* Effect.promise(() => proc.stop())

          activeModelId = undefined
          activeModelPath = undefined
          startedAt = undefined
          transitionStatus(engineInfo.available ? "stopped" : "unavailable")

          // Clear credentials in provider catalog
          if (Option.isSome(providerServiceOption)) {
            yield* Effect.scoped(
              providerServiceOption.value.transform((editor) => {
                editor.update(PROVIDER_ID, (p) => {
                  p.settings = { baseURL: "", provider: "openforge-local", apiKey: "" }
                })
              }),
            )
          }
        })

      const getActiveEndpoint = () =>
        Effect.sync((): ActiveEndpoint | undefined => {
          if (activeProcess && activeProcess.isRunning && activeModelId && activeModelPath) {
            return {
              port: activeProcess.port,
              apiKey: activeProcess.apiKey,
              modelId: activeModelId,
              modelPath: activeModelPath,
            }
          }
          return undefined
        })

      const loadModel = (
        modelId: string,
      ): Effect.Effect<RuntimeStatusReport & { readonly apiKey?: string }, ModelLoadError | EngineNotFoundError> =>
        lifecycleLock.withPermits(1)(
          Effect.gen(function* () {
            // Idempotent Fast-Path:
            // If the requested model is already active, running, and healthy, avoid tearing down and re-spawning!
            if (
              activeProcess &&
              activeProcess.isRunning &&
              activeModelId === modelId &&
              (currentStatus === "loaded" || currentStatus === "ready")
            ) {
              const health = yield* Effect.promise(() =>
                checkHealthOnce(activeProcess!.port, activeProcess!.apiKey, 1000),
              )
              if (health.healthy) {
                lastActivityTime = Date.now()
                resetIdleTimer()
                const report = yield* getStatusReport()
                return {
                  ...report,
                  apiKey: activeProcess!.apiKey,
                }
              }
            }

            // Re-verify engine discovery
            engineInfo = discoverEngine(options.discovery)
            if (!engineInfo.available || !engineInfo.executablePath) {
              transitionStatus("unavailable")
              return yield* Effect.fail(
                new EngineNotFoundError({
                  message: engineInfo.diagnostic,
                  searchPaths: [],
                  diagnostic: engineInfo.diagnostic,
                }),
              )
            }

            // If a model is already loaded, unload it first (Single Active Model Mutex)
            if (activeProcess) {
              yield* unloadInternal("model_switch")
            }

            // Retrieve registered model record
            const registeredRecord = yield* registry.get(modelId as any).pipe(
              Effect.catch((err: any) =>
                Effect.fail(
                  new ModelLoadError({
                    modelPath: modelId,
                    message: `Model '${modelId}' not found in local registry: ${err.message}`,
                    reason: "not_found",
                  }),
                ),
              ),
            )

            // Validate canonical path and file existence
            let canonicalPath: string
            let currentFileSize: number
            try {
              const validated = validateCanonicalModelPath(registeredRecord.filePath)
              canonicalPath = validated.canonicalPath
              currentFileSize = validated.fileSizeBytes
            } catch (err) {
              return yield* Effect.fail(
                new ModelLoadError({
                  modelPath: registeredRecord.filePath,
                  message: `Model path verification failed: ${err instanceof Error ? err.message : String(err)}`,
                  reason: "invalid_path",
                }),
              )
            }

            // Verify physical file is non-empty and accessible
            if (currentFileSize < 1024 * 1024) {
              return yield* Effect.fail(
                new ModelLoadError({
                  modelPath: canonicalPath,
                  message: `Model file is too small or truncated (${currentFileSize} bytes)`,
                  reason: "file_corrupted",
                }),
              )
            }

            transitionStatus("starting")
            errorMessage = undefined

            // Compute hardware acceleration settings
            hardwareInfo = detectHardware()
            let gpuLayers = 0
            if (registeredRecord.runtimeSettings.gpuLayers === "auto") {
              gpuLayers = hardwareInfo.gpuBackend === "metal" || hardwareInfo.gpuBackend === "cuda" ? 999 : 0
            } else if (typeof registeredRecord.runtimeSettings.gpuLayers === "number") {
              gpuLayers = registeredRecord.runtimeSettings.gpuLayers
            }

            const threads =
              registeredRecord.runtimeSettings.threads ??
              Math.max(1, Math.min(8, hardwareInfo.cpuCores || os.cpus().length))

            const contextLength = resolveEffectiveContextLength(registeredRecord)

            // Pre-flight Memory Safety Audit (Section 2)
            const memoryEstimate = estimateModelMemory(
              {
                fileSizeBytes: registeredRecord.fileSizeBytes,
                contextLength,
                parameterCount: registeredRecord.parameterCount,
                gpuBackend: hardwareInfo.gpuBackend as any,
              },
              hardwareInfo,
            )

            if (!memoryEstimate.isSafeToLoad && memoryEstimate.rejectionReason) {
              return yield* Effect.fail(
                new ModelLoadError({
                  modelPath: canonicalPath,
                  message: memoryEstimate.rejectionReason,
                  reason: "insufficient_memory",
                }),
              )
            }

            let lastLaunchError: Error | null = null
            let activePort = 0
            let activeApiKey = ""
            let isReady = false

            // Port retry loop (handles port collisions gracefully)
            for (let attempt = 1; attempt <= 2; attempt++) {
              activePort = yield* Effect.promise(() => allocateLoopbackPort())
              activeApiKey = generateBearerToken()

              const processConfig = {
                modelPath: canonicalPath,
                modelId: registeredRecord.id,
                port: activePort,
                apiKey: activeApiKey,
                contextLength,
                gpuLayers,
                threads,
                flashAttention: hardwareInfo.gpuBackend === "metal" || hardwareInfo.gpuBackend === "cuda",
                idleTimeoutMinutes,
              }

              const proc = new ManagedInferenceProcess(engineInfo.executablePath, processConfig, {
                onExit: (code, signal) => {
                  if ((currentStatus as string) !== "unloading") {
                    errorMessage = `llama-server exited (code: ${code}, signal: ${signal})`
                    transitionStatus("error")
                  }
                },
                onError: (err) => {
                  errorMessage = err.message
                  transitionStatus("error")
                },
              })

              activeProcess = proc
              activeModelId = registeredRecord.id
              activeModelPath = canonicalPath
              startedAt = Date.now()
              lastActivityTime = Date.now()

              try {
                yield* Effect.promise(() => proc.start())
              } catch (spawnErr) {
                lastLaunchError = spawnErr instanceof Error ? spawnErr : new Error(String(spawnErr))
                continue
              }

              transitionStatus("loading")

              isReady = yield* Effect.tryPromise({
                try: () => pollHealthUntilReady(activePort, activeApiKey, RUNTIME_CONFIG.STARTUP_TIMEOUT_MS),
                catch: (err) =>
                  new ModelLoadError({
                    modelPath: canonicalPath,
                    message: `llama-server startup timed out or failed health verification: ${err instanceof Error ? err.message : String(err)}`,
                    reason: "startup_timeout",
                  }),
              })

              if (isReady) {
                break
              } else {
                yield* unloadInternal("port_retry")
              }
            }

            if (!isReady || !activeProcess) {
              yield* unloadInternal("health_check_failed")
              return yield* Effect.fail(
                new ModelLoadError({
                  modelPath: canonicalPath,
                  message: `llama-server failed to report healthy on port ${activePort}${lastLaunchError ? `: ${lastLaunchError.message}` : ""}`,
                  reason: "health_check_failed",
                }),
              )
            }

            transitionStatus("loaded")
            resetIdleTimer()
            startHealthWatchdog()
            notifyListeners()

            // Update Provider.Service settings with loopback endpoint and token
            if (Option.isSome(providerServiceOption)) {
              yield* Effect.scoped(
                providerServiceOption.value.transform((editor) => {
                  editor.update(PROVIDER_ID, (p) => {
                    p.settings = {
                      baseURL: `http://${RUNTIME_CONFIG.LOOPBACK_HOST}:${activePort}/v1`,
                      provider: "openforge-local",
                      apiKey: activeApiKey,
                    }
                  })
                }),
              )
            }

            const report = yield* getStatusReport()
            return {
              ...report,
              apiKey: activeApiKey,
            }
          }),
        )

      const infer: LocalInferenceSupervisorInterface["infer"] = (request) =>
        Effect.gen(function* () {
          if (!activeProcess || currentStatus !== "loaded") {
            return yield* Effect.fail(
              new ModelNotReadyError({
                message: `Cannot perform inference: local model is not loaded (current status: ${currentStatus})`,
                currentStatus,
              }),
            )
          }

          clearIdleTimer()
          transitionStatus("generating")
          lastActivityTime = Date.now()

          const proc = activeProcess
          const activeId = activeModelId ?? "unknown"

          async function* generator() {
            try {
              for await (const event of streamInference(proc.port, proc.apiKey, activeId, request)) {
                yield event
              }
            } finally {
              lastActivityTime = Date.now()
              if ((currentStatus as string) === "generating") {
                transitionStatus("loaded")
              }
              resetIdleTimer()
            }
          }

          return generator()
        })

      const generate: LocalInferenceSupervisorInterface["generate"] = (request) =>
        Effect.gen(function* () {
          if (!activeProcess || currentStatus !== "loaded") {
            return yield* Effect.fail(
              new ModelNotReadyError({
                message: `Cannot perform inference: local model is not loaded (current status: ${currentStatus})`,
                currentStatus,
              }),
            )
          }

          clearIdleTimer()
          transitionStatus("generating")
          lastActivityTime = Date.now()

          try {
            return yield* Effect.promise(() =>
              generateText(activeProcess!.port, activeProcess!.apiKey, activeModelId ?? "local", request),
            )
          } finally {
            lastActivityTime = Date.now()
            if ((currentStatus as string) === "generating") {
              transitionStatus("loaded")
            }
            resetIdleTimer()
          }
        })

      const checkHealth = () =>
        Effect.gen(function* () {
          if (!activeProcess || !activeProcess.isRunning) return false
          const result = yield* Effect.promise(() => checkHealthOnce(activeProcess!.port, activeProcess!.apiKey, 2000))
          return result.healthy
        })

      const shutdown = () =>
        lifecycleLock.withPermits(1)(
          Effect.gen(function* () {
            clearIdleTimer()
            stopHealthWatchdog()
            if (activeProcess) {
              yield* unloadInternal("shutdown")
            }
          }),
        )

      return LocalInferenceSupervisor.of({
        getStatusReport,
        getActiveEndpoint,
        loadModel,
        unloadModel: () =>
          lifecycleLock.withPermits(1)(
            unloadInternal("explicit_unload").pipe(Effect.tap(() => Effect.sync(notifyListeners))),
          ),
        infer,
        generate,
        checkHealth,
        shutdown,
        subscribe,
      })
    }),
  )

export const defaultLayer: Layer.Layer<LocalInferenceSupervisor, never, LocalModelRegistryService> = layer()

export const node = makeGlobalNode({
  service: LocalInferenceSupervisor,
  layer: defaultLayer,
  deps: [LocalModelRegistry.node],
})
