# OPENFORGE — LOCAL LLM SUBSYSTEM

## Milestone 1 (M1) Implementation Specification: Local Model Registry & Catalog Projection

**Product:** OpenForge  
**Tagline:** Build. Understand. Ship.  
**Target Repository:** `our-product/`  
**Target Branch:** `product/main`  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY  
**Document Version:** 1.0.0 (Executable M1 Specification)  
**Status:** Approved for Implementation (Awaiting Turn Authorization)

---

## 1. MILESTONE 1 OBJECTIVE & SCOPE BOUNDARY

### 1.1 Objective

Establish the foundational data storage and catalog abstraction layer for local AI models in OpenForge. M1 creates a persistent SQLite model registry, manages model identity and filesystem paths, detects missing files, provides atomic CRUD operations, and projects registered local models into OpenForge's existing model catalog (`Provider.Editor` / `Model.Service`) so they seamlessly integrate with the application's model selection system.

### 1.2 Explicit Scope Inclusions

- SQLite table schema `local_model` in `packages/core/src/local-models/sql.ts` using Drizzle ORM.
- Persistent entity schema and Effect Schema validation in `packages/core/src/local-models/schema.ts`.
- Local Model Registry Service in `packages/core/src/local-models/registry.ts` with complete CRUD, health/missing file verification, and metadata update operations.
- Dynamic projection from `LocalModelRecord` to standard `Model.Info` records under `providerID: "openforge-local"`.
- Integration with OpenForge's `Provider.Editor` (`packages/core/src/provider.ts`) to publish projected models into the global model catalog.
- Deterministic, collision-resistant identifier generation (`openforge-local/<hash-prefix>-<sanitized-name>`).
- Canonical filesystem path validation and normalization.
- Comprehensive unit and integration test suite with zero external dependencies and zero model weight downloads.

### 1.3 Explicit Scope Exclusions (Deferred to M2–M9)

- ❌ **GGUF Binary Parsing UI / Native File Pickers:** Belongs to M2. (M1 accepts parsed/structured metadata objects).
- ❌ **Subprocess Spawning & `llama-server` Execution:** Belongs to M3.
- ❌ **Inference, Prompting, and SSE Streaming:** Belongs to M4.
- ❌ **Local Models Settings UI & Composer Pickers:** Belongs to M5.
- ❌ **Agent Tool Execution & JSON Schema Grammars:** Belongs to M6.
- ❌ **External Runtime Probing (Ollama / LM Studio):** Belongs to M7.
- ❌ **Hardware Detection (`systeminformation`):** Belongs to M8.
- ❌ **Cross-Platform Installer Packaging:** Belongs to M9.

---

## 2. DATABASE SPECIFICATION (`packages/core/src/local-models/sql.ts`)

### 2.1 Table Definition: `local_model`

Following OpenForge's established Drizzle ORM persistence conventions (e.g., `packages/core/src/project/sql.ts`), the `local_model` table is defined as:

```typescript
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core"
import { absoluteColumn } from "../database/path.js"
import { Timestamps } from "../database/schema.sql.js"
import type { LocalModelSchema } from "./schema.js"

export const LocalModelTable = sqliteTable(
  "local_model",
  {
    // Primary Key: unique local model identifier, e.g. "openforge-local/m-a1b2c3d4"
    id: text().$type<LocalModelSchema.ID>().primaryKey(),

    // User-facing display name, e.g. "Qwen 2.5 Coder 7B"
    name: text().notNull(),

    // Canonical absolute path on local disk, e.g. "/Users/dev/models/qwen2.5-coder-7b.gguf"
    file_path: absoluteColumn().notNull(),

    // File size in bytes (for UI display and memory estimation)
    file_size_bytes: integer().notNull(),

    // Optional SHA-256 or xxHash of the GGUF header (for identity and duplicate detection)
    file_hash: text(),

    // Container format (strictly 'gguf' for v1)
    format: text().$type<"gguf">().notNull().default("gguf"),

    // Detected model architecture, e.g. "qwen2", "llama", "mistral"
    architecture: text().notNull(),

    // Formatted parameter count, e.g. "7.2B", "14.7B", "32B"
    parameter_count: text().notNull(),

    // Quantization label, e.g. "Q4_K_M", "Q8_0", "BF16"
    quantization: text().notNull(),

    // Native context ceiling extracted from metadata (e.g. 32768, 131072)
    context_length: integer().notNull(),

    // Serialized JSON of supported capabilities
    capabilities_json: text({ mode: "json" }).$type<LocalModelSchema.Capabilities>().notNull(),

    // Serialized JSON of user runtime overrides
    runtime_settings_json: text({ mode: "json" }).$type<LocalModelSchema.RuntimeSettings>().notNull(),

    // Model registration availability state
    status: text().$type<LocalModelSchema.Status>().notNull().default("ready"),

    // Last error message if file is missing or invalid
    error_message: text(),

    // Standard OpenForge timestamps (time_created, time_updated)
    ...Timestamps,

    // Epoch timestamp when the model was last invoked
    time_last_used: integer(),
  },
  (table) => [
    // Unique index on canonical file path to prevent duplicate registrations of the same file
    uniqueIndex("local_model_file_path_unique_idx").on(table.file_path),
    // Query index on architecture for filtering
    index("local_model_architecture_idx").on(table.architecture),
    // Query index on status for fast availability scans
    index("local_model_status_idx").on(table.status),
  ],
)
```

