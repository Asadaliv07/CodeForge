# Architecture Analysis: `Ollama`

**Repository:** `https://github.com/ollama/ollama`  
**Commit:** `2bd4d6aabd` (Branch: `main`)  
**License:** MIT  
**Category:** Core Inference Engine & Model Manager  
**Analyzed Source Directory:** `our-product/research/local-llm-references/core-inference/ollama`  

---

## 1. Actual Architecture
Ollama is a Go-based application that acts as a runtime supervisor, model repository manager, and HTTP proxy. Crucially, Ollama **does not implement an inference engine from scratch**; it embeds and supervises a custom `llama.cpp` runner (`llama-server`) as an external child process!

Ollama exposes a unified REST API on port `11434` for model pulling, manifest storage, model quantization conversion, and OpenAI-compatible `/v1/chat/completions`.

---

## 2. Major Subsystems & Source Files
- **Process Supervisor:** `llm/llama_server.go` — Wraps `llama-server` binary, manages process startup, pipes stdout/stderr, monitors health, and handles process termination.
- **Hardware & GPU Discovery:** `discover/host_memory.go`, `discover/cpu_windows.go`, `discover/vulkan_refine_windows.go` — Native OS probes to determine CPU cores, instruction flags, and GPU carve-outs.
- **Server HTTP Router:** `server/routes.go`, `server/model_resolver.go` — Dispatches `/api/chat`, `/api/tags`, `/api/show`, and `/v1/chat/completions`.
- **Model Manifest & Storage:** `manifest/`, `fs/gguf/` — Blob-based model storage (similar to Docker image layers) stored in `~/.ollama/models/blobs/`.

---

## 3. How Ollama Manages Inference
From `llm/llama_server.go` (lines 1-13):
Ollama launches `llama-server` as a subprocess with:
- `-m <path_to_gguf>`
- `-c <context_window>`
- `-ngl <gpu_layers>` (calculated dynamically from host memory)
- `--port <ephemeral_port>`
- `--flash-attn` (if hardware supports)

Ollama then forwards `/v1/chat/completions` requests from port `11434` directly to the active `llama-server` child process.

---

## 4. Hardware Detection & Memory Budgeting
- Ollama inspects host memory using `discover/host_memory.go`.
- If a model's estimated VRAM fits in the GPU, it sets `-ngl 999` (full offload).
- If VRAM is constrained, Ollama iteratively calculates the exact layer split that fits within 85% of free VRAM, placing remaining layers in system RAM.

---

## 5. Failure Handling & Idle Shutdown
- Ollama terminates the `llama-server` subprocess after a configurable idle duration (`OLLAMA_KEEP_ALIVE`, default: 5 minutes).
- If `llama-server` crashes due to a CUDA OOM, Ollama catches the `os/exec` exit event, restarts the runner with fewer GPU layers, and retries.

---

## 6. OpenForge Integration Strategy
- **External Discovery Integration:** OpenForge should automatically detect if Ollama is running on `http://127.0.0.1:11434/api/tags` and list user-downloaded models with zero configuration.
- **Architecture Reuse:** OpenForge's internal `LocalInferenceSupervisor` will adopt Ollama's proven child-process supervision pattern (`llama_server.go`) rather than reinventing a native binding.
- **What to Avoid:** Do not replicate Ollama's complex Docker-like blob storage system; OpenForge users want to point directly to `.gguf` files on their filesystem.

