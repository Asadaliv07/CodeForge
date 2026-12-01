# OPENFORGE LOCAL LLM SUBSYSTEM

## MILESTONE 5: INITIAL IMPLEMENTATION AUDIT & HARDENING SPECIFICATION

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream:** `opencode-source/` (STRICTLY READ-ONLY — 0 modifications)  
**Date:** November 22, 2026  
**Document Version:** 1.0.0  
**Status:** AUDIT COMPLETE — PROCEEDING TO HARDENING & VALIDATION

---

## 1. CURRENT SUBSYSTEM ARCHITECTURE

The OpenForge Local LLM subsystem bridges local GGUF model files on the user's workstation with OpenForge's core AI, chat, and agent capabilities through a modular, decoupled architecture:

```
+-----------------------------------------------------------------------------------+
|                              OPENFORGE DESKTOP / UI                               |
|  - Settings: Local Models Management (Import Modal, Status Card, Dropzone)        |
|  - Chat & Composer: Model Selector with Local Badge & Capability Tags             |
|  - Session View: Live Streaming Deltas, Tool Invocations & Approvals              |
+-----------------------------------------------------------------------------------+
                                        | (HTTP / Protocol)
                                        v
+-----------------------------------------------------------------------------------+
|                                 SERVER LAYER                                      |
|  - `packages/protocol/src/groups/local-model.ts`: API Route Definitions           |
|  - `packages/server/src/handlers/local-model.ts`: HTTP Route Handlers             |
|  - `packages/server/src/routes.ts`: Global Service Graph (Registry + Supervisor)  |
+-----------------------------------------------------------------------------------+
                                        | (Effect Services)
                                        v
+-----------------------------------------------------------------------------------+
|                                  CORE LAYER                                       |
|  1. Model Registry (`local-models/registry.ts`): SQLite persistence, CRUD,       |
|     branded IDs, file availability tracking, catalog projection.                  |
|  2. GGUF Parser (`local-models/gguf/`): Binary parser (v1/v2/v3), CWE-770 safety  |
|     bounds, metadata normalization, Jinja2 template capability extraction.        |
|  3. Runtime Supervisor (`local-models/runtime/supervisor.ts`): Managed process,   |
|     loopback binding, ephemeral token, health watchdog, idle timeout, mutex.      |
|  4. Provider Integration (`plugin/provider/openforge-local.ts`): Dynamic catalog |
|     sync, OpenAI-compatible adapter routing.                                      |
|  5. Model Resolver (`model-resolver.ts`): JIT startup & endpoint injection.       |
|  6. Agent Orchestration (`session/runner/llm.ts`, `tool/runtime.ts`):             |
|     Single-step tool execution, tool gating, lenient JSON repair.                 |
+-----------------------------------------------------------------------------------+
                                        | (HTTP / SSE on 127.0.0.1:PORT)
                                        v
+-----------------------------------------------------------------------------------+
|                          SUPERVISED INFERENCE PROCESS                             |
|  - Binary: `llama-server` (llama.cpp) with Apple Metal / CUDA acceleration        |
|  - Endpoint: `/v1/chat/completions` (OpenAI compatible)                           |
|  - Security: Ephemeral Bearer token, strictly loopback `127.0.0.1`                |
+-----------------------------------------------------------------------------------+
```

---

## 2. VERIFIED FUNCTIONALITY (GROUNDED EVIDENCE)

The following capabilities have been verified against actual code, automated tests, and real hardware inference:

| Capability                       | Component                        | Verification Evidence                                                                                                                       |
| :------------------------------- | :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| **Model Registry & Persistence** | `LocalModelRegistry`             | 13/13 unit tests pass. SQLite table `local_models` persists across restarts. File availability and relinking verified.                      |
| **GGUF Binary Parsing**          | `parseGgufFile`, `binary-reader` | 17/17 tests pass. Correctly decodes v1, v2, v3 containers. Rejects count bombs, oversized strings, and malformed magic bytes.               |
| **Capability Detection**         | `detectGgufCapabilities`         | 6/6 tests pass. Extracts tool calling markers (`<tools>`, `<tool_call>`) and reasoning tokens (`<think>`) from templates.                   |
| **Engine Discovery**             | `discoverEngine`                 | Discovers `/opt/homebrew/bin/llama-server` on macOS. Reports system backend (Metal).                                                        |
| **Supervised Child Process**     | `ManagedInferenceProcess`        | Starts, monitors stdout/stderr ring buffer, redacts bearer tokens, cleanly shuts down on SIGTERM.                                           |
| **JIT Model Resolution**         | `ModelResolver`                  | Intercepts `openforge-local` models, dynamically starts supervisor, configures OpenAI-compatible provider settings.                         |
| **Live Chat Streaming**          | Provider + Supervisor            | Verified on real hardware (`Qwen3.5-9B-Q4_K_M.gguf`). Streams SSE deltas with prompt and reasoning extraction.                              |
| **Streaming Cancellation**       | `streamInference`                | AbortController abort cleanly cuts the HTTP stream and resets generation status.                                                            |
| **Agent Tool Execution**         | `llm.ts` + `runtime.ts`          | Verified on real hardware. Model generates tool call `read_file`, OpenForge executes tool, feeds result back, and model synthesizes answer. |
| **Single-Step Tool Gating**      | `llm.ts`                         | Sets `disableParallelToolUse: true` for `openforge-local`, ensuring deterministic execution.                                                |
| **HTTP Management API**          | `server/handlers/local-model.ts` | Verified complete HTTP API lifecycle (`list`, `inspect`, `import`, `load`, `unload`, `update`, `remove`).                                   |

