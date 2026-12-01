# OPENFORGE — LOCAL LLM SUBSYSTEM

# MILESTONE 3 (M3) IMPLEMENTATION SPECIFICATION: LOCAL INFERENCE RUNTIME & SUPERVISOR

**Product:** OpenForge  
**Tagline:** Build. Understand. Ship.  
**Subsystem:** Local LLM Integration  
**Milestone:** M3 — Local Inference Runtime & Process Supervisor  
**Document Version:** 1.0.0  
**Target Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY  
**Dependencies:** M1 (Local Model Registry) [VERIFIED], M2 (GGUF Parser & Model Import) [AUDITED & VERIFIED]

---

## 1. MILESTONE IDENTITY & METADATA

- **Milestone Code:** `M3`
- **Milestone Title:** Local Inference Runtime & Process Supervisor
- **System Layer:** Desktop Background Service (`packages/desktop`), Core Inference Service (`packages/core`), Protocol Extensions (`packages/protocol`), and AI Provider Adapters (`packages/ai`).
- **Target Release:** OpenForge Local-First v2.4.0
- **Scope Summary:** Standalone supervised child process lifecycle for `llama-server`, dynamic loopback port management, authenticated HTTP proxying, health watchdog, Apple Metal & CUDA hardware acceleration, single-model mutex with concurrency controls, configurable idle unloading, OpenAI `/v1/chat/completions` compatibility, and SSE streaming pipeline.

---

## 2. OBJECTIVES & SCOPE

### 2.1 In Scope

1. **Supervised Inference Subprocess:** OpenForge background service manages `llama-server` as a fully isolated child process with automatic crash recovery, clean shutdown hooks (`SIGTERM`/`SIGKILL`), and zero zombie process leakage.
2. **Loopback Isolation & Dynamic Porting:** Zero hardcoded network ports; dynamically binds to an ephemeral unprivileged port on `127.0.0.1` guarded by an ephemeral 32-byte cryptographically secure bearer token.
3. **Health & Readiness Lifecycle:** Continuous heartbeat polling (`/health`) with exponential backoff during model loading, readiness state transitions (`loading` -> `ready` -> `active` -> `error` -> `unloaded`), and graceful degraded mode handling.
4. **Hardware Acceleration Selection:** Auto-detection of host GPU capabilities (Apple Silicon Metal on macOS, NVIDIA CUDA / Vulkan on Windows and Linux) with dynamic GPU offload layer computation (`-ngl`) and automatic CPU fallback on allocation failure.
5. **Single-Active-Model Mutex:** Hard mutual exclusion ensuring only one local model holds GPU/VRAM resources at any time. Automatically swaps models when user selects a different local model in Composer.
6. **Configurable Idle Memory Reclamation:** Configurable timer (default: 10 minutes) that unloads the model and shuts down the child process when no inference requests are pending, returning 100% of VRAM to the host OS.
7. **OpenAI Protocol Adaptation:** High-performance proxy translating OpenForge Gateway requests to `llama-server` `/v1/chat/completions`, supporting Server-Sent Events (SSE) streaming token deltas, usage reporting, and instant abort/cancellation.
8. **External Runtime Bridging:** Detection and integration of user's already running Ollama (`127.0.0.1:11434`) and LM Studio (`127.0.0.1:1234`) instances as external provider endpoints.

### 2.2 Out of Scope (Deferred to Future Milestones)

- Multi-step autonomous tool loops and agentic workflow repair (Deferred to M6).
- Distributed or multi-GPU pipeline parallelism across nodes (Deferred to v3.0).
- In-app model fine-tuning or GGUF quantization creation (Out of scope).
- In-process native C++ N-API bindings (Explicitly rejected by ADR-01 due to Electron crash risks).

---

## 3. ARCHITECTURAL POSITIONING

The Local Inference Runtime operates as an out-of-process daemon managed by OpenForge's Background Service. It bridges the Gap between the persistent SQLite Model Registry (M1/M2) and OpenForge's AI Gateway.

