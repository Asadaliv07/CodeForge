# OPENFORGE — LOCAL LLM SUBSYSTEM

# MILESTONE 2 (M2) FINAL AUDIT & M3 RUNTIME READINESS REPORT

**Product:** OpenForge  
**Tagline:** Build. Understand. Ship.  
**Subsystem:** Local LLM Integration  
**Milestone:** M2 — GGUF Parser & Model Import  
**Document Version:** 1.0.0  
**Audit Date:** November 22, 2026  
**Auditor:** OpenForge Core Engineering Team  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY (100% UNTOUCHED)

---

## 1. EXECUTIVE SUMMARY

Milestone 2 (M2) of the OpenForge Local LLM Subsystem has undergone a comprehensive, independent engineering audit. The subsystem bridges the gap between an arbitrary `.gguf` file residing on a user's machine and OpenForge safely inspecting, validating, previewing, and registering that model into its persistent SQLite registry and dynamic provider catalog.

### Overall Audit Verdict

- **Milestone 2 (GGUF Parser & Import):** **PASS**
- **Milestone 3 (Runtime & Inference) Readiness:** **READY FOR IMPLEMENTATION**
- **Upstream Repository Status:** **100% CLEAN & UNTOUCHED (`git status: nothing to commit, working tree clean`)**

---

## 2. REPOSITORY & IMPLEMENTATION AUDIT

### 2.1 Codebase Integrity

- All modifications are strictly isolated within `our-product/`.
- Zero changes were made to `opencode-source/`.
- Zero external npm runtime dependencies were introduced for GGUF parsing or metadata processing. The parser is an in-house, clean-room TypeScript implementation utilizing native `DataView`, `Uint8Array`, and Node.js `fs` slice operations.

### 2.2 Inventory of Audited Components

| Component                | File Path                                                 | Architectural Function                                                           | Audit Verdict    |
| :----------------------- | :-------------------------------------------------------- | :------------------------------------------------------------------------------- | :--------------- |
| **GGUF Types**           | `packages/core/src/local-models/gguf/types.ts`            | Type definitions for GGUF versions, value types, and tensor descriptors.         | **PASS**         |
| **GGUF Constants**       | `packages/core/src/local-models/gguf/constants.ts`        | Resource limits, magic constants, architecture maps, and quantization enums.     | **PASS**         |
| **GGUF Errors**          | `packages/core/src/local-models/gguf/errors.ts`           | Tagged errors for corruption, CWE limits, malformed headers, and timeouts.       | **PASS**         |
| **Binary Reader**        | `packages/core/src/local-models/gguf/binary-reader.ts`    | Bounded binary reader with dynamic slice buffer expansion.                       | **PASS**         |
| **Binary Parser**        | `packages/core/src/local-models/gguf/parser.ts`           | Header parser, tensor descriptor walker, and physical bomb validator.            | **PASS (FIXED)** |
| **Metadata Normalizer**  | `packages/core/src/local-models/gguf/normalizer.ts`       | Maps raw keys into normalized architecture, context, and parameter stats.        | **PASS**         |
| **Capability Detection** | `packages/core/src/local-models/gguf/capabilities.ts`     | Anti-hallucination inference for tool calling, vision, and reasoning.            | **PASS**         |
| **Import Preview**       | `packages/core/src/local-models/gguf/preview.ts`          | Pre-import validation, duplicate detection, and runtime recommendations.         | **PASS**         |
| **Registry Service**     | `packages/core/src/local-models/registry.ts`              | Drizzle SQLite persistence, CRUD, canonical path resolution, catalog projection. | **PASS (FIXED)** |
| **HTTP Handlers**        | `packages/server/src/handlers/local-model.ts`             | HttpApi endpoints for preview, register, list, remove, check, and relink.        | **PASS**         |
| **Modal UI**             | `packages/app/src/settings/models/import-model-modal.tsx` | Interactive SolidJS preview modal with parameter review and layer sliders.       | **PASS**         |
| **Settings UI**          | `packages/app/src/settings/models/local-models.tsx`       | Local model cards, status badges, removal controls, and catalog view.            | **PASS**         |