---

## 3. UNVERIFIED FUNCTIONALITY & GAPS

1. **Packaged Desktop Application Distribution:**
   - OpenForge desktop has not been built and launched with an embedded or auto-provisioned `llama-server` binary.
   - Users without Homebrew or manually installed `llama-server` currently see an "Inference Engine Unavailable" diagnostic.
2. **Windows & Linux Production Runtimes:**
   - Only macOS Apple Silicon Metal has been validated on live hardware. Windows (CUDA/CPU) and Linux (Vulkan/CPU) have only been typechecked and tested with unit mocks.
3. **Multi-Hour Memory Stability:**
   - No long-running multi-hour stress test has been performed to measure KV-cache memory drift or leak characteristics during hundreds of agent turns.
4. **Sudden Host Termination / Crash Survival:**
   - Behavior during abrupt OS crashes, power loss, or forced parent `SIGKILL` has not been audited for orphan process accumulation.

---

## 4. EXISTING BUGS & DEFECTS DISCOVERED

### Defect 1: Port Allocation TOCTOU Race Condition

- **Location:** `packages/core/src/local-models/runtime/security.ts` (`allocateLoopbackPort`)
- **Severity:** P1 (Stability)
- **Description:** `allocateLoopbackPort` binds an ephemeral server on port 0, retrieves `addr.port`, closes the socket, and returns the port number. Between socket close and `llama-server` spawn, another process can bind to this port. If this occurs, `llama-server` fails to start with `EADDRINUSE`.
- **Remediation:** Add port-conflict detection and retry loop in `supervisor.loadModel` with up to 3 fallback attempts.

### Defect 2: Unsafe Environment Variable Inheritance