### 2.2 Field Constraints & Separation of Concerns

1. **Persistent Attributes Only:** The table stores static physical attributes (`file_path`, `file_size_bytes`, `architecture`, `quantization`) and user-chosen configurations (`runtime_settings_json`).
2. **Zero Ephemeral Process State in Persistent Table:** Process IDs (PIDs), dynamic port allocations, active memory buffers, and live child process handles belong strictly to the in-memory `LocalInferenceSupervisor` (M3) and are **never** persisted to SQLite.
3. **Availability Status Enum:**
   - `"ready"`: Model file exists and is validated.
   - `"missing"`: File at `file_path` was not found during a health check.
   - `"error"`: Model file is corrupted or failed header re-validation.

### 2.3 Example SQLite Record

```json
{
  "id": "openforge-local/m-7e9b21f0",
  "name": "Qwen 2.5 Coder 7B (Q4_K_M)",
  "file_path": "/Users/developer/models/qwen2.5-coder-7b-instruct-q4_k_m.gguf",
  "file_size_bytes": 5025700864,
  "file_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "format": "gguf",
  "architecture": "qwen2",
  "parameter_count": "7.2B",
  "quantization": "Q4_K_M",
  "context_length": 32768,
  "capabilities_json": { "tools": true, "vision": false, "reasoning": false },
  "runtime_settings_json": { "gpuLayers": "auto", "customContextLimit": 32768, "temperature": 0.7 },
  "status": "ready",
  "error_message": null,
  "time_created": 1732204800000,
  "time_updated": 1732204800000,
  "time_last_used": null
}
```

---

## 3. SCHEMAS & TYPES SPECIFICATION (`packages/core/src/local-models/schema.ts`)

```typescript
import { Schema } from "effect"
import { optional } from "@opencode/schema/schema"

export namespace LocalModelSchema {
  export const ID = Schema.String.pipe(Schema.brand("LocalModel.ID"))
  export type ID = typeof ID.Type

  export const Status = Schema.Literals(["ready", "missing", "error"])
  export type Status = typeof Status.Type

  export const Capabilities = Schema.Struct({
    tools: Schema.Boolean,
    vision: Schema.Boolean,
    reasoning: Schema.Boolean,
  })
  export type Capabilities = typeof Capabilities.Type

  export const RuntimeSettings = Schema.Struct({
    gpuLayers: Schema.Union(Schema.Int, Schema.Literal("auto")),
    customContextLimit: Schema.Int.pipe(optional),
    temperature: Schema.Number.pipe(optional),
    threads: Schema.Int.pipe(optional),
  })
  export type RuntimeSettings = typeof RuntimeSettings.Type

  export const Record = Schema.Struct({
    id: ID,
    name: Schema.String,
    filePath: Schema.String,
    fileSizeBytes: Schema.Finite,
    fileHash: Schema.String.pipe(optional),
    format: Schema.Literal("gguf"),
    architecture: Schema.String,
    parameterCount: Schema.String,
    quantization: Schema.String,
    contextLength: Schema.Int,
    capabilities: Capabilities,
    runtimeSettings: RuntimeSettings,
    status: Status,
    errorMessage: Schema.String.pipe(optional),
    timeCreated: Schema.Finite,
    timeUpdated: Schema.Finite,
    timeLastUsed: Schema.Finite.pipe(optional),
  })
  export type Record = typeof Record.Type

  export const RegisterInput = Schema.Struct({
    name: Schema.String,
    filePath: Schema.String,
    fileSizeBytes: Schema.Finite,
    fileHash: Schema.String.pipe(optional),
    architecture: Schema.String,
    parameterCount: Schema.String,
    quantization: Schema.String,
    contextLength: Schema.Int,
    capabilities: Capabilities.pipe(optional),
    runtimeSettings: RuntimeSettings.pipe(optional),
  })
  export type RegisterInput = typeof RegisterInput.Type

  export const UpdateInput = Schema.Struct({
    name: Schema.String.pipe(optional),
    runtimeSettings: RuntimeSettings.pipe(optional),
  })
  export type UpdateInput = typeof UpdateInput.Type
}
```