---

## 3. SECURITY AUDIT & THREAT MITIGATION (CVE / CWE)

The GGUF container parser was audited against real-world binary vulnerability patterns:

1. **CWE-770 (Allocation of Resources Without Limits):**
   - **File Read Clamping:** File reads are bounded to chunked slices (`CHUNK_READ_SIZE = 2MB`, up to `MAX_HEADER_BYTES = 64MB`). The reader never reads beyond 64MB regardless of declared tensor sizes.
   - **Metadata Count Clamping:** `metadata_kv_count` is asserted $\le 10,000$. Exceeding this throws `GgufResourceLimitError`.
   - **Tensor Count Clamping:** `tensor_count` is asserted $\le 10,000,000$.
   - **String Length Clamping:** String reads are asserted $\le 10\text{ MB}$ (`MAX_STRING_BYTES`). Exceeding this throws `GgufResourceLimitError` before allocating heap.
2. **CWE-1284 (Improper Validation of Specified Quantity in Input):**
   - **Parameter Bomb Defense:** Malicious GGUF files can claim trillions of parameters inside a small container to exhaust system memory. The parser computes:
     $$\text{Max Physical Parameters} = \frac{\text{File Size (bytes)} \times 8}{\text{Min Bits Per Parameter (1.0)}}$$
     If the product of tensor dimensions exceeds $\text{Max Physical Parameters}$, `GgufParameterBombError` is thrown immediately.
3. **CWE-674 (Uncontrolled Recursion):**
   - Nested GGUF array parsing enforces a maximum recursion depth of 4.
4. **CWE-22 (Path Traversal):**
   - All file paths are resolved through `path.resolve()` and `fs.realpathSync()`, preventing symbolic link escaping or directory traversal.
5. **Registration Integrity Check:**
   - In `LocalModelRegistry.register()`, comparing current file size and 4KB header SHA-256 against `preview.headerSha256` ensures the model file on disk was not modified, replaced, or tampered with between preview and registration.

---

## 4. DEFECTS IDENTIFIED & CORRECTED DURING AUDIT

During this rigorous audit, three critical engineering defects were discovered and definitively resolved:

### Defect 1: Severed Slice Reader Expansion in `parseGgufFile`

- **Location:** `packages/core/src/local-models/gguf/parser.ts`
- **Root Cause:** `parseGgufFile` instantiated a `GgufBinaryReader` configured with `onNeedBytes` (the callback that dynamically reads subsequent 2MB slices from disk), but then called `parseGgufBuffer(buffer, ...)` which instantiated a second reader _without_ the `onNeedBytes` callback.
- **Consequence:** Any GGUF model with a header exceeding 2MB (such as Qwen 2.5 or Llama 3 with 128k+ vocabulary entries) prematurely threw `GgufTruncatedFileError` instead of reading subsequent slices.
- **Resolution:** Refactored the core parsing logic into `parseGgufReader(reader, ...)`. `parseGgufFile` now directly forwards the slice-expanding reader to `parseGgufReader`, enabling seamless streaming header inspection.

### Defect 2: IEEE 754 Floating-Point Overflow in Parameter Bomb Check

- **Location:** `packages/core/src/local-models/gguf/parser.ts`
- **Root Cause:** In the tensor dimension loop, `tensorParams *= Number(dim)` did not validate `Number.isFinite(d)` before intermediate multiplication. Crafting dimensions near $2^{64}$ resulted in IEEE float overflow to `Infinity`, bypassing intermediate checks.
- **Resolution:** Added strict finite-number checks (`!Number.isFinite(d) || d < 0`) and intermediate capacity bounds check after each dimension multiplication.

### Defect 3: Big-Endian Detection Clarity

