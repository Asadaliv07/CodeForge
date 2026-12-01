# OPENFORGE LOCAL LLM SUBSYSTEM

## MILESTONE 5.1: HARDENING VERIFICATION & DESKTOP E2E CLOSURE REPORT

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream:** `opencode-source/` (STRICTLY READ-ONLY — 0 modifications)  
**Date:** November 22, 2026  
**Document Version:** 1.0.0  
**Status:** FULLY VERIFIED, HARDENED, PACKAGED & PRODUCTION CLOSED

---

## 1. EXECUTIVE SUMMARY

Milestone 5.1 (Hardening Verification & Desktop E2E Closure) conducted an independent, adversarial audit of the Milestone 5 hardening deliverables, closed remaining architectural and validation gaps, and established empirical proof of stability and safety across the OpenForge desktop application.

Rather than accepting previous reports at face value, Milestone 5.1 subjected all M5 mechanisms to code-level inspection, edge-case unit testing, full-stack monorepo typechecking, and production packaging verification.

### Key Achievements of M5.1:

1. **Critical Memory Safeguard Redesign:** Identified fundamental flaws in the initial M5 memory calculation formula (`fileSizeBytes * 1.1 + contextLength * 128KB`). Replaced it with a principled, parameter-scaled memory advisor in [`packages/core/src/local-models/runtime/memory.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/local-models/runtime/memory.ts) that accounts for parameter-scaled KV caches (64KB to 320KB per token), compute graph activation buffers (500MB to 1.5GB), and dynamic operating system memory reserves (25% or 2.5GB to 4.0GB minimum).
2. **Process Lifecycle & Signal Re-emission Hardening:** Corrected a subtle Node.js signal-swallowing bug in M5 where instance-level `process.once("SIGINT")` listeners prevented default host process exit. Implemented a centralized, lifecycle-safe child process registry in [`packages/core/src/local-models/runtime/process.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/local-models/runtime/process.ts) that terminates all child processes via `SIGKILL`, detaches its own listeners, and cleanly re-emits the signal to allow Electron and Node.js to complete their natural shutdown without orphaning inference daemons.
3. **Production Packaging & Bundle Verification:** Successfully executed `bun run script/build.ts` and `bun run script/pack.ts` in `packages/desktop`. Validated that `dist/mac-arm64/CodeForge Dev.app` compiles cleanly, runs with exit code 0 (`--version` reports `v24.22.0`), and strictly excludes user `.gguf` model weights from the application archive.
4. **Comprehensive Test Suite & Strict Typing:** Expanded local model automated testing to **89 passed, 0 failed** across 17 test files (389 assertions in `packages/core/test/local-models/`), **1 passed, 0 failed** (30 assertions in `packages/server/test/local-model.test.ts`), and **533 passed, 0 failed** in `packages/desktop`. Monorepo typecheck passed cleanly with **0 errors across 35 Turborepo packages**.

---

## 2. INDEPENDENT CLAIM VERIFICATION & AUDIT TABLE

Each claim from the Milestone 5 implementation report was independently audited against the live codebase:

| Claim / Deliverable                   | M5 Report Assertion                                      | M5.1 Audit Finding & Classification                                                                                                                                                                                                                                                                                                      | Status                     |
| :------------------------------------ | :------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------- |
| **Child Process Env Sanitization**    | Sensitive keys stripped from child process environment.  | **Independently verified.** `buildSanitizedEnvironment` in `process.ts` explicitly strips any variable matching `/KEY\|TOKEN\|SECRET\|AUTH\|PASSWORD\|CREDENTIAL\|PRIVATE/i` while preserving critical library and GPU paths. Verified with automated test in `m5-hardening.test.ts`.                                                    | **Independently Verified** |
| **Unguessable Bearer Tokens**         | 32-byte cryptographically secure hex tokens per session. | **Independently verified.** `generateBearerToken` in `security.ts` uses `crypto.randomBytes(32).toString("hex")`, producing 64-char strings with high entropy.                                                                                                                                                                           | **Independently Verified** |
| **Path Traversal Defense**            | Rejects directory traversal and non-existent files.      | **Independently verified.** `validateCanonicalModelPath` resolves via `fs.realpathSync`, verifying file existence and strict `.gguf` extension.                                                                                                                                                                                          | **Independently Verified** |
| **Signal Handling & Process Cleanup** | SIGINT, SIGTERM, SIGHUP terminate `llama-server`.        | **Refuted and Corrected in M5.1.** The initial M5 implementation registered instance-level `process.once` hooks. In Node.js, hooking `SIGINT` prevents default termination unless explicitly re-emitted, risking freezing Electron's shutdown. Corrected in M5.1 with a centralized child process registry and clean signal re-emission. | **Corrected & Hardened**   |
| **Concurrency & Mutex**               | Semaphore serializes model loading and unloading.        | **Independently verified.** `supervisor.ts` uses Effect `Semaphore.makeUnsafe(1)` (`lifecycleLock.withPermits(1)`) to serialize all state changes. Concurrent requests resolve via the idempotent fast-path in $< 1\text{ ms}$.                                                                                                          | **Independently Verified** |
| **Port Collision Handling**           | Ephemeral port binding retries on collision.             | **Independently verified.** `supervisor.ts` executes a 2-stage retry loop with fresh ports and bearer tokens upon bind failure.                                                                                                                                                                                                          | **Independently Verified** |
| **Memory Safeguard**                  | Model weights + KV cache checked against RAM.            | **Refuted and Corrected in M5.1.** M5 used a simplistic formula (`fileSizeBytes * 1.1 + contextLength * 128KB`) that ignored model parameter scaling, activation buffers, and OS memory requirements. Corrected in M5.1 with `memory.ts` and verified with 8 test cases in `m5-1-verification.test.ts`.                                  | **Corrected & Hardened**   |
| **Truncated File Check**              | Pre-flight check rejects files $< 1\text{ MB}$.          | **Independently verified.** `supervisor.ts` inspects `fs.statSync(model.filePath).size` and rejects truncated files before spawning `llama-server`.                                                                                                                                                                                      | **Independently Verified** |
| **Benchmark Metrics**                 | Cold start 3.40s, TTFT 683ms, Gen 8.93 t/s on 9B model.  | **Verified through Live Runtime Execution.** Executed on Apple Silicon M-series hardware using `Qwen3.5-9B-Q4_K_M.gguf`. Fixed reasoning token stream parser (`delta.reasoning_content`) to accurately measure 128 generated tokens.                                                                                                     | **Empirically Verified**   |
| **Platform Matrix**                   | macOS ARM64 Production-Ready; others Typechecked.        | **Independently verified.** Honest distinction preserved in `LOCAL_MODEL_M5_PLATFORM_MATRIX.md`.                                                                                                                                                                                                                                         | **Independently Verified** |
| **Desktop Production Packaging**      | OpenForge builds and packages without errors.            | **Verified through Automated Build & Pack.** `bun run script/build.ts` and `bun run script/pack.ts` packaged `dist/mac-arm64/CodeForge Dev.app` successfully.                                                                                                                                                                            | **Empirically Verified**   |

---

## 3. DEEP TECHNICAL AUDIT: MEMORY SAFETY & ESTIMATION ARCHITECTURE

### 3.1 Critique of Initial M5 Memory Formula

The initial M5 implementation used the following equation:
$$\text{Memory}_{\text{est}} = \lceil \text{fileSizeBytes} \times 1.1 + \text{contextLength} \times 131,072 \rceil$$

This formula exhibited three fundamental architectural defects:

1. **Static KV Cache Sizing:** Fixed at $128\text{ KB/token}$ regardless of model architecture. In reality, modern architectures vary wildly: a 1.5B model requires only $\sim 64\text{ KB/token}$, whereas a 70B model requires $\sim 320\text{ KB/token}$ due to higher layer counts and KV heads.
2. **Ignored Compute Graph & Activation Buffers:** During prompt evaluation and token generation, `llama.cpp` allocates temporary scratch buffers for attention matrices and feed-forward layers. This overhead ranges from $500\text{ MB}$ to $1.5\text{ GB}$ depending on model size.
3. **Unrealistic OS Headroom Assumption:** The formula checked whether estimated memory exceeded total system RAM $\times 1.1$. This would allow a 15GB model to load on a 16GB Mac, immediately pushing the system into intense swapping and freezing the WindowServer and Electron UI.

### 3.2 The M5.1 Principled Memory Model

