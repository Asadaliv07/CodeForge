# OpenForge Local LLM Subsystem — License and Reuse Review

**Product:** OpenForge  
**Document:** Intellectual Property, Licensing & Open-Source Reuse Audit  
**Scope:** 15 Reference Repositories & Packages  
**Status:** Complete Legal & Architectural Review  

---

## 1. Executive Summary

This document audits the intellectual property and licensing terms of the open-source projects investigated in Phase 0.2. Every candidate is evaluated for commercial permissiveness, redistribution rights, attribution obligations, copyleft contamination risks, and bundling suitability for OpenForge.

### Summary Classification Table:
| Project | License | Permitted Commercial Use | Copyleft / Viral Terms | OpenForge Integration Classification |
|---|:---:|:---:|:---:|---|
| **`llama.cpp`** | **MIT** | Yes | None | **Safe candidate for separate-process integration (pre-compiled binary)** |
| **`Ollama`** | **MIT** | Yes | None | **Reference-only (architecture); safe for loopback HTTP integration** |
| **`LocalAI`** | **MIT** | Yes | None | **Reference-only (heuristics & VRAM budgeting algorithms)** |
| **`node-llama-cpp`** | **MIT** | Yes | None | **Reference-only (TypeScript GGUF parser patterns; in-process C++ rejected)** |
| **`GPT4All`** | **MIT** | Yes | None | **Reference-only (desktop model management UX)** |
| **`Jan`** | **Apache-2.0** | Yes | None | **Reference-only (hardware memory advisor heuristics & preset algorithms)** |
| **`cortex.cpp`** | **Apache-2.0** | Yes | None | **Reference-only (SQLite model schema design)** |
| **`@huggingface/gguf`** | **MIT** | Yes | None | **Safe candidate for dependency integration (or clean-room TypeScript parser)** |
| **`transformers`** | **Apache-2.0** | Yes | None | **Reference-only (GGUF configuration key translation tables)** |
| **`systeminformation`** | **MIT** | Yes | None | **Safe candidate for dependency integration (hardware telemetry)** |
| **`openai-node`** | **Apache-2.0** | Yes | None | **Reference-only (protocol contract & SSE chunk typing)** |
| **`ollama-js`** | **MIT** | Yes | None | **Reference-only (Ollama loopback API schema)** |
| **`lmstudio.js`** | **MIT** | Yes | None | **Reference-only (LM Studio local port discovery contract)** |

---

## 2. In-Depth Project Licensing Analysis

### 2.1 `llama.cpp` (`ggml-org/llama.cpp`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2023-2025 Georgi Gerganov and contributors.
- **Redistribution Rights:** Unrestricted redistribution of source and binary forms permitted with standard copyright notice and disclaimer.
- **Copyleft Obligations:** Zero. Permissive license.
- **Native Dependencies:** Requires platform C++ compilers and runtime libraries (`libc++`, Metal on macOS, CUDA runtime DLLs on Windows).
- **Bundling Assessment:** Distributing a pre-compiled `llama-server` binary alongside or inside OpenForge is legally safe under MIT terms, provided the `LICENSE` file is retained in the distribution directory.
- **Recommendation:** **Safe candidate for separate-process integration, subject to approval.**

### 2.2 `Ollama` (`ollama/ollama`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2023-2025 Ollama Inc.
- **Redistribution Rights:** Permissive MIT.
- **Copyleft Obligations:** Zero.
- **Assessment:** OpenForge will not bundle Ollama. Instead, OpenForge communicates with user-installed Ollama instances via unauthenticated loopback HTTP (`http://127.0.0.1:11434`). Under network-boundary isolation, no copyright or license transmission applies.
- **Recommendation:** **Reference-only; Safe for loopback HTTP integration.**

### 2.3 `LocalAI` (`mudler/LocalAI`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2023-2025 Ettore Di Giacinto (mudler).
- **Assessment:** While LocalAI is MIT, it pulls in diverse optional backend plugins (some of which have non-commercial or GPL terms). OpenForge will NOT bundle LocalAI or its container infrastructure. Its VRAM estimation heuristics serve as reference.
- **Recommendation:** **Reference-only.**

### 2.4 `node-llama-cpp` (`withcatai/node-llama-cpp`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2023-2025 Daniel Shenhav (Gilad).
- **Assessment:** The code is MIT. However, bundling `node-llama-cpp` requires compilation of native C++ N-API addons against Electron's Node runtime (`@electron/rebuild`), which presents severe crash hazards. Its TypeScript GGUF parser logic (`src/gguf/`) can be referenced for clean-room implementation.
- **Recommendation:** **Reference-only (in-process N-API rejected due to IDE stability risks).**

### 2.5 `GPT4All` (`nomic-ai/gpt4all`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2023-2025 Nomic AI.
- **Assessment:** Permissive MIT license. Useful reference for desktop model download management and UI layouts.
- **Recommendation:** **Reference-only.**

### 2.6 `Jan` (`janhq/jan`) & `cortex.cpp` (`janhq/cortex.cpp`)
- **SPDX Identifier:** `Apache-2.0`
- **Copyright:** (c) 2025 Menlo Research / Homebrew Computer Company.
- **Historical Context:** In early 2024, Jan was distributed under AGPLv3. In 2025, Menlo Research relicensed Jan and Cortex under **Apache-2.0**.
- **Copyleft Obligations:** Apache-2.0 is a permissive license that allows commercial use, modification, and redistribution, but requires explicit attribution, inclusion of the NOTICE file, and preservation of patent grants.
- **Assessment:** Because OpenForge maintains its own independent architecture, OpenForge will not import Jan/Cortex packages or binaries. Their hardware memory advisor heuristics (`deviceMemory.ts`) serve as an architectural reference.
- **Recommendation:** **Reference-only.**

### 2.7 `@huggingface/gguf` (`huggingface/huggingface.js`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) Hugging Face Inc.
- **Assessment:** Zero copyleft obligations. Provides pure TypeScript GGUF binary header parsing with built-in CWE-770 memory boundary checks.
- **Recommendation:** **Safe candidate for dependency integration, subject to approval (or clean-room implementation).**

### 2.8 `systeminformation` (`sebhildebrandt/systeminformation`)
- **SPDX Identifier:** `MIT`
- **Copyright:** (c) 2014-2025 Sebastian Hildebrandt.
- **Assessment:** Permissive MIT. Widely used across Electron and Node.js applications. Clean hardware telemetry without native compilation requirements.
- **Recommendation:** **Safe candidate for dependency integration, subject to approval.**

---

## 3. Model Weight Licensing & End-User Responsibilities

1. **Format vs. Weights:** The GGUF format itself is a neutral, unencumbered open standard.
2. **Third-Party Model Weights:**
   - Pre-trained models imported by users carry their own individual licenses (e.g., **Llama 3.1 Community License**, **Qwen Research & Commercial License**, **Apache-2.0 for Mistral / Gemma**).
   - OpenForge acts solely as an execution environment (like a web browser or Python interpreter). OpenForge does not host, re-license, or redistribute proprietary model weights.
   - User documentation must clearly display the license of any imported model.

---

## 4. Policy Directives for OpenForge

1. **No Code Copying:** Zero copy-pasting of source files from external repositories into `our-product/packages/`.
2. **Subprocess Boundary:** All local execution communicates across loopback HTTP/IPC boundaries, guaranteeing clean architectural and legal separation.
3. **Attribution File:** An `OPEN_SOURCE_LICENSES.md` or attribution section in OpenForge's About dialog will acknowledge all MIT/Apache-2.0 tools referenced in production.