- **Location:** `packages/core/src/local-models/gguf/parser.ts`
- **Root Cause:** Big-endian GGUF files or host endianness mismatches resulted in version `0x03000000`, which was rejected as a generic "unsupported version" without diagnostic context.
- **Resolution:** Added explicit byte-order mismatch check `(rawVersion & 0x0000ffff) === 0 && rawVersion !== 0`, providing immediate, clear diagnostics to users.

---

## 5. TEST & VERIFICATION RESULTS

### 5.1 Core Subsystem Tests

Ran `packages/core/test/local-models/`:

- **Total Tests:** 41 passed, 0 failed.
- **Total Assertions:** 190 `expect()` calls.
- **Execution Time:** 675 ms.
- **Coverage Areas:**
  - `registry.test.ts`: 13 passed (branded IDs, CRUD, canonical symlink detection, path relinking, persistence, catalog projection, cloud provider regression).
  - `capabilities.test.ts`: 6 passed (tool template parsing, vision tensor detection, reasoning tags).
  - `import-workflow.test.ts`: 1 passed (full end-to-end import lifecycle).
  - `parser.test.ts`: 5 passed (GGUF v1, v2, v3, tensor info skipping, disk chunked read).
  - `normalizer.test.ts`: 4 passed (architecture normalization, parameter calculations, filename heuristics).
  - `malformed.test.ts`: 12 passed (magic validation, version bounds, CWE-770 bombs, CWE-1284 parameter bombs, truncated files, big-endian rejection).

### 5.2 Server Integration Tests

Ran `packages/server/test/local-model.test.ts`:

- **Total Tests:** 1 passed, 0 failed.
- **Total Assertions:** 23 `expect()` calls.
- **API Endpoints Verified:** `GET /preview`, `POST /register`, `GET /list`, `GET /:id/availability`, `POST /:id/relink`, `DELETE /:id`.

### 5.3 Monorepo Typecheck Audit

- `@opencode/core`: **1,157 files checked, 0 errors**.
- `@opencode/server`: **632 files checked, 0 errors**.
- `@opencode/schema`: **131 files checked, 0 errors**.
- `@opencode/protocol`: **Checked, 0 errors**.
- `@opencode/client`: **Checked, 0 errors**.
- `@opencode/desktop`: **1,112 files checked, 0 errors**.
- `@opencode/app`: **2,414 files checked, 0 errors**.
- `@opencode/simulation`: **1,501 files checked, 0 errors**.

### 5.4 Cloud Provider Independence

Direct cloud providers (`OpenAI`, `Anthropic`, `Google Gemini`, `Groq`, `Mistral`) were verified completely unaffected. The local model projection under `providerID: "openforge-local"` cleanly coexists alongside cloud providers with zero catalog pollution or regression.

---

## 6. MILESTONE 3 (M3) RUNTIME READINESS ASSESSMENT

| Readiness Dimension            | Assessment     | Evidence                                                                          |
| :----------------------------- | :------------- | :-------------------------------------------------------------------------------- |
| **Model Registry**             | **100% READY** | SQLite table, Drizzle schema, branded IDs, and catalog projection verified.       |
| **Metadata Extraction**        | **100% READY** | Architecture, parameter count, quantization, and context lengths extracted.       |
| **Recommended Settings**       | **100% READY** | GPU layers (`block_count + 1`) and context sizes calculated automatically.        |
| **UI Integration**             | **100% READY** | Settings UI and Import Modal implemented, typed, and integrated.                  |
| **Architecture Specification** | **100% READY** | 28-section M3 Specification completed in `LOCAL_MODEL_M3_IMPLEMENTATION_SPEC.md`. |

---

## 7. SIGN-OFF VERDICT

**Milestone 2 (GGUF Parser & Model Import) is officially AUDITED, CORRECTED, AND APPROVED.**  
**Authorization is granted to proceed with Milestone 3 (Local Inference Runtime & Process Supervisor).**
