# Comparative Architecture Matrix: Local LLM Projects

This matrix evaluates the 10 primary open-source systems investigated in Phase 0.2 across 26 technical and architectural dimensions.

---

## 1. Comprehensive System Comparison

| Technical Dimension | `llama.cpp` (`llama-server`) | `Ollama` | `LocalAI` | `GPT4All` | `Jan` | `cortex.cpp` | `node-llama-cpp` | OpenForge Strategy |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Primary Language** | C / C++ | Go | Go | C++ / Qt | TypeScript / Tauri | C++ | C++ / TypeScript | **TypeScript / Node / Electron** |
| **Execution Model** | Standalone Process | Standalone Daemon | Standalone Daemon | Desktop App | Desktop App | Standalone Daemon | In-Process N-API | **Managed Subprocess** |
| **GGUF Support** | ✅ Canonical Native | ✅ Canonical Native | ✅ Supported | ✅ Supported | ✅ Supported | ✅ Supported | ✅ Supported | **✅ Primary Target Format** |
| **Other Model Formats** | ❌ GGUF only | ⚠️ Modelfiles / GGUF | ✅ GGUF, SafeTensors | ❌ GGUF only | ❌ GGUF only | ⚠️ GGUF, ONNX | ❌ GGUF only | **❌ GGUF Exclusively for MVP** |
| **Header Parse Speed** | < 10 ms (mmap) | < 20 ms | < 50 ms | < 20 ms | < 15 ms | < 20 ms | < 12 ms | **< 15 ms via pure TypeScript** |
| **Model Registry** | ❌ None (CLI flags) | ✅ Internal Manifest | ✅ YAML Configs | ✅ JSON List | ✅ SQLite DB | ✅ SQLite DB | ❌ None | **✅ Dedicated SQLite Store** |
| **Direct File Import** | ✅ CLI `-m <path>` | ⚠️ Requires `ollama create`| ⚠️ Requires YAML config | ✅ GUI File Dialog | ✅ Drag & Drop | ⚠️ CLI / API import | ⚠️ Code API | **✅ Drag & Drop / File Dialog** |
| **Model Downloader** | ❌ None | ✅ Built-in CLI pull | ✅ Built-in Gallery | ✅ Built-in GUI | ✅ Built-in GUI | ✅ Built-in CLI/API | ❌ None | **⚠️ Deferred to post-v1** |
| **Model Storage** | Raw files anywhere | Layered Blobs in `~/.ollama`| `models/` directory | Dedicated App Dir | App Data Dir | App Data Dir | Raw files anywhere | **Zero-Copy In-Place Paths** |
| **Model Loading** | On process launch | On-demand per request | On-demand via gRPC | On user selection | On user selection | On `/v1/models/load` | On JS constructor | **Lazy Load on Selection** |
| **Model Unloading** | On process kill | Auto idle timeout | Auto idle timeout | On user unload | On user unload | On `/v1/models/unload` | On GC / cleanup | **Auto 10m Idle Timeout + Mutex** |
| **Crash Isolation** | 100% (Subprocess) | 100% (Subprocess) | 100% (gRPC Process) | ❌ In-Process C++ | 100% (Daemon/Plugin) | 100% (Subprocess) | ❌ **0% (In-Process N-API)** | **✅ 100% Subprocess Isolation** |
| **SSE Token Streaming** | ✅ Native HTTP/SSE | ✅ Native HTTP/SSE | ✅ Native HTTP/SSE | ⚠️ Custom Qt Signals | ✅ Native HTTP/SSE | ✅ Native HTTP/SSE | ⚠️ JS Callbacks | **✅ Native HTTP/SSE** |
| **Tool Calling Support** | ✅ Jinja + GBNF | ✅ Go Template + GBNF | ⚠️ Grammar wrappers | ❌ Limited | ⚠️ Basic | ⚠️ Basic | ⚠️ Custom wrapper | **✅ Jinja / GBNF + Host Sandbox** |
| **Structured Output** | ✅ JSON Schema / GBNF | ✅ JSON Schema format | ✅ JSON Schema | ❌ None | ⚠️ Basic | ⚠️ Basic | ✅ JSON Schema | **✅ OpenAI-compatible schema** |
| **Context Limits** | Configurable `-c` | Configurable `num_ctx` | Configurable | Configurable | Configurable | Configurable | Configurable | **Extracted from GGUF metadata** |
| **macOS Metal Offload** | ✅ Native Zero-Config | ✅ Native Zero-Config | ✅ Supported | ✅ Native | ✅ Native | ✅ Native | ✅ Native | **✅ Native Metal (-ngl 999)** |
| **Windows CUDA Offload** | ✅ Requires CUDA toolkit| ✅ Pre-packaged | ⚠️ Container/Driver | ✅ Bundled | ⚠️ Bundled/External | ⚠️ External | ⚠️ Compile required | **⚠️ External Ollama / On-Demand** |
| **CPU Fallback (AVX2)** | ✅ Automatic | ✅ Automatic | ✅ Automatic | ✅ Automatic | ✅ Automatic | ✅ Automatic | ✅ Automatic | **✅ Automatic AVX2 Fallback** |
| **Hardware Detection** | Internal `ggml` probes | Native Go OS probes | Native Go OS probes | Qt / C++ probes | `deviceMemory.ts` | Internal C++ | Internal C++ | **`systeminformation` (Electron)** |
| **Memory Advisories** | ❌ None (CLI flags) | ✅ Internal VRAM split | ✅ `vrambudget` | ✅ Min RAM labels | ✅ `fit-default.ts` | ⚠️ Basic | ✅ `insights` module | **✅ Sizing Advisory Heuristic** |
| **API Standard** | `/v1/chat/completions` | `/api/chat` + `/v1` | `/v1/chat/completions` | Custom Qt C++ API | `/v1/chat/completions` | `/v1/chat/completions` | Custom TS API | **OpenAI `/v1/chat/completions`** |
| **Electron Compatibility** | ✅ Complete (Loopback) | ✅ Complete (Loopback) | ✅ Complete (Loopback) | ❌ Incompatible (Qt) | ⚠️ Migrated to Tauri | ✅ Complete (Loopback) | ❌ **Severe ABI / Rebuild Risk** | **✅ Zero Electron ABI Risk** |
| **Packaging Overhead** | ~40–60 MB per binary | ~80 MB binary | ~250 MB | Full Desktop Installer | Full Desktop Installer | ~40 MB binary | Native addon compile | **On-Demand or ~15MB Metal** |
| **License** | **MIT** | **MIT** | **MIT** | **MIT** | **Apache-2.0** | **Apache-2.0** | **MIT** | **Clean Commercial Permissive** |
| **Integration Complexity** | **Low (Standard CLI/HTTP)** | **Low (HTTP Discovery)** | High (gRPC setup) | Extreme (Qt UI) | High (Tauri plugin) | Medium (Extra daemon) | High (Native compiler) | **Low / Optimal for OpenForge** |

---

## 2. Key Takeaways for OpenForge

1. **The Subprocess Pattern Wins Universally:** Every reliable tool in the ecosystem (Ollama, Cortex, Jan) executes inference in an isolated background process communicating via HTTP/SSE. The in-process N-API approach (`node-llama-cpp`) is fatally flawed for a desktop IDE due to non-catchable segmentation faults and VRAM out-of-memory crashes.
2. **Standardizing on OpenAI `/v1` Eliminates Glue Code:** Because `llama-server` natively implements `/v1/chat/completions`, OpenForge achieves 100% code reuse with its existing `@opencode/ai/providers/openai-compatible` adapter.
3. **Dedicated SQLite Store is Mandatory:** Tools that attempt to store model state in ephemeral configuration files suffer from synchronization bugs. Following Cortex and Jan by persisting local models in SQLite is the correct pattern.
4. **Zero-Copy In-Place Storage:** Unlike Ollama (which forces models to be converted and duplicated into Docker-like blob layers in `~/.ollama`), OpenForge developers want to download a `.gguf` anywhere (e.g. `~/Downloads/`) and use it immediately without duplicating 5–20 GB of disk space.