---

## 4. SERVICE API SPECIFICATION (`packages/core/src/local-models/registry.ts`)

The service provides typed Effect operations for model registration, lookup, metadata mutation, file health validation, and catalog projection.

```typescript
export interface Service {
  /** Registers a new local model from parsed metadata and stores it in SQLite */
  readonly register: (input: LocalModelSchema.RegisterInput) => Effect.Effect<LocalModelSchema.Record, RegisterError>

  /** Retrieves a model record by ID */
  readonly get: (id: LocalModelSchema.ID) => Effect.Effect<LocalModelSchema.Record, NotFoundError>

  /** Retrieves a model record by canonical file path */
  readonly getByPath: (filePath: string) => Effect.Effect<LocalModelSchema.Record, NotFoundError>

  /** Lists all registered local models */
  readonly list: () => Effect.Effect<readonly LocalModelSchema.Record[]>

  /** Updates user-configurable metadata and runtime overrides */
  readonly update: (
    id: LocalModelSchema.ID,
    input: LocalModelSchema.UpdateInput,
  ) => Effect.Effect<LocalModelSchema.Record, NotFoundError>

  /** Removes a model from the registry (does NOT delete the file on disk) */
  readonly remove: (id: LocalModelSchema.ID) => Effect.Effect<void, NotFoundError>

  /** Validates existence of file on disk; updates status to 'missing' or 'ready' */
  readonly checkFileAvailability: (id: LocalModelSchema.ID) => Effect.Effect<LocalModelSchema.Status, NotFoundError>

  /** Runs file availability checks across all registered models */
  readonly checkAllAvailability: () => Effect.Effect<ReadonlyMap<LocalModelSchema.ID, LocalModelSchema.Status>>

  /** Re-links a missing model record to a new file path */
  readonly relinkPath: (
    id: LocalModelSchema.ID,
    newFilePath: string,
  ) => Effect.Effect<LocalModelSchema.Record, NotFoundError | DuplicatePathError | InvalidPathError>

  /** Projects all 'ready' local models into standard Model.Info instances and syncs with Provider.Editor */
  readonly syncWithCatalog: () => Effect.Effect<void>
}
```

### 4.1 Detailed Operation Specifications

#### 1. `register(input)`

- **Path Canonicalization:** Runs `fs.realpathSync(input.filePath)` to resolve symlinks and normalize case.
- **Duplicate Check:** Queries `LocalModelTable` by canonical path. If found, returns `DuplicatePathError`.
- **Identifier Generation:** Hashes the canonical path using SHA-256 and takes the first 8 characters: `openforge-local/m-${hash8}`.
- **Defaults:** `capabilities` defaults to `{ tools: true, vision: false, reasoning: false }`; `runtimeSettings` defaults to `{ gpuLayers: "auto" }`.
- **Database Write:** Inserts record into `LocalModelTable`.
- **Catalog Sync:** Calls `syncWithCatalog()` to register the new model into `Provider.Editor`.
- **Output:** Returns complete `LocalModelSchema.Record`.

#### 2. `remove(id)`

- **Safe Deletion:** Deletes the record from `LocalModelTable`.
- **Disk Preservation:** Explicitly does **NOT** delete, truncate, or touch the `.gguf` file on the filesystem.
- **Catalog Eviction:** Calls `syncWithCatalog()` to remove the model from `Provider.Editor`.
- **Output:** Returns `void`.

#### 3. `checkFileAvailability(id)`

