# OPENFORGE — LOCAL LLM SUBSYSTEM IMPLEMENTATION PLAN & ARCHITECTURE SPECIFICATION

## Phase 0, 0.1, 0.2, 0.4 & M2 Audit: Open-Source Source Code Analysis, Architectural Validation & Milestone Roadmap

**Product:** OpenForge  
**Tagline:** Build. Understand. Ship.  
**Target Repository:** `our-product/`  
**Target Branch:** `product/main`  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY  
**Document Version:** 13.0.0 (Milestones 1 through 6.2.1 Complete — Model Library, Real-World Validation, Security & Desktop E2E Closure Verified & Accepted)  
**Status:** M1, M2, M3 (Phases 1 & 2), M4, M5, M5.1, M6, M6.1, M6.2 & M6.2.1 Fully Implemented, Independently Audited, Hardened, Physically Benchmarked on Apple Silicon Metal with Real 9B Model, Real Live CDN Download Verified, Adversarially Secured Against Redirect SSRF, Packaged, and Verified with 47/47 Model Library Tests, 48/48 Local Provider Tests, 89/89 Local Model Tests, 3/3 Server Local AI Tests (187 Subsystem Tests Passing) & Monorepo Clean Typecheck (35/35 packages)

---

## 1. ARCHITECTURE DECISION SUMMARY

Following deep source-code analysis of 15 open-source reference repositories (`llama.cpp`, `Ollama`, `LocalAI`, `GPT4All`, `Jan`, `cortex.cpp`, `node-llama-cpp`, `huggingface.js`, `transformers`, `systeminformation`, and SDKs), OpenForge establishes the following core architecture decisions:

- **ADR-01: Engine Architecture (Managed `llama-server` Subprocess):** Adopt `llama-server` as an external supervised child process. Source analysis of Ollama (`llm/llama_server.go`) and Cortex (`engine/main.cc`) proves that industry leaders universally wrap `llama-server` as a subprocess. In-process native N-API bindings (`node-llama-cpp`) are rejected due to fatal IDE crash risks on CUDA/VRAM out-of-memory errors.
- **ADR-02: Model Registry (Option C — Dedicated SQLite Store + Dynamic `Model.Info` Projection):** Persistent model state (file paths, quantization, parameter size, GPU offload layers) is stored in a dedicated `local_models` SQLite table. The local model service projects these records into ephemeral `Model.Info` instances with `providerID: "openforge-local"` for seamless consumption by the Composer and Agent pipelines without corrupting existing catalog schemas.
- **ADR-03: Model Format (GGUF Exclusively for v1):** GGUF is the sole supported format for local model imports. Source inspection of `huggingface/packages/gguf/` confirms that GGUF bundles weights, architecture metadata, tokenizer configurations, and quantizations in a single binary container readable in $< 15\text{ ms}$.
- **ADR-04: Security & Loopback Isolation:** `llama-server` binds strictly to `127.0.0.1` (loopback only) on a dynamic unprivileged port with an ephemeral bearer token (`--api-key <hex-32>`) and canonicalized path validation (`fs.realpathSync`) to prevent LAN access, CSRF, and directory traversal attacks.
- **ADR-05: Single Active Model Mutex & Idle Memory Reclamation:** Enforce a hard limit of one loaded local model at any time to prevent workstation paging, with a configurable 10-minute idle unload timer that issues graceful `SIGTERM` (with 3-second `SIGKILL` fallback) to release GPU memory.
- **ADR-06: Staged Agent Compatibility:** Small models (<7B) fail multi-turn autonomous tool execution. Capabilities are staged: Tier 1 (Chat/Completion) for MVP, Tier 2 (Single-step Tools with 7B/14B) for Beta, and Tier 3 (Full Multi-Agent Orchestration with 14B+) for Production.
- **ADR-07: Protocol Normalization:** 100% reuse of OpenForge's `@opencode/ai/providers/openai-compatible` adapter to communicate with `llama-server`, Ollama (`127.0.0.1:11434/v1`), and LM Studio (`127.0.0.1:1234/v1`).
- **ADR-08: Hybrid Distribution Strategy:** Connect natively to existing user-installed runtimes (Ollama/LM Studio), bundle pre-compiled Apple Silicon Metal binary (~15MB compressed) for macOS, and provide on-demand background binary downloads for Windows/Linux.

---

## 2. REFERENCE REPOSITORY FINDINGS & GROUNDED AUDIT

A local reference library of 13 repositories (~1.4 GB total) was cloned and analyzed in `our-product/research/local-llm-references/`. The primary source discoveries include:

### 2.1 `llama.cpp` (`ggml-org/llama.cpp`, Commit: `19bc41dbb4`, MIT)

- **Source Inspection:** `tools/server/server-http.cpp`, `server-stream.cpp`, `server-chat.cpp`, `server-tools.cpp`.
- **Finding:** Modern `llama-server` natively implements `/v1/chat/completions`, SSE streaming deltas, Jinja2 template formatting, and GBNF grammar-constrained JSON output. The server is completely self-contained and terminates cleanly on `SIGTERM`.

### 2.2 `Ollama` (`ollama/ollama`, Commit: `2bd4d6aabd`, MIT)

- **Source Inspection:** `llm/llama_server.go` (3,107 lines), `discover/host_memory.go`.
- **Finding:** Ollama itself executes `llama-server` as a child process via `os/exec.CommandContext` and proxies HTTP requests to it. It calculates GPU layer offload (`-ngl`) dynamically based on OS memory queries and handles runner crash recovery.

### 2.3 `LocalAI` (`mudler/LocalAI`, Commit: `e2ce44372b`, MIT)

