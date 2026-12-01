# Architecture Analysis: `node-llama-cpp`

**Repository:** `https://github.com/withcatai/node-llama-cpp`  
**Commit:** `83875ac2d7` (Branch: `master`)  
**License:** MIT  
**Category:** Native Node.js Bindings & In-Process Inference  
**Analyzed Source Directory:** `our-product/research/local-llm-references/core-inference/node-llama-cpp`  

---

## 1. Actual Architecture
`node-llama-cpp` provides direct Node.js native bindings (N-API) to `llama.cpp`. It compiles `llama.cpp` C++ sources into a Node.js binary addon (`.node` file) using CMake and `node-addon-api`.

JavaScript callers interact with in-process C++ classes (`LlamaModel`, `LlamaContext`, `LlamaChatSession`) through V8 wrappers, invoking token evaluation directly on the Node event loop's worker threads.

---

## 2. Major Subsystems & Source Files
- **Native C++ Addon:** `llama/addon/` — C++ implementation wrapping `llama_model`, `llama_context`, and hardware backend initialization.
- **CMake & Prebuild System:** `llama/CMakeLists.txt`, `llama/xpack/` — Toolchain logic to compile platform-specific addons across Metal, CUDA, and CPU.
- **TypeScript Model Evaluator:** `src/evaluator/LlamaModel/` — High-level TypeScript wrapper managing context windows and generation tokens.
- **TypeScript GGUF Parser:** `src/gguf/` — Comprehensive TypeScript GGUF file reader (`readGgufFileInfo.ts`) with architecture insights and memory requirement estimations (`src/gguf/insights/`).

---

## 3. Critical Engineering Comparison: In-Process N-API vs. Managed Subprocess

| Architectural Dimension | `node-llama-cpp` (In-Process N-API) | `llama-server` (Managed Subprocess) | Impact on OpenForge |
|---|---|---|---|
| **Fault Isolation & Stability** | ❌ **Fatal:** A C++ segmentation fault or CUDA out-of-memory error immediately terminates the Node/Electron process without throwing a catchable JS exception. | ✅ **100% Isolated:** An out-of-memory error or crash exits only the child process. OpenForge catches the exit event, frees port locks, and alerts the user cleanly. | In an AI IDE, an inference crash must **never** crash the user's open editor, unsaved files, or active workspace. Subprocess is mandatory. |
| **Electron ABI Compatibility** | ❌ **High Friction:** Native addons must be compiled against exact Electron Node headers (`@electron/rebuild`). Every Electron version update risks breaking native addons. | ✅ **Zero Coupling:** A standalone native binary communicating over loopback HTTP has zero Electron ABI dependencies. | Guarantees friction-free desktop application packaging and updates. |
| **Process Cleanup & Leaks** | ⚠️ **Unpredictable:** C++ memory is freed only when V8 garbage collects native wrappers, which can delay VRAM reclamation. | ✅ **Deterministic:** Sending `SIGTERM` or `SIGKILL` to the child process instantly forces the OS kernel to reclaim 100% of GPU and system RAM. | Prevents workstation memory exhaustion. |
| **Protocol Standards** | ⚠️ **Proprietary:** Custom TypeScript methods for prompting and streaming. | ✅ **Universal Standard:** Standard OpenAI-compatible `/v1/chat/completions` HTTP/SSE protocol. | 100% code reuse of OpenForge's `@opencode/ai` provider pipeline. |

---

## 4. Architectural Decision for OpenForge
1. **Reject In-Process Native Addons:** OpenForge will **not** adopt `node-llama-cpp`'s native C++ N-API bindings for runtime inference due to unacceptable IDE crash risks.
2. **Reuse Parser & Insights Algorithms:** `node-llama-cpp`'s TypeScript GGUF reader (`src/gguf/readGgufFileInfo.ts`) and memory estimator (`src/gguf/insights/`) provide clean reference implementations for computing layer-by-layer VRAM requirements.