```
+----------------------------------------------------------------------------------------------------+
|                                    OPENFORGE CLIENT (DESKTOP UI)                                   |
|  - Composer / Chat                                                                                 |
|  - Settings > Local Models                                                                         |
+----------------------------------------------------------------------------------------------------+
                                      | HTTP / SSE / IPC
                                      v
+----------------------------------------------------------------------------------------------------+
|                                OPENFORGE BACKGROUND SERVICE (CORE)                                 |
|                                                                                                    |
|  +--------------------------------+                  +------------------------------------------+  |
|  |     AI Gateway / Router        |                  |         LocalInferenceSupervisor         |  |
|  |  (packages/core/src/gateway)   |                  |    (packages/core/src/local-models)      |  |
|  +--------------------------------+                  +------------------------------------------+  |
|                 |                                                          |                       |
|                 | Forwards /v1/chat/completions                            | Spawns & Supervises   |
|                 v                                                          v                       |
|  +--------------------------------+                        +------------------------------------+  |
|  |   LocalInferenceClientAdapter  |                        |    llama-server Child Process      |  |
|  |  - Bearer Auth Injection       | ======= HTTP =======>  |    - Host: 127.0.0.1               |  |
|  |  - SSE Stream Transformation   |   (Dynamic Loopback)   |    - Port: Ephemeral (e.g. 52419)  |  |
|  |  - AbortSignal Propagation     |                        |    - Auth: Bearer <32-byte-hex>    |  |
|  +--------------------------------+                        |    - Hardware: Metal / CUDA / CPU  |  |
|                                                            +------------------------------------+  |
+----------------------------------------------------------------------------------------------------+
```

---

## 4. RUNTIME ENGINE SELECTION & JUSTIFICATION

Modern `llama.cpp` (`llama-server`) is selected as the unified local inference engine based on deep analysis of 15 open-source reference implementations (including `ollama`, `localai`, and `cortex.cpp`):

1. **Subprocess Isolation vs. N-API:** Analysis of `node-llama-cpp` revealed that loading C++ GGML/CUDA bindings into the Node/Electron process causes fatal application segfaults whenever VRAM overflows or GPU drivers reset. Subprocess execution guarantees 100% crash isolation.
2. **Native OpenAI Protocol Compliance:** Modern `llama-server` provides built-in HTTP endpoints:
   - `/v1/chat/completions`: Full OpenAI chat completion with streaming SSE deltas.
   - `/health`: Health status, memory usage, and slots availability.
   - `/slots`: Concurrency tracking and queue status.
   - `/props`: Loaded model metadata and context limits.
3. **Optimized Hardware Backends:** Native compilation for Apple Metal (zero-copy unified memory), NVIDIA CUDA (Tensor cores, FlashAttention-2), Vulkan, and CPU (AVX2, AVX-512, ARM Neon).
4. **Deterministic Process Termination:** Exits immediately and cleanly upon receiving `SIGTERM` or `SIGINT`, cleanly releasing locked GPU driver handles.

---

## 5. BINARY ACQUISITION & BUNDLING STRATEGY

### 5.1 Platform Distribution Matrix

| Platform / Architecture         | Binary Strategy               | Bundled Size | Execution Path                                           |
| :------------------------------ | :---------------------------- | :----------- | :------------------------------------------------------- |
| **macOS Apple Silicon (arm64)** | Bundled in App Package        | ~18 MB       | `<appResources>/bin/llama-server-darwin-arm64`           |
| **macOS Intel (x64)**           | On-Demand Download / Fallback | ~19 MB       | `~/.openforge/bin/llama-server-darwin-x64`               |
| **Windows x64 (CUDA 12)**       | On-Demand Download            | ~35 MB       | `%LOCALAPPDATA%\OpenForge\bin\llama-server-win-cuda.exe` |
| **Windows x64 (CPU / AVX2)**    | On-Demand Download            | ~22 MB       | `%LOCALAPPDATA%\OpenForge\bin\llama-server-win-cpu.exe`  |
| **Linux x64 (CUDA / Vulkan)**   | On-Demand Download            | ~32 MB       | `~/.local/share/openforge/bin/llama-server-linux`        |
| **Custom / Air-Gapped**         | User-Provided System Path     | N/A          | Evaluates `OPENFORGE_LLAMA_SERVER_PATH` or `PATH`        |