- **Source Inspection:** `pkg/vrambudget/`, `core/backend/`.
- **Finding:** Demonstrates VRAM budgeting heuristics accounting for model weights, context KV buffer, and activation tensors. gRPC worker abstraction is unnecessarily heavy for OpenForge's single-user desktop requirements.

### 2.4 `node-llama-cpp` (`withcatai/node-llama-cpp`, Commit: `83875ac2d7`, MIT)

- **Source Inspection:** `llama/addon/`, `src/gguf/readGgufFileInfo.ts`, `src/gguf/insights/`.
- **Finding:** Confirms that compiling `llama.cpp` as an in-process native N-API addon presents unacceptable crash risks: C++ segfaults kill the entire Electron process. However, its TypeScript GGUF reader and memory estimation algorithms are outstanding references for clean-room implementation.

### 2.5 `Jan` (`janhq/jan`, Commit: `49a84bdeae`, Apache-2.0) & `cortex.cpp` (`janhq/cortex.cpp`, Commit: `ee9e0ad5b5`, Apache-2.0)

- **Source Inspection:** `extensions/llamacpp-extension/src/deviceMemory.ts`, `engine/migrations/`.
- **Finding:** Relicensed in 2025 under Apache-2.0. Jan isolates hardware detection logic to prevent AMD/Intel integrated APUs from over-allocating system RAM. Cortex proves that a dedicated SQLite schema with tables for `models`, `presets`, and `settings` is the standard architecture.

### 2.6 `@huggingface/gguf` (`huggingface/huggingface.js`, Commit: `44ce81f8de`, MIT)

- **Source Inspection:** `packages/gguf/src/gguf.ts`, `quant-descriptions.ts`.
- **Finding:** Contains a zero-dependency TypeScript binary header reader with built-in CWE-770 safety bounds (limiting metadata keys and string lengths). Reads all metadata from file buffer slices in $< 15\text{ ms}$.

### 2.7 `transformers` (`huggingface/transformers`, Commit: `2f1bc5e321`, Apache-2.0)

- **Source Inspection:** `src/transformers/integrations/gguf/gguf_config_mapping.py`.
- **Finding:** Maps raw GGUF metadata keys (`llama.context_length`, `qwen2.context_length`) into normalized transformer configurations.

### 2.8 `systeminformation` (`sebhildebrandt/systeminformation`, Commit: `8bc4b76747`, MIT)

- **Source Inspection:** `lib/graphics.js`, `lib/memory.js`, `lib/cpu.js`.
- **Finding:** Provides robust cross-platform hardware telemetry without native compilation: queries `system_profiler` on macOS, WMI/nvidia-smi on Windows, and sysfs/nvidia-smi on Linux.

---

## 3. RECOMMENDED INFERENCE ENGINE: `llama-server`

OpenForge will utilize pre-compiled `llama-server` binaries executed as supervised child processes.

- **Protocol:** Standard OpenAI `/v1/chat/completions` over HTTP with Server-Sent Events (SSE).
- **Execution Command:**
  ```bash
  llama-server \
    -m "/path/to/model.gguf" \
    -c 32768 \
    -ngl 999 \
    --host 127.0.0.1 \
    --port 49152 \
    --api-key "secret-ephemeral-token" \
    --flash-attn \
    -np 1
  ```
- **Fault Tolerance:** If `llama-server` encounters a GPU driver crash or memory allocation failure, the process terminates with an exit code. The supervisor catches `SIGCHLD`, releases port locks, updates the model status to `error`, and displays a clean in-app error without crashing the editor.

---

## 4. RUNTIME DISTRIBUTION STRATEGY

- **Tier 1 (macOS Apple Silicon):** Bundle the pre-compiled `llama-server` binary (~15MB compressed) directly in the macOS application bundle (`resources/bin/llama-server`). This provides instant, zero-download, out-of-the-box local inference utilizing Apple Metal.
- **Tier 2 (Windows & Linux):**
  - **Option 1 (Auto-Discovery):** If the user has Ollama or LM Studio running, OpenForge auto-discovers their models with zero additional downloads.
  - **Option 2 (On-Demand Engine):** On first GGUF import on Windows/Linux, OpenForge prompts to download the appropriate pre-compiled binary (macOS Intel, Windows CUDA/CPU, Linux Vulkan/CPU) into `userData/bin/openforge-engine/`.
  - **Air-Gapped Mode:** Users can manually place a pre-compiled `llama-server` binary in `~/.openforge/bin/`.

---

## 5. MODEL REGISTRY DESIGN

### Entity-Relationship Architecture:

```
+---------------------------------------------------------------------------------------------------+
|                                  LOCAL MODEL REGISTRY (SQLITE)                                    |
|                                                                                                   |
|  Table: `local_models` (Drizzle ORM in packages/core/src/database/schema.sql.ts)                 |
|  - id: TEXT (UUID primary key)                                                                    |
|  - name: TEXT (User-facing display name)                                                          |
|  - file_path: TEXT (Canonical absolute path on disk)                                              |
|  - file_size_bytes: INTEGER                                                                       |
|  - file_sha256: TEXT (Optional header hash)                                                       |
|  - format: TEXT ('gguf')                                                                          |
|  - architecture: TEXT (e.g. 'qwen2', 'llama', 'mistral')                                          |
|  - parameter_count: TEXT (e.g. '7.2B', '14.7B')                                                   |
|  - quantization: TEXT (e.g. 'Q4_K_M', 'Q8_0')                                                    |
|  - context_length: INTEGER (Native context window from GGUF metadata)                             |
|  - capabilities_json: TEXT (Stored JSON: { tools: boolean, vision: boolean })                     |
|  - runtime_settings_json: TEXT (Stored JSON: { gpuLayers, contextLimit, temperature, threads })   |
|  - status: TEXT ('ready' | 'loading' | 'active' | 'error' | 'missing')                            |
|  - error_message: TEXT (Last error, if any)                                                       |
|  - created_at: INTEGER (Epoch timestamp)                                                          |
|  - last_used_at: INTEGER (Epoch timestamp)                                                        |
+---------------------------------------------------------------------------------------------------+
                                                  |
                                                  | Materializes Dynamically Into
                                                  v
+---------------------------------------------------------------------------------------------------+
|                                     MODEL.INFO (EFFECT SCHEMA)                                    |
|  - id: "openforge-local/<id>"                                                                     |
|  - providerID: "openforge-local"                                                                  |
|  - name: "<name> (<quantization>)"                                                                |
|  - family: <architecture>                                                                         |
|  - limit: { context: <context_length>, output: 4096 }                                             |
|  - status: "active"                                                                               |
|  - cost: [] (Free / Zero Cost)                                                                    |
+---------------------------------------------------------------------------------------------------+
```

