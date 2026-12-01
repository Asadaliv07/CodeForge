# OpenForge — Local LLM Open-Source Reference Library

This directory contains the local reference library of open-source projects, format specifications, and SDKs acquired to validate and inform the architecture of the **OpenForge Local LLM Subsystem**.

> [!IMPORTANT]
> **Strict Isolation Notice:**  
> The repositories in this directory are acquired for **research, architectural validation, and specification analysis only**.  
> None of these projects are linked into OpenForge's production workspace, package manager (`bun.lock`), Electron builder, or runtime bundle.  
> No source code has been copied into OpenForge.

---

## 1. Directory Structure

```text
our-product/research/local-llm-references/
├── README.md                           # This orientation and usage guide
├── repositories.json                   # Machine-readable inventory of all acquired repositories
├── LICENSE_AND_REUSE_REVIEW.md         # Comprehensive licensing, legal, and reuse analysis
├── core-inference/                     # Managed engines and native binding candidates
│   ├── llama.cpp/                      # Primary managed subprocess candidate (ggml-org/llama.cpp)
│   ├── ollama/                         # Subprocess supervision and model manager reference (ollama/ollama)
│   ├── localai/                        # Multi-backend and VRAM budget reference (mudler/LocalAI)
│   └── node-llama-cpp/                 # Native N-API bindings reference and GGUF parser (withcatai/node-llama-cpp)
├── desktop-applications/               # Production desktop AI client architectures
│   ├── gpt4all/                        # Desktop model discovery and C++ backend (nomic-ai/gpt4all)
│   ├── jan/                            # Desktop AI architecture & hardware memory advisor (janhq/jan)
│   └── cortex/                         # C++ local daemon and SQLite registry (janhq/cortex.cpp)
├── model-format/                       # GGUF format specifications, parsers, and mappings
│   ├── huggingface.js/                 # @huggingface/gguf TypeScript binary parser and CWE-770 limits
│   └── transformers/                   # GGUF metadata key and config mapping reference
├── hardware-detection/                 # Cross-platform hardware telemetry
│   └── systeminformation/              # CPU, RAM, and GPU/VRAM telemetry (sebhildebrandt/systeminformation)
├── api-compatibility/                  # OpenAI and local API client standards
│   ├── openai-node/                    # Official OpenAI SSE streaming and types
│   ├── ollama-js/                      # Official Ollama client SDK
│   └── lmstudio.js/                    # Official LM Studio client SDK
└── architecture-notes/                 # In-depth source code analysis documents
    ├── LLAMA_CPP_ANALYSIS.md
    ├── OLLAMA_ANALYSIS.md
    ├── LOCALAI_ANALYSIS.md
    ├── GPT4ALL_ANALYSIS.md
    ├── JAN_ANALYSIS.md
    ├── CORTEX_ANALYSIS.md
    ├── GGUF_ANALYSIS.md
    ├── HF_TRANSFORMERS_ANALYSIS.md
    ├── HF_JS_ANALYSIS.md
    ├── NODE_LLAMA_CPP_ANALYSIS.md
    ├── HARDWARE_DETECTION_ANALYSIS.md
    ├── API_COMPATIBILITY_ANALYSIS.md
    └── REPOSITORY_COMPARISON.md
```

---

## 2. Acquired Repositories Summary

| Category | Repository | Default Branch | Commit | Size | License | Status |
|---|---|---|---|---|---|---|
| **Core Inference** | `ggml-org/llama.cpp` | `master` | `19bc41dbb4` | 233 MB | MIT | Active |
| **Core Inference** | `ollama/ollama` | `main` | `2bd4d6aabd` | 80 MB | MIT | Active |
| **Core Inference** | `mudler/LocalAI` | `master` | `e2ce44372b` | 248 MB | MIT | Active |
| **Core Inference** | `withcatai/node-llama-cpp` | `master` | `83875ac2d7` | 50 MB | MIT | Active |
| **Desktop App** | `nomic-ai/gpt4all` | `main` | `b666d16db5` | 72 MB | MIT | Active |
| **Desktop App** | `janhq/jan` | `main` | `49a84bdeae` | 527 MB | Apache-2.0 | Active |
| **Desktop App** | `janhq/cortex.cpp` | `dev` | `ee9e0ad5b5` | 38 MB | Apache-2.0 | Active |
| **Model Format** | `huggingface/huggingface.js` | `main` | `44ce81f8de` | 21 MB | MIT | Active |
| **Model Format** | `huggingface/transformers` | `main` | `2f1bc5e321` | 133 MB | Apache-2.0 | Active |
| **Hardware** | `sebhildebrandt/systeminformation`| `master` | `8bc4b76747` | 6.5 MB | MIT | Active |
| **API** | `openai/openai-node` | `main` | `2442a0ca8a` | 27 MB | Apache-2.0 | Active |
| **API** | `ollama/ollama-js` | `main` | `c276d078ee` | 740 KB | MIT | Active |
| **API** | `lmstudio-ai/lmstudio.js` | `main` | `2f8b0782e9` | 4.5 MB | MIT | Active |

---

## 3. Key Research Findings & Architectural Validations

1. **Subprocess Isolation is Universally Adopted:**
   - Both **Ollama** (`llm/llama_server.go`) and **Cortex** (`engine/main.cc`) wrap `llama-server` as a dedicated subprocess communicating via HTTP/SSE.
   - None of the successful desktop tools run C++ llama.cpp in-process inside their main GUI/Node runtime.
2. **GGUF Header Parsing Does Not Require Large Dependencies:**
   - `@huggingface/gguf` (`model-format/huggingface.js/packages/gguf/src/gguf.ts`) reads GGUF metadata directly from file buffer slices in $<15\text{ ms}$ with built-in CWE-770 memory boundary checks.
3. **Hardware Telemetry on Desktop:**
   - Jan (`deviceMemory.ts`) demonstrates that unified memory on Apple Silicon and dedicated VRAM on NVIDIA/AMD must be detected using OS-level commands (matching `systeminformation`'s implementation).
4. **Licensing Safety:**
   - All 13 repositories are licensed under permissive **MIT** or **Apache-2.0** licenses. Jan and Cortex were relicensed under Apache-2.0 in 2025. There are no copyleft/GPL entanglements in the reference library.

---

## 4. How to Update or Re-Inspect References

To update the shallow clones without downloading commit histories:
```bash
git -C our-product/research/local-llm-references/core-inference/llama.cpp pull --depth 1
```

For complete architectural notes, refer to `architecture-notes/` and `repositories.json`.

