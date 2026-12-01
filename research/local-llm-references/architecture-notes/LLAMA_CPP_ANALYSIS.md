# Architecture Analysis: `llama.cpp`

**Repository:** `https://github.com/ggml-org/llama.cpp`  
**Commit:** `19bc41dbb4` (Branch: `master`)  
**License:** MIT  
**Category:** Core Inference Engine  
**Analyzed Source Directory:** `our-product/research/local-llm-references/core-inference/llama.cpp`  

---

## 1. Actual Architecture
`llama.cpp` is a high-performance, dependency-free C/C++ tensor inference engine built on top of `ggml`. It uses integer quantization (2-bit through 8-bit) and hardware-specific SIMD/matrix accelerators (Apple Metal, NVIDIA CUDA, AMD ROCm, Vulkan, SYCL, ARM NEON, and x86 AVX2/AVX-512).

The core subsystem for server deployments is `tools/server/` (formerly `examples/server`), which implements `llama-server`. `llama-server` is a multi-threaded HTTP/SSE server embedding `httplib` that provides OpenAI-compatible endpoints directly from compiled C++.

---

## 2. Major Subsystems & Source Files
- **Inference Core:** `include/llama.h`, `src/llama.cpp` — Context initialization, KV cache management, model tensor loading, and transformer forward evaluation.
- **HTTP Server:** `tools/server/server-http.cpp`, `server-http.h` — Request dispatching, route matching, authentication token validation, and CORS headers.
- **OpenAI Compatibility Layer:** `tools/server/server-chat.cpp`, `tools/server/server-models.cpp` — Translation of `/v1/chat/completions` JSON to internal completion tasks.
- **Streaming Pipeline:** `tools/server/server-stream.cpp`, `server-stream.h` — Server-Sent Events (SSE) token delta packaging with `data: {...}` lines.
- **Grammar & Tool Calling:** `tools/server/server-tools.cpp`, `common/grammar-parser.cpp` — Native Jinja template evaluation, GBNF grammar construction, and JSON Schema constraint enforcement.
- **GGUF Specification & Utilities:** `gguf-py/` — Python tools for converting PyTorch/SafeTensors checkpoints into GGUF and inspecting headers.

---

## 3. Model Loading & Lifecycle
- **Loading:** Via `llama_model_load_from_file()` in `src/llama.cpp`. The server maps tensors directly into virtual memory using `mmap()` (controlled via `--no-mmap`).
- **Layers Offload (`-ngl`):** Computes weight size per transformer layer and pushes weights to GPU memory (Metal buffers on macOS, CUDA device pointers on Windows/Linux).
- **Unloading:** The server process terminates its memory mapping on `SIGTERM` or `SIGINT`, invoking destructors that free all GPU buffers in $<500\text{ ms}$.

---

## 4. Metadata Storage & Inspection
- All model metadata is stored inside the binary **GGUF header** (magic number `0x46554747`).
- Extracted keys include:
  - `general.architecture`: Model family (e.g. `llama`, `qwen2`, `mistral`, `gemma2`).
  - `general.parameter_count`: Total parameters.
  - `*.context_length`: Maximum context tokens supported by training.
  - `tokenizer.chat_template`: Jinja2 template string used to format messages and tools.

---

## 5. Streaming & Cancellation
- **Streaming:** Implemented in `tools/server/server-stream.cpp`. For each sampled token, a chunk delta (`choices[0].delta.content`) is formatted and flushed to the HTTP socket.
- **Cancellation:** If the HTTP client drops the connection (or sends `POST /slots/<id>?action=cancel`), `llama-server` halts sampling, releases the active task slot in `server-context.cpp`, and halts GPU compute immediately.

---

## 6. Memory Management & Multi-Slot Context
- `llama-server` manages a fixed KV cache ring buffer (`-c <context_size>`).
- If multiple requests arrive, the server queues tasks or uses continuous batching across slots (`-np <slots>`). For OpenForge desktop, running single slot (`-np 1`) is optimal to minimize VRAM usage.

---

## 7. Exposed APIs
- `GET /health` / `GET /v1/health`: Returns HTTP 200 when ready, 503 when loading.
- `POST /v1/chat/completions`: Full OpenAI chat endpoint with `stream: true/false`, `tools`, and `response_format`.
- `GET /v1/models`: Returns currently loaded model ID and capabilities.
- `POST /slots`: Slot inspection and task cancellation.

---

## 8. OpenForge Integration Strategy
- **Integrate Directly (As Managed Subprocess):** Run `llama-server` as a supervised child process from OpenForge's background service.
- **What OpenForge Implements Independently:**
  - Fast TypeScript GGUF header parser (instant metadata without launching `llama-server`).
  - SQLite model registry.
  - Single active model mutex and idle auto-unload timer.
  - Sizing advisory heuristic before launching.
- **What is Unsuitable for OpenForge:**
  - Compiling `llama.cpp` directly as a native Node.js N-API C++ addon (crashes IDE on CUDA OOM).
- **Technical & Licensing Risks:**
  - MIT License: Safe for commercial use and redistribution.
  - Platform dependency: Pre-compiled binary must match host OS/architecture. macOS Metal is universally compatible; Windows requires separate CPU and CUDA builds.