### 5.2 Verification & Integrity

- All downloadable binaries are signed and cross-verified via strict SHA-256 manifests stored in `@opencode/core/src/local-models/runtime/binary-manifest.json`.
- Filesystem permissions on Unix are validated and set to `0o755` executable permissions prior to invocation.

---

## 6. PROCESS SUPERVISION ARCHITECTURE

The `LocalInferenceSupervisor` class manages the child process lifecycle with strict state machine transitions:

```
           +--------------+
           |   UNLOADED   |<-----------------------------------+
           +--------------+                                    |
                  |                                            |
             loadModel()                                  Idle Timeout /
                  v                                       unloadModel()
           +--------------+                                    |
           |   STARTING   |                                    |
           +--------------+                                    |
                  |                                            |
         Process Spawns &                                      |
         Polls /health 200 OK                                  |
                  v                                            |
           +--------------+       HTTP Request Active          |
           |    READY     | -------------------------------+   |
           +--------------+                                |   |
                  ^                                        |   |
                  | Inference Complete                     v   |
                  | (Start Idle Timer)             +---------------+
                  +--------------------------------|    ACTIVE     |
                                                   +---------------+
                  |                                        |
             Crash / Error                            Crash / Error
                  v                                        v
           +-----------------------------------------------+
           |                     ERROR                     |
           +-----------------------------------------------+
```

### 6.1 Process Spawn Parameters

```bash
llama-server \
  --model "<CANONICAL_MODEL_PATH>" \
  --host 127.0.0.1 \
  --port <ALLOCATED_DYNAMIC_PORT> \
  --api-key "<EPHEMERAL_32_BYTE_HEX_TOKEN>" \
  --ctx-size <EFFECTIVE_CONTEXT_SIZE> \
  --n-gpu-layers <COMPUTED_GPU_LAYERS> \
  --threads <OPTIMAL_CPU_THREADS> \
  --flash-attn \
  --no-mmap false \
  --parallel 1 \
  --log-disable
```

---

## 7. IPC & PORT MANAGEMENT

1. **Port Allocation:** Dynamic unprivileged port allocated via ephemeral TCP listener probe (`net.createServer()`), binding to port `0`, retrieving the allocated OS port, and closing the probe immediately before child process invocation.
2. **Loopback Constraint:** Hard-coded binding to `127.0.0.1` (`--host 127.0.0.1`). Any request incoming from non-loopback network interfaces is physically dropped by the OS network stack.
3. **Bearer Token Authentication:** At process startup, `crypto.randomBytes(32).toString('hex')` generates an ephemeral token. All internal proxy requests to `http://127.0.0.1:<PORT>/v1/*` must include `Authorization: Bearer <TOKEN>`.

---

## 8. PROCESS HEALTH MONITORING & RECOVERY

1. **Health Check Probing:** Immediately after spawn, the supervisor polls `GET http://127.0.0.1:<PORT>/health` every 250ms with a 60-second loading timeout.
2. **Heartbeat Monitoring:** While `READY` or `ACTIVE`, supervisor conducts background health ping every 10 seconds.
3. **Crash Recovery:**
   - Detects unexpected `exit` or `error` events from `ChildProcess`.
   - Captures last 50 lines of `stderr` for diagnostics.
   - Cleans up socket files and marks model status as `error` in SQLite.
   - If crash occurred during an active generation, emits a structured error to the client: `LocalInferenceCrashError`.
   - Max restart attempts: 2 retries within 60 seconds before hard failing to prevent crash loops.

---

## 9. HARDWARE ACCELERATION ARCHITECTURE

### 9.1 Detection Strategy