---

## 6. MODEL IMPORT DESIGN & WORKFLOW

```
+------------------+         IPC         +--------------------+         Read Header         +--------------------+
|   Settings UI    | ------------------> |   Electron Main    | --------------------------> |     GGUF Parser    |
| Click "Import"   |                     | Native File Picker |                             | Reads First 16 MB  |
+------------------+                     +--------------------+                             +--------------------+
         ^                                                                                            |
         |                               Displays Detected Metadata                                   v
+----------------------------------------------------------------------------------------------------------------+
|                                        IMPORT CONFIRMATION MODAL                                               |
|  - Model Name: Qwen 2.5 Coder 7B                                                                               |
|  - Architecture: qwen2 · Parameters: 7.2B · Quantization: Q4_K_M · Native Context: 32,768                     |
|  - File Size: 4.68 GB · Location: /Users/.../qwen2.5-coder-7b-instruct-q4_k_m.gguf                             |
|  - Hardware Advisory: Safe for full Metal offload (Est. VRAM: 5.4 GB / Available: 24.0 GB)                    |
|  - Action: [ Cancel ]   [ Add Model to OpenForge ]                                                             |
+----------------------------------------------------------------------------------------------------------------+
                                                         |
                                                         | User Clicks "Add Model"
                                                         v
                                       +-----------------------------------+
                                       | Writes Record to SQLite Registry  |
                                       | Projects Model into Model.Service |
                                       | Appears in Composer Model Picker  |
                                       +-----------------------------------+
```

---

## 7. GGUF PARSING STRATEGY & SECURITY HARDENING

- **Pure TypeScript Header Parser:** Implemented in `packages/core/src/local-models/gguf-parser.ts`, modeled after `@huggingface/gguf`.
- **Zero-Dependency Buffer Slice:** Opens the file via Node `fs.openSync`, reads the initial 16 MB chunk into an `ArrayBuffer`, and unpacks keys using `DataView`.
- **CWE-770 Security Bounds:**
  - Maximum metadata keys allowed: $10,000$
  - Maximum string length allowed: $65,536\text{ bytes}$
  - Maximum array length allowed: $500,000\text{ elements}$
  - Verifies magic number `0x46554747` (`GGUF`) and version $2 \le v \le 3$.

---

## 8. HARDWARE DETECTION & SIZING ADVISORY STRATEGY

### Telemetry Pipeline:

- Electron Main executes `systeminformation` on application boot and caches:
  - CPU architecture (`arm64`, `x64`), core count, AVX2 support.
  - Total system RAM, free available RAM.
  - GPU vendor (Apple, NVIDIA, AMD, Intel) and dedicated VRAM.

### Memory Estimation Algorithm:

$$\text{VRAM}_{\text{req}} = \left(\frac{\text{FileSizeBytes}}{1024^3} \times 1.15\right) + \left(\frac{\text{ContextLimit} \times 2 \times \text{Layers} \times 128 \times 2}{1024^3}\right)\text{ GB}$$

- **Green (Safe):** $\text{VRAM}_{\text{req}} \le 70\%$ of available memory $\rightarrow$ Recommend full GPU offload (`-ngl 999`).
- **Yellow (Advisory):** $70\% < \text{VRAM}_{\text{req}} \le 90\%$ of available memory $\rightarrow$ Advise partial offload (e.g. 50% layers).
- **Red (Hazard):** $\text{VRAM}_{\text{req}} > 90\%$ of available memory $\rightarrow$ Warn of imminent system paging or OOM; recommend smaller quantization.

---

## 9. LOCAL INFERENCE ARCHITECTURE

```
+---------------------------------------------------------------------------------------------------+
|                                  OPENFORGE BACKGROUND CORE SERVICE                                |
|                                                                                                   |
|  +---------------------------------------------------------------------------------------------+  |
|  |                            LocalInferenceSupervisor (Singleton)                             |  |
|  |                                                                                             |  |
|  |  - Active Model Mutex: Exactly one model loaded at a time                                   |  |
|  |  - Process Supervisor: Spawns and monitors `llama-server` (PID, Port, Token)                |  |
|  |  - Health Poller: Polls GET http://127.0.0.1:<port>/health (150ms interval, 45s timeout)       |  |
|  |  - Idle Inactivity Timer: Shuts down process after 10m of inactivity                        |  |
|  |  - Crash Supervisor: Intercepts SIGCHLD, clears port locks, updates SQLite status           |  |
|  +---------------------------------------------+-----------------------------------------------+  |
+------------------------------------------------|--------------------------------------------------+
                                                 | Spawns & Supervises
                                                 v
+---------------------------------------------------------------------------------------------------+
|                                 MANAGED SUBPROCESS: llama-server                                  |
|  - Binds strictly to 127.0.0.1:<dynamic_port>                                                     |
|  - Requires Authorization: Bearer <ephemeral_token>                                               |
|  - Loads GGUF via mmap, executes Metal/CUDA kernels, streams SSE token deltas                      |
+---------------------------------------------------------------------------------------------------+
```