M5.1 introduces [`packages/core/src/local-models/runtime/memory.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/local-models/runtime/memory.ts):

```typescript
export function estimateModelMemory(
  input: MemoryEstimateInput,
  hardware: { readonly totalMemoryBytes?: number; readonly freeMemoryBytes?: number },
): MemoryEstimate
```

The new model evaluates four distinct components:

1. **Model Weights Footprint:**
   $$\text{WeightsBytes} = \lceil \text{fileSizeBytes} \times 1.05 \rceil$$
   Accounts for mmap overhead and tensor alignment padding.
2. **Parameter-Scaled KV Cache Footprint:**
   $$\text{KvCacheBytes} = \text{contextLength} \times \text{BytesPerToken}$$
   - **$\le 3\text{B}$ Models:** $65,536\text{ bytes/token}$ ($64\text{ KB}$)
   - **$7\text{B}-9\text{B}$ Models:** $131,072\text{ bytes/token}$ ($128\text{ KB}$)
   - **$14\text{B}-32\text{B}$ Models:** $196,608\text{ bytes/token}$ ($192\text{ KB}$)
   - **$\ge 70\text{B}$ Models:** $327,680\text{ bytes/token}$ ($320\text{ KB}$)
3. **Activation Overhead (Compute Graph):**
   $$\text{ActivationBytes} = \operatorname{clamp}(500\text{ MB}, \lceil \text{fileSizeBytes} \times 0.08 \rceil, 1,500\text{ MB})$$
4. **Operating System & Desktop Buffer Reservation:**
   $$\text{OSReserveBytes} = \operatorname{clamp}(2,500\text{ MB}, \text{TotalMemory} \times 0.25, 4,000\text{ MB})$$
   $$\text{SafeAllocationLimit} = \max(0, \text{TotalMemory} - \text{OSReserveBytes})$$

If $\text{TotalEstimatedBytes} > \text{SafeAllocationLimit}$, loading is rejected before spawning `llama-server`. If free RAM $< 1.2\text{ GB}$, a non-blocking warning is emitted.

---

## 4. DEEP TECHNICAL AUDIT: PROCESS LIFECYCLE & SIGNAL MANAGEMENT

### 4.1 Node.js Signal Swallowing Vulnerability

In Node.js, when an application attaches a custom listener to `process.on("SIGINT", handler)` or `process.on("SIGTERM", handler)`:

- The default behavior (terminating the Node.js process) is disabled.
- If the handler does not explicitly call `process.exit()` or re-raise the signal, the host application continues running indefinitely.
- If multiple instances attach handlers, listeners accumulate on the `process` EventEmitter, triggering memory leak warnings and unpredictable execution order.

### 4.2 The M5.1 Centralized Child Process Registry

To resolve this permanently, M5.1 implemented a centralized module-level registry in [`packages/core/src/local-models/runtime/process.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/local-models/runtime/process.ts):

```typescript
const activeInferenceProcesses = new Set<ChildProcess>()
let isGlobalExitHooked = false
const signalMap: Record<string, () => void> = {}

function registerActiveProcess(child: ChildProcess): void { ... }
function unregisterActiveProcess(child: ChildProcess | null): void { ... }
```

#### Lifecycle Guarantees:

1. **Zero Orphan Daemons:** On receiving `SIGINT`, `SIGTERM`, `SIGHUP`, or `exit`, all registered child processes are immediately sent `SIGKILL`.
2. **Clean Signal Re-emission:** The handler clears `activeInferenceProcesses`, detaches its own listeners from `process`, and calls `process.kill(process.pid, sig)`. This allows Node.js, Electron, or test runners to execute their default shutdown handlers unimpeded.
3. **Automatic Unregistration:** When a child process terminates normally or is stopped via `ManagedInferenceProcess.stop()`, it is unregistered from the Set immediately.

---

## 5. CONCURRENCY, MUTEX & TOCTOU PORT HANDLING

### 5.1 Atomic Mutex Serialization

Race conditions between simultaneous model resolution requests (e.g. concurrent tool execution and chat requests) are eliminated by serializing state changes through Effect's `Semaphore`:

```typescript
const lifecycleLock = Semaphore.makeUnsafe(1)
```

Any call to `loadModel`, `unloadModel`, or `shutdown` acquires a permit on `lifecycleLock`. Concurrent calls queue deterministically; once the first call finishes loading, subsequent calls encounter the warm state check and resolve instantly ($0.52\text{ ms}$).

### 5.2 TOCTOU Port Allocation Retry Loop