- **Location:** `packages/core/src/local-models/runtime/process.ts` (`start`)
- **Severity:** P0 (Security)
- **Description:** Child process is spawned with `env: { ...process.env }`. This unnecessarily exposes sensitive host credentials (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AWS_SECRET_ACCESS_KEY`, `GITHUB_TOKEN`) to the `llama-server` C++ environment.
- **Remediation:** Whitelist required environment variables (`PATH`, `HOME`, `TMPDIR`, `DYLD_LIBRARY_PATH`, `LD_LIBRARY_PATH`, `CUDA_PATH`) and strip cloud API tokens.

### Defect 3: Incomplete Process Termination on Host Signals

- **Location:** `packages/core/src/local-models/runtime/process.ts` (`start`)
- **Severity:** P0 (Resource Leak)
- **Description:** The process only hooks `process.once("exit")`. Node.js does NOT fire `"exit"` when killed via `SIGINT`, `SIGTERM`, or `SIGHUP`. If the user presses `Ctrl+C` in the CLI or the desktop app receives `SIGTERM` on quit, `llama-server` continues running as an orphaned background process consuming gigabytes of RAM.
- **Remediation:** Register handlers for `SIGINT`, `SIGTERM`, `SIGHUP`, and `beforeExit` that execute `proc.kill("SIGKILL")` and clean up PID records.

### Defect 4: Non-Atomic Concurrency in `supervisor.loadModel`

- **Location:** `packages/core/src/local-models/runtime/supervisor.ts`
- **Severity:** P1 (Concurrency / Race Condition)
- **Description:** Concurrency protection relies on a standard Javascript boolean `isBusyLoading = true`. In an asynchronous Effect runtime, multiple concurrent incoming requests can evaluate `if (isBusyLoading)` simultaneously before either sets the flag, causing simultaneous spawns.
- **Remediation:** Enforce atomic concurrency using an Effect `Semaphore` or `Ref` to guarantee mutual exclusion.

### Defect 5: Missing VRAM Budget Check Before Offloading

- **Location:** `packages/core/src/local-models/runtime/supervisor.ts`
- **Severity:** P1 (Resource Management)
- **Description:** When `gpuLayers: "auto"` is configured, the supervisor blindly assigns `gpuLayers: 999` if Metal or CUDA is detected. If a user imports a 70B model on a 16GB machine, the system will page heavily and freeze.
- **Remediation:** Implement a VRAM estimation formula based on model parameter count, quantization bits, context size, and system available memory before spawning.

### Defect 6: Missing File Integrity Check Before Load

- **Location:** `packages/core/src/local-models/runtime/supervisor.ts`
- **Severity:** P1 (Reliability)
- **Description:** `validateCanonicalModelPath` checks that the file exists and is a `.gguf` file, but does not verify whether the file size matches the registered size or if the file was truncated/corrupted on disk.
- **Remediation:** Verify that current file size matches registered size before spawning `llama-server`.

---

## 5. SECURITY RISKS & AUDIT SUMMARY

1. **Process Isolation:** Clean command array construction without shell interpolation (`shell: false`) is already implemented. Argument injection is impossible.
2. **Loopback Binding:** Server binds strictly to `127.0.0.1` with `--host 127.0.0.1`. No external network exposure.
3. **Authentication:** A cryptographically random 32-byte hex token is generated per session and passed via `--api-key`. All requests enforce `Authorization: Bearer <token>`.
4. **Log Redaction:** `redactSecret` redacts the API key from stdout/stderr logs.
5. **Tool Execution:** Tool calls must pass strict Schema validation and `Permission.assert`. Parser repair in `runtime.ts` only unpacks stringified JSON and trims commas; it does not bypass schema checking or permissions.

---

## 6. RESOURCE MANAGEMENT RISKS

1. **Unified Memory / RAM Pressure:** Large models (14B, 32B, 70B) can exceed host memory.
2. **Context KV-Cache Overhead:** Allocating 32k context on high-parameter models consumes 4GB+ of additional VRAM for the KV cache alone.
3. **Idle Process Retention:** The 10-minute idle timer prevents indefinite memory lock, but unhandled app crashes could leave processes running.

---

## 7. PLATFORM LIMITATIONS

| Platform                        | Inference Engine   | Hardware Acceleration  | Status                                  |
| :------------------------------ | :----------------- | :--------------------- | :-------------------------------------- |
| **macOS Apple Silicon (ARM64)** | `llama-server`     | Metal (Unified Memory) | Fully Verified on Real Hardware         |
| **macOS Intel (x86_64)**        | `llama-server`     | CPU / Basic Metal      | Typechecked / Untested                  |
| **Windows 10/11 (x64)**         | `llama-server.exe` | CUDA / Vulkan / CPU    | Typechecked / Requires installed binary |
| **Linux (x64)**                 | `llama-server`     | CUDA / Vulkan / CPU    | Typechecked / Requires installed binary |

---

## 8. PACKAGING LIMITATIONS

- OpenForge currently assumes `llama-server` is either in system PATH (e.g. via Homebrew on macOS) or at a user-configured path.
- The desktop installer does not bundle `llama-server` by default to avoid inflating download size by ~30–50MB per platform and managing multi-architecture GPU runtime dependencies (Metal, CUDA, ROCm, Vulkan).
- A clear setup guide and actionable UI instructions are necessary for users who don't have an engine installed.

---

## 9. TEST COVERAGE GAPS

To achieve true production hardening, tests must be added for:

1. **Security:** Environment variable sanitization, credential protection, directory traversal rejection, and symlink validation.
2. **Lifecycle & Concurrency:** Port collision recovery, rapid unload/reload cycles, and atomic mutual exclusion under concurrent requests.
3. **Resource Safeguards:** Pre-flight file size checks and VRAM estimation heuristics.
4. **Process Termination:** Signal handling (`SIGINT`, `SIGTERM`) and orphan prevention.

---

## 10. M5 IMPLEMENTATION PLAN

### Phase 1: Security Hardening (P0)

- Sanitize child process environment variables (`process.ts`).
- Harden signal handling for `SIGINT`, `SIGTERM`, `SIGHUP` to eliminate orphan child processes.
- Implement security test suite (`security-hardening.test.ts`).

### Phase 2: Runtime Lifecycle & Concurrency Hardening (P1)

- Implement atomic concurrency lock in `supervisor.ts` using Effect primitives.
- Implement port collision retry loop with backoff.
- Implement pre-flight file integrity check (size verification against registry).
- Implement lifecycle test suite (`lifecycle-hardening.test.ts`).

### Phase 3: Resource Management & Memory Protection (P2)

- Implement conservative VRAM and context estimation formula.
- Add memory safety check before spawning.
- Implement resource estimation test suite.

### Phase 4: Performance Benchmarking & Platform Matrix

- Build a benchmark runner to measure cold startup, model load, first-token latency, generation speed, and unload time.
- Generate `LOCAL_MODEL_M5_BENCHMARK_REPORT.md`.
- Generate `LOCAL_MODEL_M5_PLATFORM_MATRIX.md`.

### Phase 5: Production Readiness Validation & Reporting

- Run full regression suites across core, server, protocol, schema, app, and desktop.
- Generate `LOCAL_MODEL_M5_IMPLEMENTATION_REPORT.md`.
- Update `LOCAL_MODEL_SUBSYSTEM_IMPLEMENTATION_PLAN.md`.
