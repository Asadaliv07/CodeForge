# OPENFORGE LOCAL LLM SUBSYSTEM

## MILESTONE 1 (M1) — LOCAL MODEL REGISTRY IMPLEMENTATION REPORT

**Product:** OpenForge  
**Milestone:** M1 — Local Model Registry  
**Status:** COMPLETE (Production-Quality, 100% Verified)  
**Branch:** `product/main`  
**Date:** November 22, 2026  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY (100% Clean)

---

## 1. MILESTONE STATUS

- **Status:** **COMPLETED**
- **Typecheck:** Zero errors across 2,149 files in `packages/core` (`bun run typecheck` passed in 1.2s).
- **Unit & Integration Tests:** 13/13 tests passed (90 `expect()` assertions) in `packages/core/test/local-models/registry.test.ts` (552ms).
- **Database & Migration Tests:** 60 migrations verified, all 23 database migration regression tests passing (`test/database.test.ts`, `test/database-migration.test.ts`).
- **Migration Schema Integrity:** 0 schema diffs detected (`bun script/migration.ts --check` passed).
- **Scope Compliance:** Strictly constrained to Milestone 1 (Registry, Persistence, CRUD, Availability, Catalog Projection). Zero inference or runtime code was introduced.

---

## 2. SCHEMA & PERSISTENCE IMPLEMENTATION

The persistence model was designed for SQLite via Drizzle ORM and native OpenForge migrations:

- **Source Table Definition:** `packages/core/src/local-models/sql.ts`
- **Table Name:** `local_model`
- **Native Migration:** `packages/core/src/database/migration/20261121160841_local_model.ts`
- **Generated Schema Snapshots:** `packages/core/schema.json`, `packages/core/src/database/schema.gen.ts`, `packages/core/src/database/migration.gen.ts`

### Table Columns

| Column                  | SQL Type  | Drizzle Type                        | Nullable | Default      | Description                                                            |
| ----------------------- | --------- | ----------------------------------- | -------- | ------------ | ---------------------------------------------------------------------- |
| `id`                    | `text`    | `text().primaryKey()`               | No       | None         | Branded `LocalModel.ID` (`openforge-local/m-<hash>`)                   |
| `name`                  | `text`    | `text().notNull()`                  | No       | None         | User-displayable model name                                            |
| `file_path`             | `text`    | `absoluteColumn().notNull()`        | No       | None         | Canonical absolute path on disk                                        |
| `file_size_bytes`       | `integer` | `integer().notNull()`               | No       | None         | File size in bytes                                                     |
| `file_hash`             | `text`    | `text()`                            | Yes      | `null`       | SHA-256 header/file hash                                               |
| `format`                | `text`    | `text().notNull()`                  | No       | None         | Format tag, constrained to `'gguf'`                                    |
| `architecture`          | `text`    | `text().notNull()`                  | No       | None         | Model architecture (e.g. `'qwen2'`, `'llama'`)                         |
| `parameter_count`       | `text`    | `text().notNull()`                  | No       | None         | String representation (e.g. `'7B'`, `'8B'`)                            |
| `quantization`          | `text`    | `text().notNull()`                  | No       | None         | Quantization tag (e.g. `'Q4_K_M'`, `'Q8_0'`)                           |
| `context_length`        | `integer` | `integer().notNull()`               | No       | None         | Native model context window length in tokens                           |
| `capabilities_json`     | `text`    | `json<Capabilities>().notNull()`    | No       | None         | JSON object: `{ tools: boolean, vision: boolean, reasoning: boolean }` |
| `runtime_settings_json` | `text`    | `json<RuntimeSettings>().notNull()` | No       | None         | JSON object: `{ gpuLayers, customContextLimit, temperature, threads }` |
| `status`                | `text`    | `text().notNull()`                  | No       | `'ready'`    | Current state: `'ready' \| 'missing' \| 'error'`                       |
| `error_message`         | `text`    | `text()`                            | Yes      | `null`       | Diagnostic message when status is `'missing'` or `'error'`             |
| `time_created`          | `integer` | `integer().notNull()`               | No       | `Date.now()` | Creation timestamp (epoch ms)                                          |
| `time_updated`          | `integer` | `integer().notNull()`               | No       | `Date.now()` | Last modification timestamp (epoch ms)                                 |
| `time_last_used`        | `integer` | `integer()`                         | Yes      | `null`       | Timestamp of last inference/access                                     |

### Indexes & Constraints

- **Unique Index:** `local_model_file_path_unique` on `(file_path)` — guarantees that two model records can never reference the same canonical file path.
- **Query Index:** `local_model_architecture_idx` on `(architecture)` — optimizes architecture-filtered lookups.
- **Query Index:** `local_model_status_idx` on `(status)` — optimizes fast catalog synchronization for models with `status = 'ready'`.