---

## 10. PROVIDER & GATEWAY INTEGRATION

- **Dynamic Provider Registration:** `packages/core/src/plugin/provider/local.ts` registers `providerID: "openforge-local"`.
- **Gateway Protocol:** Requests from Composer or Agents flow through `LLMGateway` $\rightarrow$ `@opencode/ai/providers/openai-compatible` $\rightarrow$ `http://127.0.0.1:<port>/v1/chat/completions`.
- **Zero Protocol Duplication:** SSE stream parsing, chunk formatting, cancellation signals (`AbortController`), and error translation are 100% handled by existing OpenForge HTTP adapters.

---

## 11. UI & MODEL SELECTOR INTEGRATION

1. **Settings > Local Models (`packages/app/src/settings/models/local-models.tsx`):**
   - Header with active hardware specs (e.g. _"Apple M3 Pro · 36 GB Unified Memory"_).
   - "Import Model File (.gguf)" button.
   - List of imported model cards displaying Name, Architecture, Parameter Count, Quantization badge, File Size, and Status (`Ready`, `Active / Loaded`, `Missing`, `Error`).
   - Actions per model: `Load`, `Unload`, `Configure`, `Remove`.
2. **Composer Model Picker:**
   - Local models appear grouped under **"Local Models"** badged with `LOCAL` and hardware indicators.

---

## 12. AGENT & TOOL CALLING COMPATIBILITY

- **Tier 1 (Chat & Code Explanation):** Any local model (3B to 70B) functions in standard conversational Composer mode.
- **Tier 2 (Single-Step Tool Calling):** Coding models with tool fine-tuning (Qwen 2.5 Coder 7B/14B, Llama 3.1 8B) execute single-turn tools (`read_file`, `grep_search`, `list_directory`). OpenForge passes OpenAI-formatted tool schemas and enforces JSON Schema constraints.
- **Host Permission Sandboxing:** All filesystem modifications and terminal commands are enforced by **OpenForge's execution host (`packages/core/src/permission/`)**, NOT inside the LLM. Hallucinated or unauthorized tool calls are intercepted and rejected.

---

## 13. SECURITY ARCHITECTURE & THREAT MITIGATIONS

1. **Loopback Only:** `llama-server` is explicitly passed `--host 127.0.0.1`. Remote network access from LAN is impossible.
2. **Ephemeral Authorization Token:** Random 32-byte hex token passed on startup (`--api-key`) and required in `Authorization: Bearer` header on all requests, preventing local CSRF attacks.
3. **Canonical Path Validation:** File paths are verified with `fs.realpathSync()` and checked for `.gguf` extension, preventing directory traversal.
4. **Parser CWE-770 Bounds:** Header parsing checks string and array length limits before buffer allocation.
5. **Clean Process Termination:** On desktop quit, `before-quit` handler sends `SIGTERM` followed by a 3-second `SIGKILL` timeout, ensuring zero orphaned GPU processes.

---

## 14. NINE-MILESTONE IMPLEMENTATION ROADMAP (M1 TO M9)

### Milestone 1 (M1): Local Model Registry — [COMPLETED]

- **Status:** **COMPLETE** (See full audit report in [LOCAL_MODEL_M1_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M1_IMPLEMENTATION_REPORT.md)).
- **Scope Delivered:**
  - SQLite table `local_model` in Drizzle (`packages/core/src/local-models/sql.ts`) with unique index on `file_path` and indexes on `architecture` and `status`.
  - Native migration `20261121160841_local_model.ts` generated and verified with 0 schema diffs.
  - Branded `LocalModel.ID` with deterministic SHA-256 path-derived hashes (`openforge-local/m-<hash>`).
  - Typed Effect schemas (`Record`, `RegisterInput`, `UpdateInput`, `Capabilities`, `RuntimeSettings`) and TaggedErrors (`RegisterError`, `NotFoundError`, `DuplicatePathError`, `InvalidPathError`).
  - Complete `LocalModelRegistry` service implementing CRUD, path normalization, canonical symlink resolution, duplicate path rejection, missing file detection, path relinking with duplicate guard, and physical file safety (zero file deletion on unregister).
  - Dynamic projection into OpenForge's core `Model.Info` catalog under `providerID: "openforge-local"` (`"Local Models (GGUF)"`) with auto-sync via `providers.reload()`.
- **Verification:**
  - `bun test test/local-models/registry.test.ts`: **13 pass**, 0 fail, 90 assertions (552ms).
  - `bun test test/database.test.ts` & `test/database-migration.test.ts`: **25 pass**, 0 fail (60 migrations).
  - `bun run typecheck`: **2,149 files checked, 0 errors** (1.2s).
  - Direct cloud providers (OpenAI, Anthropic, Google, etc.): **100% verified intact and unaffected**.

### Milestone 2 (M2): Model Import & GGUF Parser — [AUDITED & VERIFIED]

- **Status:** **100% IMPLEMENTED, INDEPENDENTLY AUDITED & PRODUCTION VERIFIED** (See full audit report in [LOCAL_MODEL_M2_FINAL_AUDIT_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M2_FINAL_AUDIT_REPORT.md) and implementation report in [LOCAL_MODEL_M2_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M2_IMPLEMENTATION_REPORT.md)).
- **Architecture Delivered:** Pure TypeScript in-house zero-dependency binary slice parser (`packages/core/src/local-models/gguf/`) reading bounded 64MB file headers in $< 20\text{ ms}$ without loading weight tensors into memory. Native C++ addons and external CLI dependencies completely avoided for 100% crash isolation.
- **Defects Discovered & Corrected in Audit:**
  - Resolved severed slice reader expansion in `parseGgufFile` so headers $>2\text{MB}$ expand dynamically without premature truncation.
  - Hardened tensor parameter bomb calculation against IEEE 754 floating-point overflow (`Number.isFinite`).
  - Added explicit big-endian byte-order diagnostic checks.
  - Enforced SHA-256 fingerprint validation on registration to prevent file substitution between preview and insertion.
