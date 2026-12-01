# Architecture Analysis: `Jan`

**Repository:** `https://github.com/janhq/jan`  
**Commit:** `49a84bdeae` (Branch: `main`)  
**License:** Apache-2.0 (Relicensed from AGPLv3 in 2025 by Menlo Research)  
**Category:** Desktop AI Application  
**Analyzed Source Directory:** `our-product/research/local-llm-references/desktop-applications/jan`  

---

## 1. Actual Architecture
Jan is an open-source, local-first conversational AI desktop application. Historically an Electron app, modern Jan has migrated to a **Tauri (Rust) + TypeScript** core (`src-tauri/` and `core/`), with an extensible plugin architecture where backends are loaded as modular extensions (`extensions/llamacpp-extension`, `extensions/mlx-extension`).

Jan's primary local inference engine is powered by Cortex (`cortex.cpp`) or direct llama.cpp execution through its Tauri hardware and inference plugins.

---

## 2. Major Subsystems & Source Files
- **Extension System:** `extensions/` — Dynamically loads backend providers.
- **Llama.cpp Extension:** `extensions/llamacpp-extension/src/` — Manages model settings, presets, and memory calculation.
- **Hardware Memory Engine:** `extensions/llamacpp-extension/src/deviceMemory.ts` — Cross-references GPU devices reported by `ggml-vulkan` and native OS sysfs/system_profiler to resolve true dedicated VRAM vs shared UMA memory.
- **Preset Sizing Logic:** `extensions/llamacpp-extension/src/fit-default.ts` — Algorithm that evaluates model parameters against device memory to select safe default context windows and GPU offload layers.
- **Core State & Persistence:** `core/src/` — File-based and SQLite persistence for threads, messages, and model catalog.

---

## 3. How Jan Evaluates Hardware & Memory
From `deviceMemory.ts`:
- **Integrated vs Dedicated GPUs:** On AMD APUs or Intel integrated graphics, Vulkan often reports total system RAM as "device-local". Jan intercepts this and queries OS sysfs / system APIs to detect the actual hardware carve-out, preventing massive memory paging.
- **Apple Silicon UMA:** Unified memory is detected as shared RAM, and Jan defaults to allocating up to 75% of available RAM to the active model.

---

## 4. Strengths & Lessons for OpenForge
- **Hardware Advisor Heuristics:** Jan's `fit-default.ts` and `deviceMemory.ts` provide battle-tested heuristics for preventing crashes on integrated GPUs and low-VRAM machines.
- **Extension Decoupling:** Isolating inference logic inside a dedicated provider module keeps the core UI responsive.

---

## 5. Unsuitable Aspects for OpenForge
- **Tauri Framework:** OpenForge is built on Electron and Node/Bun. OpenForge cannot use Tauri Rust plugins directly.
- **Conversational Focus:** Jan is designed strictly as a ChatGPT clone (conversational threads). OpenForge is an IDE with autonomous coding agents, multi-turn tool calling, AST indexing, and context budgeters.