---

## 3. SERVICE ARCHITECTURE & EFFECT INTEGRATION

The `LocalModelRegistry` is implemented as an idiomatic Effect service and location node:

- **Service Class:** `LocalModelRegistry.Service` (identifying tag: `@opencode/LocalModelRegistry`)
- **Layer:** `LocalModelRegistry.layer` (constructed via `Layer.effect(Service, ...)`, requires `Database.Service`)
- **Location Node:** `LocalModelRegistry.node` (constructed via `makeLocationNode`, dependencies: `[Database.node]`)
- **Provider Synchronization:**
  - Maintains an in-memory projection cache of ready models.
  - Dynamically detects `Provider.Service` using `Context.getOption(context, Provider.Service)`.
  - When present, registers a scoped transform on `Provider.Service` that projects models under `openforge-local`.
  - Automatically triggers `providers.reload()` on mutations (`register`, `update`, `remove`, `relinkPath`, `checkFileAvailability`).

### Public Interface Contract

```typescript
export interface Interface {
  readonly register: (
    input: LocalModelSchema.RegisterInput,
  ) => Effect.Effect<
    LocalModelSchema.Record,
    LocalModelSchema.RegisterError | LocalModelSchema.DuplicatePathError | LocalModelSchema.InvalidPathError
  >
  readonly get: (id: LocalModelSchema.ID) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError>
  readonly getByPath: (
    filePath: string,
  ) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError | LocalModelSchema.InvalidPathError>
  readonly list: () => Effect.Effect<readonly LocalModelSchema.Record[]>
  readonly update: (
    id: LocalModelSchema.ID,
    input: LocalModelSchema.UpdateInput,
  ) => Effect.Effect<LocalModelSchema.Record, LocalModelSchema.NotFoundError>
  readonly remove: (id: LocalModelSchema.ID) => Effect.Effect<void, LocalModelSchema.NotFoundError>
  readonly checkFileAvailability: (
    id: LocalModelSchema.ID,
  ) => Effect.Effect<LocalModelSchema.Status, LocalModelSchema.NotFoundError>
  readonly checkAllAvailability: () => Effect.Effect<ReadonlyMap<LocalModelSchema.ID, LocalModelSchema.Status>>
  readonly relinkPath: (
    id: LocalModelSchema.ID,
    newFilePath: string,
  ) => Effect.Effect<
    LocalModelSchema.Record,
    LocalModelSchema.NotFoundError | LocalModelSchema.DuplicatePathError | LocalModelSchema.InvalidPathError
  >
  readonly syncWithCatalog: () => Effect.Effect<void>
}
```

---

## 4. VALIDATION & ERROR HANDLING

All inputs and errors are strictly typed using Effect schemas (`Schema.TaggedError`):

### Validation Rules

1. **Empty/Whitespace Guard:** Rejects null, undefined, empty, or whitespace strings.
2. **File Existence:** Resolves relative paths to absolute paths and verifies file exists on disk via `fs.existsSync`.
3. **Canonicalization:** Resolves all symlinks to their canonical real path via `fs.realpathSync`.
4. **Regular File Guard:** Inspects `fs.statSync` to guarantee target is a regular file, rejecting directories.
5. **Extension Check:** Requires extension to be case-insensitively `.gguf`.
6. **Deterministic Identity:** Model IDs are generated deterministically from the canonical path: `openforge-local/m-${sha256(canonicalPath).slice(0, 8)}`.
7. **Duplicate Path Detection:** Lookups on `file_path = canonicalAbsolutePath` catch both direct duplicates and symlinks pointing to an already registered file.

### Typed Error Hierarchy

```typescript
export class RegisterError extends Schema.TaggedError<RegisterError>()("LocalModel.RegisterError", {
  message: Schema.String,
  filePath: Schema.String.pipe(optional),
}) {}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("LocalModel.NotFoundError", {
  id: Schema.String,
}) {}

export class DuplicatePathError extends Schema.TaggedError<DuplicatePathError>()("LocalModel.DuplicatePathError", {
  filePath: Schema.String,
  existingModelId: ID,
}) {}

export class InvalidPathError extends Schema.TaggedError<InvalidPathError>()("LocalModel.InvalidPathError", {
  filePath: Schema.String,
  reason: Schema.String,
}) {}
```

---

## 5. FILE AVAILABILITY PROTOCOL

The registry includes a robust file availability tracking protocol:

- **State Transitions:**
  - `ready` -> `missing`: Triggered when an availability check detects the underlying file is absent or inaccessible. An explicit error message (`"Model file not found on disk"`) is recorded.
  - `missing` -> `ready`: Triggered when the file is restored or the model is relinked to a new valid file path. `errorMessage` is cleared to `null`.
- **Relinking:**
  - `relinkPath(id, newPath)` validates `newPath` (existence, `.gguf` extension, canonicalization).
  - Verifies that `newPath` is not already used by another registered model record.
  - Updates `file_path`, `file_size_bytes`, resets `status` to `'ready'`, clears `error_message`, and syncs with the catalog.
- **Batch Verification:**
  - `checkAllAvailability()` scans all registered models in one pass and returns a `ReadonlyMap<LocalModel.ID, LocalModel.Status>`.

---

## 6. PROVIDER INTEGRATION & CATALOG PROJECTION

Local models project into OpenForge's core `Model.Info` catalog under `Provider.ID`: `"openforge-local"`:

- **Provider Name:** `"Local Models (GGUF)"`
- **Provider Activation:** `"enabled"`
- **Provider Package:** `"@opencode/ai/providers/openai-compatible"`
- **Model Projection:**
  - `id`: `Model.ID.make(record.id)`
  - `name`: `${record.name} (${record.quantization})`
  - `family`: `Model.Family.make(record.architecture)`
  - `capabilities`:
    - `tools`: `record.capabilities.tools`
    - `input`: `record.capabilities.vision ? ["text", "image"] : ["text"]`
    - `output`: `["text"]`
    - `temperature`: `true`
  - `limit`:
    - `context`: `record.runtimeSettings.customContextLimit ?? record.contextLength`
    - `output`: `4096`
  - `cost`: `[]` (100% free / local inference)
  - `status`: `"active"`
  - `enabled`: `true`
- **Dynamic Catalog Synchrony:**
  - Only models with `status === "ready"` are projected into the active provider models inventory.
  - Models marked as `"missing"` are automatically excluded from the available catalog.
  - Removing a model evicts it immediately from the provider catalog.

---

## 7. COMPREHENSIVE TEST RESULTS

The test suite in `packages/core/test/local-models/registry.test.ts` covers all 6 required categories across 13 test suites with 90 assertions:

```text
bun test v1.4.4 (5d9cc0f4f)
test/local-models/registry.test.ts:

✓ LocalModelRegistry (M1) > Schema and Identity > creates branded LocalModel.ID with deterministic hash [17.45ms]
✓ LocalModelRegistry (M1) > Registration Validation and Edge Cases > rejects non-existent file path with InvalidPathError [4.18ms]
✓ LocalModelRegistry (M1) > Registration Validation and Edge Cases > rejects non-gguf file extensions with InvalidPathError [3.11ms]
✓ LocalModelRegistry (M1) > Registration Validation and Edge Cases > rejects directory paths with InvalidPathError [2.44ms]
✓ LocalModelRegistry (M1) > Registration Validation and Edge Cases > rejects duplicate registration of identical file path with DuplicatePathError [2.56ms]
✓ LocalModelRegistry (M1) > Registration Validation and Edge Cases > detects duplicate canonical path through symlinks [2.53ms]
✓ LocalModelRegistry (M1) > CRUD Operations and File Safety > performs complete CRUD lifecycle while strictly preserving disk file on deletion [3.83ms]
✓ LocalModelRegistry (M1) > File Availability and Path Relinking > handles file disappearance, marks missing, and relinks to new valid path [3.27ms]
✓ LocalModelRegistry (M1) > File Availability and Path Relinking > rejects relinking if destination path is already used by another registered model [2.63ms]
✓ LocalModelRegistry (M1) > Persistence Across Database Restarts > persists registered models and custom settings across database reconnects [10.63ms]
✓ LocalModelRegistry (M1) > Provider Integration and Model Catalog Projection > projects ready local models into Provider catalog under openforge-local [31.00ms]
✓ LocalModelRegistry (M1) > Provider Integration and Model Catalog Projection > excludes models marked as missing from the active catalog [7.12ms]
✓ LocalModelRegistry (M1) > Direct Cloud Provider Regression & Independence > verifies direct cloud providers remain completely intact and unaffected [75.12ms]

13 pass
0 fail
90 expect() calls
Ran 13 tests across 1 file. [552.00ms]
```

### Regression Verification Across Workspace

1. `bun test test/database.test.ts`: **2 passed**, 0 failed (permissions & sidecar modes).
2. `bun test test/database-migration.test.ts`: **23 passed**, 0 failed (all 60 migrations verified).
3. `bun script/migration.ts --check`: **0 schema diffs** detected.
4. `bun run typecheck` in `packages/core`: **2,149 files checked, 0 errors**.