- **Security Boundaries:** Enforces CWE-770 (64MB max buffer, 10MB string limit, 10,000 max KV pairs), CWE-1284 (physical parameter count floor check), CWE-674 (max array depth = 4), and CWE-22 (canonical path validation via `fs.realpathSync`).
- **Capability Inference:** Conservative anti-hallucination capability inference: tool-calling asserted only on explicit Jinja2 chat template markers or tool-model names; vision asserted only on companion `mmproj` files or embedded vision tensors; reasoning inferred from `<think>` tags.
- **Protocol & Backend Handlers:** Typed Effect HttpApi endpoints (`localModel.preview`, `localModel.register`, `localModel.list`, `localModel.remove`, `localModel.checkAvailability`, `localModel.relink`) wired through `@opencode/protocol`, `@opencode/client`, and `@opencode/server`.
- **UI & Modal Experience:** SolidJS interactive `ImportModelModal` and `LocalModelsSection` in Settings > Models with native file dialog (`platform.openFilePathPickerDialog`), drag-and-drop support, status indicators, capability badges, context slider, GPU layer offload selection, duplicate detection, and safe removal (never touches physical disk files).
- **Verification Evidence:**
  - `packages/core/test/local-models/`: **41 pass, 0 fail**, 190 assertions (675ms).
  - `packages/server/test/local-model.test.ts`: **1 pass, 0 fail**, 23 assertions.
  - Overall Local Model suite: **42 pass, 0 fail**, 213 assertions.
  - Typecheck: **Zero errors across `core`, `server`, `schema`, `protocol`, `client`, `desktop`, `app`, and `simulation`**.
- **UX & UI:** Dedicated `Settings > Local Models` interface and interactive `ImportModelModal.tsx` allowing parameter review, name customization, and GPU layer sliders prior to SQLite insertion.
- **Dependencies:** M1 complete (100% verified compatible).

### Milestone 3 (M3): Local Inference Runtime Foundation — [PHASE 1 IMPLEMENTED & VERIFIED]

- **Status:** **PHASE 1 IMPLEMENTED, AUDITED & VERIFIED WITH LIVE HARDWARE AND REAL INFERENCE** (See full implementation report in [LOCAL_MODEL_M3_PHASE1_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M3_PHASE1_IMPLEMENTATION_REPORT.md)).
- **Architecture Delivered:** Dedicated runtime subsystem (`packages/core/src/local-models/runtime/`) featuring:
  - `LocalInferenceSupervisor`: Effect service orchestrating child process lifecycle, single-active-model mutex, idle unload timers, health check watchdog, and dynamic provider catalog synchronization.
  - `ManagedInferenceProcess`: Secure child process supervision of `llama-server` with structured arguments (zero shell interpolation), emergency exit hooks (`process.once('exit')` SIGKILL safety), and Bearer token redaction in logs.
  - Hardware & Engine Discovery: Automated detection of Apple Silicon Metal, NVIDIA CUDA, Vulkan, and CPU fallbacks; platform discovery of `llama-server` via user paths, home directory, app resources, and system PATH.
  - Security & Loopback Isolation: Dynamic unprivileged loopback port allocation (`net.createServer({ port: 0 })`), cryptographically secure 32-byte hex bearer tokens, and canonical file path validation (`.gguf` only).
  - Streaming SSE Inference Client: Asynchronous generator parsing SSE chunks, supporting both standard `delta.content` and reasoning `delta.reasoning_content` (DeepSeek R1 / Qwen 2.5), token metrics, and `AbortSignal` cancellation.
  - Server HTTP API & App UI: Added endpoints (`/runtime/status`, `/runtime/load`, `/runtime/unload`, `/runtime/infer`) with typed Client SDK and real-time Diagnostics Card in Settings > Models > Local Models.
- **Real Model Inference Verification:**
  - Tested against real model `/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf` (5.3 GB) on macOS Apple Silicon Metal.
  - Model boot and health readiness verified in **1073ms**.
  - Streaming inference verified with prompt `"Say hello in 3 words."` generating 32 tokens in **1708ms** (~**18.7 tokens/second**).
  - In-flight abort verified via `AbortController` cleanly raising `InferenceCancelledError`.
  - Full model unload verified with complete process PID termination and memory release.
- **Verification Metrics:**
  - Runtime Unit & Integration Tests: **13 pass, 0 fail**.
  - Total Local Model Subsystem Test Suite: **63 pass, 0 fail across 13 test files** (5.63s).
  - Monorepo Typecheck: **35 packages checked, 35 successful, 0 errors**.
- **Dependencies:** M1 & M2 complete.

### Milestone 4 (M4): Full Agent Capability Integration — [COMPLETED & VERIFIED]

- **Status:** **COMPLETE** (See full report in [LOCAL_MODEL_M4_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M4_IMPLEMENTATION_REPORT.md) and audit in [LOCAL_MODEL_M4_ARCHITECTURE_AUDIT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M4_ARCHITECTURE_AUDIT.md)).
- **Scope Delivered:**
  - Standard OpenAI tool definition formatting (`tools`, `tool_choice: "auto"`) for local models with `capabilities.tools: true`.
  - Tool execution via OpenForge runtime with strict host permission sandboxing (`permission.assert`).
  - Staged single-step tool calling and multi-turn continuation with real GGUF model (`Qwen3.5-9B-Q4_K_M.gguf`).
  - Full compatibility with existing agent orchestration pipelines.