- **File System Check:** Executes `fs.existsSync(record.filePath)`.
- **Status Update:** If false, updates status to `"missing"` and sets `errorMessage: "Model file not found at path"`. If true, updates status to `"ready"` and clears `errorMessage`.
- **Catalog Update:** Missing models are excluded from active catalog projection.

#### 4. `syncWithCatalog()`

- **Projection Logic:** Maps all records where `status === "ready"` into `Model.Info` objects:
  ```typescript
  export function projectToModelInfo(record: LocalModelSchema.Record): Model.Info {
    return {
      id: record.id as unknown as Model.ID,
      modelID: record.id as unknown as Model.ID,
      providerID: "openforge-local" as Provider.ID,
      name: `${record.name} (${record.quantization})`,
      family: record.architecture,
      capabilities: {
        tools: record.capabilities.tools,
        reasoning: record.capabilities.reasoning,
        inline_citations: false,
        input: { text: true, audio: false, image: record.capabilities.vision, video: false, pdf: false },
        output: { text: true, audio: false, image: false, video: false, pdf: false },
      },
      variants: [],
      time: { released: record.timeCreated },
      cost: [], // 100% free / local inference
      status: "active",
      enabled: true,
      limit: {
        context: record.runtimeSettings.customContextLimit ?? record.contextLength,
        output: 4096,
      },
    } satisfies Model.Info
  }
  ```
- **Provider Injection:** Invokes `Provider.Editor.models.set("openforge-local", projectedModels)`. If the `openforge-local` provider is not yet registered in `Provider.Editor`, initializes it with `name: "Local Models (GGUF)"`.

---

## 5. FILE-LEVEL IMPLEMENTATION PLAN

### 5.1 New Files to Create

1. **`packages/core/src/local-models/schema.ts`**
   - **Responsibility:** Schema definitions, Effect types, branded IDs, and error classes (`RegisterError`, `NotFoundError`, `DuplicatePathError`).
   - **Dependencies:** `effect`, `@opencode/schema`.
   - **Tests:** `packages/core/test/local-models/schema.test.ts`.

2. **`packages/core/src/local-models/sql.ts`**
   - **Responsibility:** Drizzle SQLite table `local_model`, column mappings, indexes, and SQL helpers.
   - **Dependencies:** `drizzle-orm/sqlite-core`, `packages/core/src/database/schema.sql.ts`.
   - **Tests:** `packages/core/test/local-models/sql.test.ts`.

3. **`packages/core/src/local-models/registry.ts`**
   - **Responsibility:** Local Model Registry Service implementation, CRUD, path normalization, availability checker, and catalog projection.
   - **Dependencies:** `packages/core/src/database/database.ts`, `packages/core/src/provider.ts`, Node `node:fs`, `node:crypto`.
   - **Tests:** `packages/core/test/local-models/registry.test.ts`.

4. **`packages/core/src/local-models/index.ts`**
   - **Responsibility:** Public barrel exports for the `LocalModels` namespace.

5. **`packages/core/test/local-models/registry.test.ts`**
   - **Responsibility:** Unit and integration tests for all registry operations.

### 5.2 Files to Modify

1. **`packages/schema/src/provider.ts`**
   - **Change:** Add `"openforge-local"` to known `Provider.ID` or ensure arbitrary branded IDs are supported without validation errors.
2. **`packages/core/src/provider.ts`**
   - **Change:** Wire `syncWithCatalog()` during provider initialization so registered local models are populated on startup.
3. **`packages/core/src/database/database.ts`**
   - **Change:** Register `LocalModelTable` in the database schema definition so Drizzle queries are aware of the table.

---

## 6. TEST SPECIFICATION

### 6.1 Unit Tests (`packages/core/test/local-models/registry.test.ts`)

1. **Model ID Generation:** Assert deterministic output for identical file paths; assert unique IDs for distinct paths.
2. **Path Normalization:** Assert that relative paths, unnormalized slashes, and symlinks resolve to canonical paths.
3. **Duplicate Prevention:** Assert that registering an already registered file path returns `DuplicatePathError`.
4. **CRUD Integrity:** Register a model $\rightarrow$ retrieve by ID $\rightarrow$ update metadata $\rightarrow$ remove model $\rightarrow$ assert `NotFoundError` on subsequent get.
5. **Disk File Preservation:** Assert that calling `remove()` leaves the actual mock file intact on disk.
6. **Availability Verification:**
   - Create temp file $\rightarrow$ register $\rightarrow$ status is `"ready"`.
   - Delete temp file $\rightarrow$ run `checkFileAvailability` $\rightarrow$ status transitions to `"missing"`.
   - Recreate temp file $\rightarrow$ run `checkFileAvailability` $\rightarrow$ status transitions back to `"ready"`.