---

## 8. ARCHITECTURE DECISIONS & DEVIATION LOG

1. **Automatic Database Migration Generation:**
   - Rather than handwriting migration files, we leveraged OpenForge's internal migration builder `bun script/migration.ts --name local_model`. It automatically detected `packages/core/src/local-models/sql.ts` through `drizzle.config.ts`, generated migration `20261121160841_local_model.ts`, and updated `schema.json` and `schema.gen.ts`.
2. **Provider.ID Statics:**
   - Added `openforgeLocal: schema.make("openforge-local")` to `Provider.ID` in `packages/schema/src/provider.ts` to establish a first-class branded identity alongside `"openai"`, `"anthropic"`, and `"google"`.
3. **Optional Service Dependency Pattern:**
   - Rather than making `Provider.Service` a hard requirement of `LocalModelRegistry.layer`, we leveraged `Context.getOption(context, Provider.Service)`. This allows `LocalModelRegistry` to function seamlessly in headless, CLI, or test contexts without spinning up the full location node graph, while dynamically linking with `Provider.Service` when available.
4. **Branded Schema ID `.make`:**
   - Directly utilized Effect's native `.make` method on `Schema.brand("LocalModel.ID")`, avoiding infinite recursive definitions.

---

## 9. KEY DISCOVERIES & TECHNICAL INSIGHTS

1. **Drizzle Effect SQLite Query Execution:**
   - Multi-row queries require an explicit `.all()` invocation before `.pipe(Effect.orDie)`. Omitting `.all()` leaves an unexecuted query builder that pauses Effect execution.
2. **State Transforms in Effect:**
   - OpenForge's `State.create` provides synchronous replayable state reconstruction. A single registered transform on `Provider.Service` that maps over `localState.models` enables immediate, lock-free updates whenever `providers.reload()` is invoked.
3. **Layer Composition:**
   - When unit testing services that interact with multiple layers, `Layer.provideMerge` preserves both the dependency services (such as `Provider.Service`) and the primary service under test (`LocalModelRegistry.Service`) in the resulting environment.

---

## 10. UNCHANGED ARCHITECTURE GUARANTEES

- **Cloud Provider Independence:** All standard direct cloud integrations (`openai`, `anthropic`, `google`, `openrouter`, `deepseek`, `groq`, `cerebras`, `togetherai`, `fireworks-ai`, `mistral`, `nvidia`) remain 100% intact, untouched, and fully functional.
- **Strict M1 Scope:** Zero inference code, no subprocess spawning, no `llama-server` management, and no streaming code were introduced in this milestone.

---

## 11. FILE SAFETY GUARANTEE

The registry deletion protocol was explicitly verified:

- `registry.remove(id)` deletes **only** the metadata row from the SQLite `local_model` table.
- The physical `.gguf` file on the user's filesystem is **strictly preserved and never modified or deleted**.
- Verified by automated unit test: `performs complete CRUD lifecycle while strictly preserving disk file on deletion`.

---

## 12. FILES CREATED & MODIFIED

### Created Files

- `packages/core/src/local-models/schema.ts` (90 lines)
- `packages/core/src/local-models/sql.ts` (74 lines)
- `packages/core/src/local-models/registry.ts` (523 lines)
- `packages/core/src/local-models/index.ts` (6 lines)
- `packages/core/src/database/migration/20261121160841_local_model.ts` (45 lines)
- `packages/core/test/local-models/registry.test.ts` (615 lines)
- `docs/roadmap/LOCAL_MODEL_M1_IMPLEMENTATION_REPORT.md` (this report)

### Modified Files

- `packages/schema/src/provider.ts` (added `openforgeLocal` to `Provider.ID`)
- `packages/core/schema.json` (updated schema snapshot)
- `packages/core/src/database/schema.gen.ts` (added `LocalModelTable` export)
- `packages/core/src/database/migration.gen.ts` (registered migration `20261121160841_local_model`)

---

## 13. READINESS FOR MILESTONE 2

Milestone 1 provides a clean, robust foundation for **Milestone 2: GGUF Metadata Parser**:

- **Persistence Ready:** All GGUF metadata fields (`architecture`, `parameterCount`, `quantization`, `contextLength`, `capabilities`, `runtimeSettings`) can be passed directly from M2's GGUF header parser into `registry.register()`.
- **Interface Stability:** `LocalModelRegistry.Service` is fully functional and ready to receive inputs from the desktop UI or CLI.
- **Zero Rework:** M2 can focus exclusively on parsing binary GGUF headers and feeding structured results into `LocalModelRegistry`.