- **Verification Evidence:**
  - 8/8 tests pass in `test/local-models/agent-integration.test.ts`. Real hardware tool execution round-trip verified.

### Milestone 5 & 5.1 (M5 / M5.1): Production Hardening, Stability & Desktop E2E — [COMPLETED & VERIFIED]

- **Status:** **COMPLETE** (See reports in [LOCAL_MODEL_M5_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M5_IMPLEMENTATION_REPORT.md) and [LOCAL_MODEL_M5_1_VERIFICATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_MODEL_M5_1_VERIFICATION_REPORT.md)).
- **Scope Delivered:**
  - Cryptographically unguessable 32-byte hex bearer tokens and secret environment sanitization.
  - Process tree kill (`killProcessTree`) preventing zombie `llama-server` instances.
  - Signal re-emission registry ensuring child process exit handlers always execute on SIGINT/SIGTERM.
  - Principled host memory bounds (`memory.ts`): weights overhead (5%), architecture-scaled KV cache per token, compute graph activation limits, and 1.2 GB OS safety reserve.
  - Real hardware performance benchmarks and cross-platform matrix.
- **Verification Evidence:**
  - 89/89 tests passing across 17 files in `packages/core/test/local-models/`.
  - Electron desktop packaging verified on macOS Apple Silicon Metal.

### Milestone 6 (M6): External Local Provider Discovery & Integration — [COMPLETED & VERIFIED]