- **macOS:** Queries `os.cpus()` and `sysctl hw.memsize` to determine Apple Silicon unified memory. Full GPU offload (`-ngl 999`) enabled by default on M-series chips via Metal.
- **Windows / Linux:** Probes for `nvidia-smi` to detect CUDA VRAM. If unavailable, falls back to Vulkan/ROCm probes or pure CPU execution.

### 9.2 Staged Fallback Pipeline

1. **Tier 1:** Full GPU offload (`-ngl 999`) with FlashAttention.
2. **Tier 2 (Partial Offload):** Partial layer offload calculated via parameter budget:
   $$\text{Layers Offloaded} = \min\left(\text{Total Blocks}, \left\lfloor \frac{\text{Free VRAM} \times 0.85}{\text{VRAM per Block}} \right\rfloor\right)$$
3. **Tier 3 (CPU Baseline):** Zero GPU offload (`-ngl 0`), utilizing multi-threaded CPU execution with optimal thread count: $\min(8, \text{physical CPU cores})$.

---

## 10. MEMORY MANAGEMENT & OOM PREVENTION

1. **Pre-Flight Memory Calculation:** Before spawning `llama-server`, the runtime checks available host RAM / VRAM against the model requirement:
   $$\text{Required Memory} = \text{Model File Size} + \left(\text{Context Length} \times \frac{2 \times \text{Embedding Dim} \times \text{Layers} \times 2}{10^9}\right)\text{ GB}$$
2. **Headroom Buffer:** OpenForge enforces a minimum 2 GB OS memory headroom reservation.
3. **OOM Graceful Failure:** If `llama-server` exits with code `137` (SIGKILL by OS OOM killer), the supervisor captures the condition and suggests switching to CPU inference or reducing context length.

---

## 11. MODEL LOADING & CONCURRENCY CONTROL

1. **Single-Active-Model Mutex:** A single mutex lock serializes all model load operations. Loading Model B while Model A is running triggers a graceful shutdown of Model A before Model B initializes.
2. **Request Queueing:** When a request arrives while a model is in `STARTING` status, the request is queued (up to 30s) rather than immediately rejected.
3. **Concurrency Slot:** Concurrency is configured to `--parallel 1` for MVP to dedicate 100% of GPU compute and KV cache to the active session.

---

## 12. IDLE UNLOADING & POWER MANAGEMENT

1. **Activity Timestamp:** Every completed HTTP request updates `lastActivityTime = Date.now()`.
2. **Idle Timer Loop:** A 60-second timer checks `Date.now() - lastActivityTime > idleTimeoutMs` (default: 10 minutes = 600,000ms).
3. **Graceful Teardown Sequence:**
   - Step 1: Send `SIGTERM` to `llama-server`.
   - Step 2: Await process exit event up to 3,000ms.
   - Step 3: If process does not exit, send `SIGKILL`.
   - Step 4: Release port reservation and update registry status to `ready`.

---

## 13. OPENAI API COMPATIBILITY LAYER

OpenForge's `@opencode/ai/providers/openai-compatible` adapter communicates directly with `llama-server`:

### 13.1 Endpoint Mapping

- Chat Completions: `POST http://127.0.0.1:<PORT>/v1/chat/completions`
- Embeddings: `POST http://127.0.0.1:<PORT>/v1/embeddings`
- Models List: `GET http://127.0.0.1:<PORT>/v1/models`

### 13.2 Request Normalization

- Enforces `temperature`, `top_p`, `max_tokens`, and `stream: true`.
- Injects Jinja2 chat template formatting into `messages`.
- Automatically strips unsupported cloud parameters (`frequency_penalty`, `presence_penalty`).

---

## 14. STREAMING INFERENCE PIPELINE

1. **Transport:** HTTP 1.1 Chunked Transfer Encoding with `Content-Type: text/event-stream`.
2. **Buffer Management:** `eventsource-parser` or zero-dependency CRLF parser reads SSE chunks line-by-line without accumulating full responses in memory.
3. **Backpressure & Abort Propagation:** When the user clicks "Stop" in Composer, OpenForge's `AbortSignal` immediately calls `http.ClientRequest.destroy()`. The supervisor propagates the abort to `llama-server`, immediately terminating token generation.