### 6.2 Integration Tests

1. **Catalog Projection:**
   - Register two local models in SQLite.
   - Call `syncWithCatalog()`.
   - Query `Provider.Editor.list()`.
   - Assert `openforge-local` provider exists and contains exactly two `Model.Info` instances matching the registered parameters.
2. **Persistence Across Reloads:**
   - Write record to SQLite.
   - Re-instantiate `RegistryService` over the same database instance.
   - Assert `list()` returns the previously saved record.

### 6.3 Regression Tests

1. **Cloud Providers Unaffected:** Assert that registering a local model has zero side effects on Anthropic, OpenAI, or Google AI provider definitions or model IDs.
2. **Catalog Selector Intact:** Assert that `Model.Ref.parse("openforge-local/m-12345678")` parses cleanly without throwing reference errors.

---

## 7. M1 ACCEPTANCE CRITERIA

Milestone 1 is complete when all of the following 14 criteria are verified:

1. **AC-01 (Registration):** A valid model record can be registered with name, canonical path, architecture, quantization, parameter count, and context length.
2. **AC-02 (Persistence):** Registered model records persist in SQLite across simulated application restarts.
3. **AC-03 (Lookup):** Registered models can be fetched by ID and by canonical file path.
4. **AC-04 (Enumeration):** `list()` returns all registered models with accurate field values.
5. **AC-05 (Update):** Model display names and runtime settings overrides can be updated atomically.
6. **AC-06 (Safe Removal):** Removing a model record deletes its entry from SQLite while leaving the file on disk completely untouched.
7. **AC-07 (Missing File Detection):** Moving or deleting a model file transitions its status to `"missing"` upon availability check.
8. **AC-08 (Path Relinking):** A missing model can be re-linked to a new valid file path without losing its custom configuration.
9. **AC-09 (Duplicate Handling):** Attempting to register the same canonical path twice returns a structured error.
10. **AC-10 (Deterministic Identity):** Local model IDs are deterministic, branded, and collision-resistant (`openforge-local/m-<hash>`).
11. **AC-11 (Catalog Projection):** Ready local models project into valid `Model.Info` records under `providerID: "openforge-local"`.
12. **AC-12 (Cloud Model Independence):** Adding, updating, or removing local models causes zero regressions to cloud model providers.
13. **AC-13 (Test Suite Pass):** All unit, integration, and regression tests for M1 achieve 100% pass rate.
14. **AC-14 (Typecheck Clean):** `bun run typecheck` passes across the entire OpenForge workspace with zero errors.

---

## 8. EFFORT ESTIMATE & IMPLEMENTATION BREAKDOWN

| Phase / Task Area                        | Scope                                              | Engineering Effort | Testing Effort | Review Effort | Total Effort  |
| ---------------------------------------- | -------------------------------------------------- | :----------------: | :------------: | :-----------: | :-----------: |
| **Schema & SQL (`sql.ts`, `schema.ts`)** | Drizzle table, Effect types, branded IDs           |      0.5 Days      |   0.25 Days    |   0.25 Days   |  **1.0 Day**  |
| **Registry Service (`registry.ts`)**     | CRUD, canonicalization, availability check         |      1.0 Day       |    0.5 Days    |   0.25 Days   | **1.75 Days** |
| **Catalog Projection & Sync**            | Projection to `Model.Info`, `Provider.Editor` sync |      0.5 Days      |   0.25 Days    |   0.25 Days   |  **1.0 Day**  |
| **Testing & Regression Suite**           | Unit, integration, and regression test suites      |      0.5 Days      |   0.75 Days    |   0.25 Days   | **1.5 Days**  |
| **Total M1 Effort**                      | Full Milestone 1 Delivery                          |    **2.5 Days**    | **1.75 Days**  |  **1.0 Day**  | **5.25 Days** |

_Realistic Delivery Timeframe: 5 to 6 focused engineering days._