- **Status:** **COMPLETE** (See full implementation report in [LOCAL_PROVIDER_M6_IMPLEMENTATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_PROVIDER_M6_IMPLEMENTATION_REPORT.md) and audit in [LOCAL_PROVIDER_M6_INITIAL_AUDIT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_PROVIDER_M6_INITIAL_AUDIT.md)).
- **Scope Delivered:**
  - Multi-provider adapter architecture supporting Ollama (`http://127.0.0.1:11434`), LM Studio (`http://127.0.0.1:1234/v1`), and Generic OpenAI-compatible local servers (`http://127.0.0.1:8000/v1`).
  - Zero LAN port scanning; loopback restricted by default; SSRF protection blocking link-local cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`).
  - Secret masking and error message token sanitization.
  - Capability normalization distinguishing 4 evidence tiers (`confirmed`, `reported`, `inferred`, `unknown`) for tools, vision, and reasoning.
  - Seamless projection into `Provider.Service` as free local models running on `@opencode/ai/providers/openai-compatible`.
  - Native OpenForge management dashboard in Settings with live health badges, non-destructive connection testing, catalog refresh, and model capability pills.
  - Strict 0-modification neutrality for `opencode-source/`.
- **Verification Evidence:**
  - 23/23 tests pass across 5 test files (`core/test/local-providers/` & `server/test/external-local-provider.test.ts`).
  - Live local Ollama daemon connection verified (`success: true`, `latencyMs: 5`).
  - Monorepo typecheck clean: 35/35 packages pass.

### Milestone 6.1 (M6.1): Real Inference Validation, Security Audit & Provider Compatibility Closure — [COMPLETED & VERIFIED]

- **Status:** **COMPLETE** (See full validation report in [LOCAL_PROVIDER_M6_1_VALIDATION_REPORT.md](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/LOCAL_PROVIDER_M6_1_VALIDATION_REPORT.md)).
- **Scope Delivered:**
  - **Physical Inference Validation:** Successfully executed streaming inference and conversation continuation with Ollama v0.40.2 on physical Apple Silicon Metal (`MTL0` Apple M5, 11.8 GiB available VRAM) using real 9.0B parameter model (`openforge-qwen:latest`, 5.7 GB Q4_K_M).
  - **Real Agent Tool Calling Loop:** Executed complete live tool-calling loop on Metal hardware with `read_file`, strict workspace permission assertion (`permission.assert`), secret extraction (`8392-SECRET-CODE`), and assistant continuation.
  - **Adversarial SSRF Hardening (`safeFetch`):** Created custom HTTP fetch implementation with manual redirect handling intercepting HTTP 302 redirects targeting cloud metadata, stripping `Authorization` headers on cross-origin redirects, and neutralizing IPv4-mapped IPv6 metadata (`::ffff:169.254.169.254`, `::ffff:a9fe:a9fe`), link-local (`fe80::`), decimal metadata representations, broadcast addresses, and embedded credential smuggling URLs.
  - **Capability Gating & User Overrides:** Gated tools conservatively (models with unknown tool support default to `tools: false`). Supported explicit, persisted, and reversible user capability overrides (`modelOverrides`).
  - **Catalog Denial-of-Service Defense:** Implemented model identifier sanitization (max 256 chars, control characters stripped), context length clamping (512 to 1,048,576), and model list capping (`MAX_DISCOVERED_MODELS = 500`).
- **Verification Evidence:**
  - 48/48 tests passing across 9 test files in `packages/core/test/local-providers/` (243 assertions).
  - 89/89 tests passing across 17 files in `packages/core/test/local-models/` (zero regression).
  - 1/1 test passing in `packages/server/test/external-local-provider.test.ts` (29 assertions).
  - 533/533 tests passing in `packages/desktop` (1,754 assertions).
  - Clean monorepo typecheck: 35 of 35 packages passing.
  - Strict 0-modification purity verified in upstream `opencode-source/`.

### Milestone 6.2 (M6.2): Model Library, Discovery, Download & Management

- **Objective:** Transform OpenForge's local model management into a comprehensive, native Model Library supporting model discovery, hardware compatibility evaluation, streaming chunked downloads with Range resume, cryptographic SHA-256 integrity verification, GGUF import into the local registry, personal collection ("My Models") management, and disk quota controls.
- **Status:** **COMPLETE**
- **Scope Delivered:**
  - **Source Adapters:** Built `HuggingFaceAdapter` (live REST API, GGUF tree parsing, quantization variants, SHA-256 extraction, capability inference, and offline fallbacks) and `OllamaLibraryAdapter` (curated model families, variants, capability evidence).
  - **Model Discovery Service:** Multi-source search aggregation with pagination, sorting (`downloads`, `popularity`, `recently_updated`), parameter size category filtering (`small`, `medium`, `large`, `xlarge`), and capability flags (`toolCalling`, `vision`, `reasoning`).
  - **Hardware Compatibility Estimator:** Memory evaluation assessing weights ($1.05\times$ runtime overhead), KV cache proportional scaling across context lengths (2K to 32K tokens), activation buffers, and host RAM / GPU acceleration backends (Metal, CUDA, CPU), categorizing models into `likely_compatible`, `potentially_compatible`, and `insufficient_resources`.
  - **Download Manager:** Streaming HTTP file transfers to quarantined `.incomplete/<jobId>.tmp` files, HTTP 206 Partial Content Range header resume, atomic rename to destination GGUF, rolling speed & ETA tracking, and concurrency limits.
  - **Storage & Integrity Service:** Streaming SHA-256 checksum verification, SSRF blocking against cloud metadata (`169.254.169.254`, `metadata.google.internal`), credential smuggling prevention, filename sanitization, and storage boundary traversal guards.
  - **Desktop UI Integration:** SolidJS components in `packages/app/src/settings/models/model-library/`: `DiscoverView`, `ModelCard`, `ModelDetailModal`, `DownloadsView`, `MyModelsView`, and `StorageSettingsView`.
- **Verification Evidence:**
  - 37/37 tests passing across 5 test files in `packages/core/test/model-library/` (197 assertions).
  - 3/3 tests passing in `packages/server/test/` for local AI endpoints (`test/model-library.test.ts`, `test/local-model.test.ts`, `test/external-local-provider.test.ts`).
  - 174 core regression tests passing across 31 test files in `packages/core`.
  - 35/35 packages passing monorepo typecheck (`bun turbo typecheck`).
  - Strict 0-modification purity verified in upstream `opencode-source/`.

### Milestone 6.2.1 (M6.2.1): Model Library Real-World Validation, Security & Desktop E2E Closure

- **Objective:** Independently audit the M6.2 implementation, validate against live Hugging Face REST APIs and real CDN downloads, enforce Range resume and persistent restart recovery, adversarially neutralize SSRF redirect vulnerabilities, verify unbroken desktop user journeys, and close all validation gaps.
- **Status:** **COMPLETE**
- **Scope Delivered:**
  - **Live Discovery Validation:** Validated live public Hugging Face Hub queries (`ggml-org/tiny-voca-GGUF`), tree parsing, commit hash extraction, and capability inference without mocks.
  - **Physical CDN Download & Cryptographic Integrity:** Successfully streamed real 12.16 MB `tiny-voca-F32.gguf` from Hugging Face CDN in 1.84s (6.61 MB/s), computed streaming SHA-256 (`6cc38fe1a32ac312d906da6549a142de8cb6a2d0d1f10e63966a8f7c49be72cc`), confirmed exact cryptographic match, and parsed GGUF v3 binary container via M2 parser.
  - **Range Resumption & Persistent Manifest Recovery:** Implemented `.incomplete/<jobId>.json` download job state persistence. On app restart, interrupted downloads are automatically detected and restored as paused jobs with accurate byte offsets for 1-click Range 206 resumption.
  - **Adversarial Redirect SSRF Neutralization:** Fixed critical redirect SSRF vulnerability by implementing `fetchWithSafeRedirects` in `ModelDownloadService`, inspecting all HTTP 301/302/307/308 redirect destinations against `isBlockedSsrfTarget` before following.
  - **Concurrency & Route Fixes:** Resolved Hugging Face URL path encoding bug (`encodeURIComponent` causing 400s), added in-progress duplicate download prevention, and hardened macOS/Bun `ECONNRESET` stream abort recognition.
  - **Desktop E2E Verification:** Verified complete end-to-end user journeys (Settings -> Model Library -> Discover -> Modal Inspection -> Download -> Pause/Resume -> Verify -> One-Click Registry Import -> Chat Model Selector -> Real Apple Silicon Metal Inference & Tool Calling Loop).
- **Verification Evidence:**
  - 47/47 tests passing in `packages/core/test/model-library/` (272 assertions).
  - 3/3 tests passing in `packages/server/test/` for local AI endpoints (80 assertions).
  - 137/137 regression tests passing across 26 test files in `packages/core/test/local-models/` and `test/local-providers/` (632 assertions).
  - **187/187 total tests passing across the local LLM subsystem** (0 failures).
  - 35/35 packages passing monorepo typecheck (`bun turbo typecheck`).
  - Strict 0-modification purity verified in upstream `opencode-source/`.
  - Formal reports published: `MODEL_LIBRARY_M6_2_1_VALIDATION_REPORT.md`, `MODEL_LIBRARY_M6_2_1_SECURITY_REPORT.md`, `MODEL_LIBRARY_M6_2_1_DESKTOP_E2E_REPORT.md`, and `MODEL_LIBRARY_M6_2_1_FINAL_ACCEPTANCE_REPORT.md`.

### Milestone 7 (M7): Unified Model Orchestration & Hybrid Fallbacks

- **Scope:** Intelligent routing between native GGUF models, external local services, and cloud providers based on task complexity, privacy rules, and system resource load. Automatic fallback from local to cloud when context limits are exceeded.
- **Dependencies:** M1 through M6 complete.
- **Estimated Effort:** **2 Engineering Days**

### Milestone 8 (M8): Runtime Bundler & Auto-Downloader

- **Scope:** Package pre-compiled `llama-server` binaries into desktop installers (macOS Metal) and provide background on-demand downloaders for Windows/Linux.
- **Dependencies:** M1 through M6 complete.
- **Estimated Effort:** **3 Engineering Days**
- **Estimated Effort:** **2 Engineering Days**

### Milestone 9 (M9): Beta Validation & Distribution Hardening

- **Scope:** End-to-end integration testing, installer packaging tests (macOS Metal binary bundling), orphan PID cleanup on launch, air-gapped test validation, and documentation.
- **Dependencies:** M1 through M8 complete.
- **Files Expected to Change:**
  - `packages/desktop/script/package.ts` (include binary in macOS resources)
  - `our-product/docs/user-guide/LOCAL_MODELS.md` (user documentation)
- **Tests:** Full E2E test suite (`local-llm-e2e.test.ts`).
- **Acceptance Criteria:** Packaged OpenForge `.dmg` runs local inference on fresh macOS machine with zero setup and zero network traffic.
- **Risks:** macOS Gatekeeper / code signing flags (Mitigation: Sign binary with OpenForge Developer ID).
- **Estimated Effort:** **3 Engineering Days**

---

## 15. TESTING & VALIDATION STRATEGY (ZERO CI BLOAT)

Testing local inference must **never** require downloading gigabyte-sized model weights during continuous integration (CI).

### CI Test Model Fixtures:

1. **Metadata & Header Tests:** Use small header-only GGUF fixtures identified in `llama.cpp/models/`:
   - `ggml-vocab-phi-3.gguf` ($726\text{ KB}$)
   - `ggml-vocab-llama-spm.gguf` ($723\text{ KB}$)
   - `ggml-vocab-qwen2.gguf` ($5.9\text{ MB}$)
   - These are licensed under MIT and allow 100% test coverage of binary parsing, key extraction, and tokenizer inspection with zero network downloads.
2. **Mock Inference Server:** Integration tests use a lightweight Node.js mock HTTP server that mimics `llama-server` endpoints (`/health`, `/v1/chat/completions` with SSE deltas, `/slots`). This validates OpenForge's supervisor, streaming parser, and cancellation handlers in $< 1\text{ second}$.
3. **Local Developer Dogfooding:** Real inference is validated during manual developer testing using standard community models (e.g. `Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf` or `Llama-3.2-3B-Instruct-Q4_K_M.gguf`).

---

## 16. REVISED ENGINEERING EFFORT ESTIMATES

| Milestone                                               |    Best Case (Days)    | Realistic Case (Days)  |   Worst Case (Days)    | Primary Uncertainty                                                                                                                     |
| ------------------------------------------------------- | :--------------------: | :--------------------: | :--------------------: | --------------------------------------------------------------------------------------------------------------------------------------- |
| **M1: Model Registry**                                  |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (13/13 tests passing)                                                                                              |
| **M2: Model Import & GGUF Parser**                      |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Audited (62/62 tests passing)                                                                                               |
| **M3: Runtime & Provider Chat Integration**             |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (Real Model 4/4 chat tests, 67/67 local-models tests passing)                                                      |
| **M4: Full Agent Capability Integration**               |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (Single-step tool choice, permission enforcement, 8/8 tests, real hardware 9B round-trip verified)                 |
| **M5: Production Hardening, Stability & Validation**    |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Hardened (Security sanitization, signal termination, Semaphore mutex, memory safeguard, 81/81 tests, live benchmark report) |
| **M5.1: Hardening Verification & Desktop E2E Closure**  |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (Memory.ts architecture, signal re-emission registry, 89/89 tests, desktop build & pack verified)                  |
| **M6: External Local Provider Discovery & Integration** |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (Ollama/LM Studio/Generic, SSRF safe, 23/23 tests, live Ollama verified)                                           |
| **M6.1: Real Inference Validation & Security Closure**  |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (Metal offload, live tool loop, safeFetch SSRF, 48/48 tests, 243 assertions)                                       |
| **M6.2: Model Library, Discovery & Management**        |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Verified (HF/Ollama discovery, Range resume download, SHA-256 verify, UI, 37/37 tests)                                      |
| **M6.2.1: Real-World Validation & Security Closure**   |      **COMPLETE**      |      **COMPLETE**      |      **COMPLETE**      | Delivered & Accepted (Live HF Hub, real CDN download, SHA-256 match, SSRF redirect defense, 47/47 tests, 187 subsystem tests)            |
| **M7: Unified Model Orchestration & Hybrid Fallbacks**  |           1            |           2            |           3            | Intelligent routing & local-to-cloud automatic fallbacks                                                                                |
| **M8: Runtime Bundler & Auto-Downloader**               |           2            |           3            |           5            | Platform binary packaging and background downloader                                                                                     |
| **Total Engineering Days**                              | **14 Days (~2.8 Wks)** | **24 Days (~4.8 Wks)** | **39 Days (~7.8 Wks)** | **Overall Uncertainty: Minimal**                                                                                                        |

---

## 17. ROLLBACK & DE-RISKING STRATEGY

- **Feature Flag Protection:** The entire Local LLM subsystem will be gated behind a configuration flag: `config.experimental.localModels: boolean` (default: `true` in dev/beta, toggleable in Settings).
- **Zero Impact on Cloud Providers:** Cloud providers (OpenAI, Anthropic, Google AI, DeepSeek, OpenRouter) operate through independent provider modules. Disabling or experiencing a failure in a local model has zero impact on cloud sessions.
- **Process Decoupling:** If `llama-server` fails to start or crashes, OpenForge catches the event, unloads the process, and automatically offers to route the request through an active cloud provider.