---

## 15. TOOL CALLING PROTOCOL INTEGRATION

1. **Jinja2 Chat Template Execution:** `llama-server` handles tool calling natively when GGUF includes `tokenizer.chat_template` with tool definitions.
2. **Tool Schema Serialization:** Tools from OpenForge agent runtime are passed formatted as standard OpenAI `tools` definitions:
   ```json
   {
     "type": "function",
     "function": {
       "name": "read_file",
       "description": "Reads contents of a file",
       "parameters": { ... }
     }
   }
   ```
3. **Delta Parser:** Streams tool call chunks (`tool_calls[i].function.arguments`) and parses completed JSON arguments upon `finish_reason: "tool_calls"`.

---

## 16. CONTEXT WINDOW & TOKENIZER ALIGNMENT

1. **Native vs. Custom Limit:** The effective context window passed to `llama-server` (`-c`) respects:
   $$\text{Context Size} = \text{runtimeSettings.customContextLimit} \;\text{??}\; \min(\text{model.contextLength}, 32768)$$
2. **Tokenizer Preservation:** GGUF's embedded BPE / SentencePiece tokenizer is executed directly by `llama-server` C++ core, guaranteeing 100% token ID alignment without external tokenizer dependencies.

---

## 17. EXTERNAL SERVER INTEGRATION (OLLAMA & LM STUDIO)

1. **Background Discovery Probe:**
   - Probes `http://127.0.0.1:11434/api/tags` (Ollama) every 30 seconds.
   - Probes `http://127.0.0.1:1234/v1/models` (LM Studio) every 30 seconds.
2. **Seamless Projection:** When detected, external models are projected into OpenForge's Provider Catalog under `openforge-ollama` and `openforge-lmstudio` without duplicating files.

---

## 18. ERROR HANDLING & DIAGNOSTICS

| Error Code                      | Root Cause                           | Client Handling / Recovery                               |
| :------------------------------ | :----------------------------------- | :------------------------------------------------------- |
| `LocalModelBinaryNotFoundError` | `llama-server` binary not found      | Prompts user to download binary or specify custom path.  |
| `LocalModelPortConflictError`   | Port allocation failed               | Automatically retries with fresh ephemeral port.         |
| `LocalModelOOMError`            | GPU/Host out of memory               | Suggests reducing `-ngl` layers or context length limit. |
| `LocalModelLoadTimeoutError`    | Model loading exceeded 60s           | Kills child process, frees locks, reports timeout to UI. |
| `LocalModelInferenceCrashError` | Subprocess crashed during generation | Displays crash reason from stderr; offers 1-click retry. |

---

## 19. SECURITY ARCHITECTURE

1. **Zero External Surface:** Only binds to IPv4 loopback (`127.0.0.1`).
2. **Ephemeral Bearer Token:** Prohibits unauthorized local applications from abusing the inference endpoint.
3. **Execution Sandboxing:** Subprocess inherits minimal environment variables (`PATH`, `DYLD_LIBRARY_PATH`, `LD_LIBRARY_PATH`).
4. **Canonical Path Guards:** Paths passed to `-m` are pre-validated canonical absolute paths.

---

## 20. CONFIGURATION SCHEMA & PERSISTENCE

Updates `LocalModelTable` runtime settings schema:

```ts
export interface LocalModelRuntimeSettings {
  readonly gpuLayers: number | "auto"
  readonly customContextLimit?: number
  readonly temperature?: number
  readonly threads?: number
  readonly idleTimeoutMinutes?: number
  readonly customBinaryPath?: string
}
```

---

## 21. CLIENT SDK & PROTOCOL EXTENSIONS

Adds new HttpApi endpoints to `@opencode/protocol`:

- `POST /api/local-model/:id/load` -> Boots `llama-server` with specified model.
- `POST /api/local-model/:id/unload` -> Stops active `llama-server`.
- `GET /api/local-model/runtime/status` -> Returns active process PID, port, memory usage, and state.

---

## 22. UI INDICATORS & CONTROLS

1. **Active Model Header Bar:** Displays green indicator when local model is loaded and ready.
2. **VRAM / RAM Meter:** Displays real-time memory footprint.
3. **Manual Load / Unload Toggle:** Quick action buttons on model cards in Settings > Models.

---

## 23. PLATFORM-SPECIFIC IMPLEMENTATION DETAILS

- **macOS:** Sets `DYLD_LIBRARY_PATH` to bundled binary directory; handles Gatekeeper quarantine attributes (`xattr -d com.apple.quarantine`).
- **Windows:** Passes `windowsHide: true` to `child_process.spawn` to prevent console popup windows; handles `Ctrl+C` event handlers.
- **Linux:** Validates `libvulkan.so` or `libcudart.so` presence; handles standard POSIX signals.

---

## 24. TEST STRATEGY & TEST MATRIX

1. **Mock llama-server Test Harness:** Lightweight mock HTTP server simulating `/health` and `/v1/chat/completions` SSE streaming.
2. **Supervisor Lifecycle Tests:** Spawning, port selection, auth token verification, health polling, idle unloading, and `SIGTERM`/`SIGKILL` cleanup.
3. **Streaming & Abort Tests:** Token delta parsing, backpressure handling, and instant cancellation.
4. **Crash Recovery Tests:** Simulating process death (`kill -9`) and ensuring state machine cleans up cleanly.

---

## 25. STEP-BY-STEP IMPLEMENTATION WAVES

- **Wave 1: Binary & Process Supervisor (Days 1–2):** Implement `BinaryManager`, dynamic port allocation, and `LocalInferenceSupervisor` process lifecycle.
- **Wave 2: API Compatibility & Streaming Proxy (Day 3):** Wire OpenAI compatible adapter to dynamic loopback endpoint with SSE streaming and cancellation.
- **Wave 3: State Machine & Idle Unload (Day 4):** Connect idle timer, single-model mutex, and SQLite status synchronization.
- **Wave 4: UI & End-to-End Validation (Day 5):** Wire load/unload UI controls, test with real GGUF model files, verify zero cloud regression.

---

## 26. VERIFICATION CRITERIA & GATE CHECKS

1. `LocalInferenceSupervisor` successfully boots `llama-server` and establishes communication within 5 seconds.
2. Sending a prompt in Composer generates streaming tokens with $< 100\text{ ms}$ Time-to-First-Token (TTFT) on Apple Silicon.
3. Idle unload timer triggers after 10 minutes, cleanly shutting down `llama-server` and releasing VRAM.
4. Upstream repository `opencode-source/` remains 100% clean and untouched.
5. All automated unit and integration tests pass with 0 errors.

---

## 27. RISK MATRIX & MITIGATION STRATEGIES

| Risk                                | Severity | Mitigation Strategy                                                      |
| :---------------------------------- | :------- | :----------------------------------------------------------------------- |
| **Port Collision**                  | Medium   | Ephemeral port probing via `net.createServer({ port: 0 })`.              |
| **Orphaned Subprocess on App Quit** | High     | Electron `before-quit` and `process.on('exit')` clean kill hooks.        |
| **VRAM Exhaustion Crash**           | High     | Pre-flight memory headroom check and automatic layer reduction.          |
| **macOS Gatekeeper Block**          | Medium   | Code-signing and notarization of bundled binaries in packaging pipeline. |

---

## 28. DEFINITION OF DONE

1. Complete code implementation in `packages/desktop` and `packages/core`.
2. 100% typecheck passing across all monorepo packages.
3. Complete test suite passing with $> 90\%$ coverage on runtime supervisor files.
4. Verified end-to-end local generation in Composer using a local GGUF model.
5. Final M3 Implementation Report authored and signed off.
