# Architecture Analysis: `cortex.cpp`

**Repository:** `https://github.com/janhq/cortex.cpp`  
**Commit:** `ee9e0ad5b5` (Branch: `dev`)  
**License:** Apache-2.0  
**Category:** Local Inference Engine Daemon  
**Analyzed Source Directory:** `our-product/research/local-llm-references/desktop-applications/cortex`  

---

## 1. Actual Architecture
`cortex.cpp` is a headless C++ engine and daemon developed by Menlo Research / Jan to act as a unified, platform-independent inference runtime. It compiles `llama.cpp` and `onnxruntime` into a lightweight background process that exposes a standard OpenAI-compatible HTTP REST API.

Cortex incorporates an embedded SQLite database with schema migrations (`engine/migrations/`) to store model metadata, parameter configurations, and download states.

---

## 2. Major Subsystems & Source Files
- **Daemon Entrypoint:** `engine/main.cc` — CLI argument parsing, port binding, and service startup.
- **Embedded Database:** `engine/database/` — SQLite wrapper managing tables for models, chat sessions, and engine configuration.
- **Database Migrations:** `engine/migrations/` — Structured SQL migrations establishing tables: `models`, `presets`, `engine_settings`.
- **Inference Server:** Exposes `/v1/chat/completions`, `/v1/models`, `/v1/models/load`, `/v1/models/unload`.

---

## 3. Model Registry & State Design
Cortex validates that local model management requires a dedicated persistent store:
- **`models` Table:** Stores model ID, file path on disk, format (`gguf`), engine (`llamacpp`), parameter size, quantization, and context limits.
- **Explicit Lifecycle Endpoints:** Models are not loaded perpetually. Clients issue `POST /v1/models/load` with GPU layer parameters, and `POST /v1/models/unload` when done.

---

## 4. Strengths & Lessons for OpenForge
- **Validates Dedicated SQLite Store:** Confirms that storing local models in SQLite with fields for `file_path`, `quantization`, and `status` is the standard architecture across production AI engines.
- **Explicit Load/Unload Lifecycle:** Validates OpenForge's `LocalInferenceSupervisor` state machine (lazy load on selection, explicit unload on timeout).

---

## 5. Unsuitable Aspects for OpenForge
- **Redundant Daemon Process:** Cortex is essentially a wrapper around `llama.cpp` with an embedded SQLite database. Spawning Cortex in OpenForge would mean having two databases (OpenForge's SQLite + Cortex's SQLite) and two supervisors. OpenForge's background service can supervise `llama-server` directly and persist metadata in OpenForge's existing SQLite database.