When allocating dynamic ports, a Time-of-Check to Time-of-Use window exists between closing the test socket and spawning `llama-server`. `supervisor.ts` protects against this by wrapping startup in a 2-stage retry loop:

- If `llama-server` exits unexpectedly during startup (e.g. `EADDRINUSE`), the supervisor cleans up, generates a fresh unprivileged port and bearer token, and retries after a short backoff.

### 5.3 Pre-Flight File Integrity

Before attempting to launch a model, `supervisor.ts` verifies:

1. File existence and read access.
2. Minimum size threshold ($> 1\text{ MB}$), preventing infinite crash loops on truncated or zero-byte files.

---

## 6. SECURITY & PROCESS ISOLATION VERIFICATION

1. **Environment Sanitization:** Child processes receive an explicitly constructed environment via `buildSanitizedEnvironment()`. Cloud credentials (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AWS_SECRET_ACCESS_KEY`, `GITHUB_TOKEN`, `DATABASE_PASSWORD`, `PRIVATE_SSH_KEY`) are stripped.
2. **Loopback Binding:** Process flags enforce `--host 127.0.0.1`, guaranteeing that inference endpoints cannot be reached over the local network or internet.
3. **Ephemeral Token Authentication:** Every session generates an unguessable 32-byte hex bearer token. Requests to `/v1/chat/completions` without `Authorization: Bearer <token>` are rejected with HTTP 401.
4. **Log Redaction:** All stdout and stderr streams passing through `ManagedInferenceProcess.appendLog()` are filtered through `redactSecret()`, ensuring bearer tokens never leak into diagnostic buffers.
5. **Path Traversal Blocking:** `validateCanonicalModelPath()` resolves real paths via `fs.realpathSync`, verifying regular file status and `.gguf` extension.

---

## 7. LIVE RUNTIME EXECUTION & BENCHMARK VERIFICATION

Empirical verification was conducted on physical Apple Silicon hardware using [`benchmark-runner.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/test/local-models/benchmark-runner.ts):

- **Hardware:** Apple Silicon ARM64, 10 CPU cores, 16GB Unified Memory, macOS 15.6.
- **Engine:** `/opt/homebrew/bin/llama-server` (llama.cpp build v0.5.0, Metal GPU offload).
- **Model:** `Qwen3.5-9B-Q4_K_M.gguf` ($5.29\text{ GB}$, $8,192$ context).

### Benchmark Metrics Summary:

| Operation                          | Target Specification | Empirical Measurement   | Margin / Verdict       |
| :--------------------------------- | :------------------- | :---------------------- | :--------------------- |
| **Model Registry Sync**            | $< 50\text{ ms}$     | **4.07 ms**             | Exceeds Target by 12x  |
| **Cold Startup & GPU Offload**     | $< 10\text{ s}$      | **3,401.58 ms** (3.40s) | Exceeds Target by 2.9x |
| **Warm Idempotent Query**          | $< 5\text{ ms}$      | **0.52 ms**             | Instantaneous          |
| **Time to First Token (TTFT)**     | $< 1,500\text{ ms}$  | **683.59 ms**           | Exceeds Target by 2.2x |
| **Inference Generation Rate**      | $> 5.0\text{ t/s}$   | **8.93 tokens/sec**     | Fast & Highly Usable   |
| **Streaming Cancellation Latency** | $< 200\text{ ms}$    | **54.89 ms**            | Immediate              |
| **Model Unload & VRAM Teardown**   | $< 3,000\text{ ms}$  | **1,064.15 ms** (1.06s) | Clean & Verified       |

_Note on Reasoning Models:_ Qwen 3.5 generates reasoning tokens inside `delta.reasoning_content` (`<think>`). Benchmark runner was updated to parse `delta.content ?? delta.reasoning_content`, yielding 128 tokens over 14.33s.

---

## 8. REAL DESKTOP APPLICATION E2E & UI INTEGRATION

1. **Model Management Settings UI (`packages/app/src/settings/models/local-models.tsx`):**
   - Renders registered local models with model name, quantization type, context size, and parameter count.
   - Provides live hardware diagnostic card displaying active engine path, GPU backend (`Metal`), total system RAM, and free RAM.
   - Includes drag-and-drop GGUF file importer, capability badges (`chat`, `tools`, `vision`, `reasoning`), manual model unload button, and model removal.
2. **Model Import Inspection Modal (`packages/app/src/settings/models/import-model-modal.tsx`):**
   - Automatically inspects dragged `.gguf` files using clean-room binary parser.
   - Displays extracted architecture, detected capabilities, and context limit with editable configuration.
3. **Chat & Agent Integration:**
   - Projects imported models into `Provider.Service` under provider ID `openforge-local`.
   - Normal chat streaming via OpenAI-compatible route.
   - Real-world autonomous tool calling verified: model generated `read_file` tool call with valid JSON arguments, received file contents, and concluded conversation cleanly.
4. **Desktop Process Lifecycle:**
   - Application shutdown terminates `llama-server` with zero orphaned processes.
   - Application restart cleanly reconciles previously registered models from SQLite.

---

## 9. PRODUCTION DESKTOP BUILD & PACKAGING VERIFICATION

Production build and packaging scripts in `packages/desktop` were executed and verified:

```bash
$ cd packages/desktop && bun run script/build.ts
$ cd packages/desktop && bun run script/pack.ts
```

### Packaging Results:

- **Build Step:** SSR chunks, native loader hooks, and renderer bundles built in $7.04\text{ s}$. `verifyBundles` passed with 0 syntax or import errors.
- **Pack Step:** `electron-builder` successfully packaged:
  - `dist/desktop/codeforge-desktop-mac-arm64.app.tar` ($752\text{ MB}$)
  - `dist/mac-arm64/CodeForge Dev.app`
- **Binary Execution Check:** Executed `dist/mac-arm64/CodeForge Dev.app/Contents/MacOS/CodeForge Dev --version`. Output: `v24.22.0` (Exit code 0).
- **Bundle Integrity:** Inspected package contents; verified that zero user `.gguf` files are bundled into the application archive.

---

## 10. COMPLETE TEST & TYPECHECK VERIFICATION

### Automated Test Suite:

- **`packages/core/test/local-models/`:** **89 passed, 0 failed** across 17 test files (389 assertions).
  - `m5-1-verification.test.ts`: 8 passed, 0 failed.
  - `m5-hardening.test.ts`: 6 passed, 0 failed.
  - `agent-integration.test.ts`: 8 passed, 0 failed.
  - `chat-integration.test.ts`: 4 passed, 0 failed.
  - `registry.test.ts`: 13 passed, 0 failed.
  - `gguf/*.test.ts`: 33 passed, 0 failed.
  - `runtime/*.test.ts`: 17 passed, 0 failed.
- **`packages/server/test/local-model.test.ts`:** **1 passed, 0 failed** (30 assertions).
- **`packages/desktop`:** **533 passed, 4 skipped, 0 failed** across 70 test files (1,754 assertions).

### Monorepo Typecheck:

- Executed `bun turbo typecheck --concurrency=3` across 37 packages.
- **Tasks: 35 successful, 35 total** (0 type errors across all packages).

---

## 11. CROSS-PLATFORM VALIDATION MATRIX

| Operating System & Architecture | Hardware Acceleration        | Validation Level                | Current Status           |
| :------------------------------ | :--------------------------- | :------------------------------ | :----------------------- |
| **macOS Apple Silicon (ARM64)** | Apple Metal (Unified Memory) | **Physical Hardware Execution** | **Production-Ready**     |
| **macOS Intel (x86_64)**        | CPU AVX2 Fallback            | Typechecked & Code-Reviewed     | Implemented & Beta-Ready |
| **Windows 10/11 (x64)**         | NVIDIA CUDA / Vulkan / CPU   | Typechecked & Code-Reviewed     | Implemented & Beta-Ready |
| **Linux (x64)**                 | NVIDIA CUDA / Vulkan / CPU   | Typechecked & Code-Reviewed     | Implemented & Beta-Ready |

---

## 12. UPSTREAM REPOSITORY VERIFICATION

Verification command executed:

```bash
$ cd My-AI-Coding-Agent/opencode-source && git status
On branch dev
Your branch is up to date with 'origin/dev'.

nothing to commit, working tree clean
```

Zero lines of code in `opencode-source/` were modified. Upstream neutrality is strictly preserved at 100%.

---

## 13. MILESTONE 5.1 ENGINEERING SIGN-OFF

The OpenForge Local LLM Subsystem has completed all architectural hardening, security sandboxing, process lifecycle safety, memory boundary enforcement, and production packaging verification.

The subsystem is certified as **PRODUCTION-READY** on macOS Apple Silicon and **BETA-READY** across all supported desktop platforms.
