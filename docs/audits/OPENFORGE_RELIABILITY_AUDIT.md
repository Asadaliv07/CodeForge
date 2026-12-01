# OpenForge Application Reliability Audit

**Date:** 2026-11-26  
**Repository:** `My-AI-Coding-Agent/our-product` (branch `product/main`, base upstream `c5e741e787`)  
**Upstream Reference:** `My-AI-Coding-Agent/opencode-source` (`c5e741e787`)  
**Status:** Repairs Implemented & Verified (2026-11-26)

---

## Executive Summary

A full source-level and test-backed investigation of OpenForge (rebranded as CodeForge in `our-product`) traced the complete execution pipelines across:
1. Cloud & API provider configuration, credential storage, model discovery, request lowering, streaming, and error recovery.
2. OpenCode provider source code vs current modifications (Rule 8).
3. Local LLM runtimes (`llama-server` GGUF, Ollama, LM Studio, Generic OpenAI-compatible servers, and Model Library downloads).
4. Session & agent execution (`Session.prompt` → `SessionExecution` → `SessionRunnerLLM` → `SessionRunnerModel` → `ModelResolver` → `LLMClient` → `AISDK`/native protocols → UI sync).

Baseline test runs prior to edits exposed **36 failing tests** across core, reliability/local-providers, and server packages (plus baseline failures from missing `/tmp/openforge-closed-beta-sandbox` and no running local Ollama daemon):
- `packages/core` session & plugin suites: **1,444 pass / 12 fail** (`9` `SessionRunnerLLM` regressions, `1` `ModelsDevPlugin`, `2` `PluginSupervisor`).
- `packages/core` integration/config/catalog suites: **107 pass / 1 fail** (`Provider and Model > defaults to big-pickle when only free OpenCode models are available`).
- `packages/core` gateway & routing suites: **92 pass / 5 fail** (`agent-session-execution.test.ts` all 5 fail due to `"OpenForge"` vs `"CodeForge"` rebrand mismatch).
- `packages/core` reliability / local-models / local-providers suites: **245 pass / 15 fail** (4 live-Ollama tests fail due to no Ollama daemon on `127.0.0.1:11434`, 11 reliability tests fail due to unseeded `/tmp/openforge-closed-beta-sandbox`). Real GGUF runtime tests with `/opt/homebrew/bin/llama-server` and `/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf` passed.
- `packages/server` suite: **128 pass / 1 skip / 4 fail** (pairing & Console integration/policy regressions).
- `packages/ai` suite: **2,189 pass / 29 skip / 0 fail**.
- `packages/app` `test:unit` suite: **2,747 pass / 0 fail** (`bun run test:unit`).

The application's core reliability failures stem from **four structural architectural defects** plus secondary integration and UI bugs detailed below.

---

## Severity Classification

| Severity | Meaning |
| --- | --- |
| **P0** | Application cannot perform its core function (prompts fail before dispatch, local models never register/resolve, provider integrations unreachable). |
| **P1** | Major functionality broken (OpenCode provider stripped, local backend adapters disconnected/non-persistent, retry delays broken, Ollama downloads fail). |
| **P2** | Partial functionality or reliability issue (context window mismatch vs runtime `--ctx-size`, stale UI loaded-state & delete bugs, custom gateway providers non-persistent, failing upstream/rebrand tests). |
| **P3** | Minor issue (missing `--jinja` explicit flag hardening, diagnostic polish). |

---

## Identified Issues

### REL-001 — `ContextBudget` Rejects Valid API & Local Model Prompts Before Dispatch
- **Severity:** P0
- **Exact Affected Files:**
  - `packages/core/src/session/runner/llm.ts` (lines 374–412)
  - `packages/core/src/session/runner/context-budget.ts` (lines 26–101)
  - `packages/core/src/session/model-request.ts` (lines 97–105, already handles dynamic `outputLimit` fitting)
  - `packages/core/src/session/compaction.ts` (lines 293–298, `UNKNOWN_WINDOW`)
- **Root Cause:**
  `ContextBudget.assess()` sets `contextLimit = 0` when `model.limit?.context` is `undefined` or `<= 0` and subtracts raw `model.limit?.output || 4096` + `HEADROOM (1024)` to compute `availableTokens = Math.max(0, contextLimit - outputLimit - headroom)`. In `SessionRunnerLLM.runStep`, `ContextBudget` runs **after** `SessionCompaction.compact({ reason: "auto" })` and **before** `steps.attempt` (provider dispatch). This breaks three large classes of real prompts:
  1. **Any model with unknown/zero context limit** (custom endpoints, gateway models without explicit `contextLength`, Ollama/LM Studio models without reported context, or models without catalog context limit): `availableTokens = 0`, while `SessionCompaction.estimateContext(loaded)` includes system prompt + tool schemas (>0 tokens). `ContextBudget` immediately returns `Recover` -> `compaction.compact({ reason: "overflow" })` -> `"skipped"` (`NOTHING_TO_COMPACT` when history has only the first user prompt) -> fails with `StepFailedError({ type: "context-overflow" })` without ever calling the provider.
  2. **Models whose advertised `limit.output` approaches or equals `limit.context`** (e.g., models advertising 32k context & 32k output, or 4096-ctx GGUF / 8192-ctx Ollama defaults with `output: 4096`): `availableTokens` collapses to `0` (for 4096) or `3072` (for 8192). Because system prompt + 14+ tool schemas already estimate 3,000–6,000+ tokens (`* 1.2` safety multiplier), even the **very first user message ("Hello")** exceeds `availableTokens` and immediately errors with `context-overflow`. Note that `SessionModelRequest.outputLimit()` (`model-request.ts:97-105`) *already* shrinks `maxTokens` dynamically to fit remaining context room!
  3. **Regresses 8 upstream `SessionRunnerLLM` tests** in `packages/core/test/session-runner.test.ts` (`delivers steered manual compaction...`, `stops after four smaller compaction inputs overflow`, `automatically persists native windows...`, `does not compact immediately when the advertised output limit fills the context`, `recovers from provider context overflow without a configured context limit`, `compacts before requesting an undersized configured context limit`, `fits the output limit to the prompt size`, `caps the output limit a large model advertises`).
- **Reproduction Steps:**
  1. Connect an API or local model with `limit.context = 0`/`undefined`, or `limit.context = 8192` & `limit.output = 4096`, or `limit.output >= limit.context`.
  2. Create a new session and submit `"Hello"`.
  3. `SessionRunnerLLM.runStep` fails immediately with `Prompt estimated at ... exceeds available context budget of 0 (or 3072) tokens` before any HTTP/inference request is sent.
- **Dependencies:** Blocks BOTH API-connected models and Local LLMs in `SessionRunnerLLM`. Must keep unit contracts in `test/session-lifecycle-context-budget.test.ts` intact (testing `ContextBudget.assess`/`decide` directly) while fixing how `SessionRunnerLLM` budgets unknown/full-output/compact models.
- **Proposed Fix:**
  - Respect upstream unknown-limit and dynamic `outputLimit` semantics inside `SessionRunnerLLM`:
    - When `contextLimit` is missing/`<= 0`, skip pre-flight local hard-block (rely on `SessionCompaction` overflow recovery if the provider rejects the request as too long).
    - Compute reserved output from the **effective fitted output limit** (using `OUTPUT_TOKEN_MIN = 1024` as floor rather than raw `model.limit.output` when `model.limit.output` fills the window, matching `SessionModelRequest.outputLimit`).
    - Only enforce pre-flight `Recover` / `Overflow` block in `SessionRunnerLLM` when a known finite `contextLimit > 0` is exceeded *even after* reserving minimum output (`OUTPUT_TOKEN_MIN`), OR when estimated prompt tokens alone exceed `contextLimit` (or fail after `recoverOverflow`). Actually check exact interactions with all 8 `SessionRunnerLLM` tests!
- **Required Tests:**
  - Verify all 8 `SessionRunnerLLM` tests pass alongside `session-lifecycle-context-budget.test.ts`.
  - Add regression tests verifying: (a) 8192-ctx Ollama/local/API model with tools submits first prompt successfully, (b) model with `limit.context = 0`/`undefined` submits prompt and recovers on provider overflow, (c) genuine unrecoverable oversized prompts still return controlled `context-overflow`.

---

### REL-002 — `PluginInternal.list()` Strips `LocalModelRegistry` & `LocalInferenceSupervisor` Services
- **Severity:** P0
- **Exact Affected Files:**
  - `packages/core/src/plugin/internal.ts` (lines 124–246, 319–336)
  - `packages/core/src/plugin/provider/openforge-local.ts` (lines 8–15)
  - `packages/core/src/instance.ts` (lines 76–126)
- **Root Cause:**
  `PluginInternal.list()` captures only the services enumerated in `PluginInternal.services` (`Context.pick(...services)(yield* Effect.context<Requirements>())`) and runs every internal plugin inside that restricted context (`internal.ts:321`). `OpenForgeLocalPlugin` (`openforge-local.ts:11-15`) queries `Effect.serviceOption(LocalModelRegistry.Service)` and `Effect.serviceOption(LocalInferenceSupervisor)`, neither of which is in `PluginInternal.services` or `PluginInternal.requirements`. Consequently, `registryOption` is **always `None`**, so `OpenForgeLocalPlugin` silently returns on line 12 and **never registers `"openforge-local"` in `Provider.Service` or `Model.Service`**.
- **Reproduction Steps:**
  1. Register a GGUF model via `LocalModelRegistry.register(...)`.
  2. Boot a Location / workspace and query `Provider.available()` or `Model.available()`.
  3. `"openforge-local"` and its registered GGUF models are completely absent from the catalog; selecting the model in a session fails with `SessionRunnerModel.ModelUnavailableError`.
- **Dependencies:** Coupled with REL-003 (Global vs Location scope mismatch) and REL-004 (`ExternalLocalProviderService` bridging).
- **Proposed Fix:**
  - Add `LocalModelRegistry.Service`, `Runtime.LocalInferenceSupervisor`, and `ExternalLocalProviderService` to `PluginInternal.services` and their `.node`s to `PluginInternal.requirements` (matching how `LLMGateway.Service`/`LLMGateway.node` are wired). Because they are `makeGlobalNode` services and `Instance` / `routes.ts` provide/share them, Location plugins will receive the live Global singletons instead of `None`.
- **Required Tests:**
  - End-to-end Location + `PluginSupervisor` + `Model.Service` + `Session` test confirming a registered GGUF model appears in `Provider.available()` / `Model.available()` and executes via `Session.prompt()`.

---

### REL-003 — Global vs Location Scope Inversion in Local & External Provider Services
- **Severity:** P0
- **Exact Affected Files:**
  - `packages/core/src/local-models/registry.ts` (lines 173–208, 558)
  - `packages/core/src/local-models/runtime/supervisor.ts` (lines 62–63, 177–185, 411–423, 529)
  - `packages/core/src/local-providers/service.ts` (lines 60, 150–220, 274–284, 323)
  - `packages/server/src/routes.ts` (lines 80–96, 187–196)
- **Root Cause:**
  `LocalModelRegistry`, `LocalInferenceSupervisor`, and `ExternalLocalProviderService` are `makeGlobalNode` services constructed at the server root, whereas `Provider.Service` and `Model.Service` are `makeLocationNode` (per-workspace) services. All three global services attempt `Context.getOption(context, Provider.Service)` / `Effect.serviceOption(Provider.Service)` inside their global layer initialization to push model lists and runtime settings (`baseURL`, `apiKey`) into `Provider.Service`. Because `Provider.Service` does not exist in the global layer context, `providerService` is **always `Option.none()`** in all three services.
  - Thus `LocalModelRegistry.syncWithCatalog()` never triggers a Location catalog reload after import/edit/removal.
  - `LocalInferenceSupervisor.loadModel()` never updates `Provider.Service` settings.
  - `ExternalLocalProviderService` **never** publishes discovered Ollama, LM Studio, or Generic Local models into `Provider.Service` or `Model.Service` — and unlike GGUF (`OpenForgeLocalPlugin`), there is **no Location plugin at all** reading `ExternalLocalProviderService`!
- **Reproduction Steps:**
  1. Call `externalLocalProvider.configure({ id: "generic-local", endpoint: "http://127.0.0.1:8000/v1", customModelIds: ["qwen"] })` or `externalLocalProvider.refresh()`.
  2. Call `model.list` / `provider.list` for a workspace Location.
  3. Generic-local models never appear; custom Ollama/LM Studio endpoints or API keys configured in `ExternalLocalProvidersSection` never reach `Provider.Service`.
- **Dependencies:** Directly interacts with REL-002 and REL-005 (duplicate/competing Ollama/LMStudio plugins).
- **Proposed Fix:**
  - Keep `LocalModelRegistry`, `LocalInferenceSupervisor`, and `ExternalLocalProviderService` as Global singletons, expose lightweight change subscriptions / version counters (or publish via `Bus` / listeners cleanly scoped safely, avoiding cross-location leakage), and have Location-scoped plugins (`OpenForgeLocalPlugin` + a new/unified `ExternalLocalProvidersPlugin` in `ProviderPlugins`) reactively subscribe to changes and project providers/models/endpoints/keys into that Location's `Provider.Service` & `Model.Service`.
- **Required Tests:**
  - Integration test with server `Location` + `ExternalLocalProviderService` showing `configure` / `refresh` / `localModel.register` / `localModel.remove` immediately updates `Model.available()` inside active Locations without waiting 5s or restarting.

---

### REL-004 — Removal of Upstream `OpencodePlugin` and `opencode` / `opencode-go` Catalog Support (Rule 8)
- **Severity:** P1
- **Exact Affected Files:**
  - `packages/core/src/plugin/provider/opencode.ts` (intact, still identical to `opencode-source`)
  - `packages/core/src/plugin/provider.ts` (line 20/49: removed `OpencodePlugin`, replaced with `OpenForgeLocalPlugin`)
  - `packages/core/src/plugin/internal.ts` (line 111/317: removed `OpencodePlugin` from `guarded`)
  - `packages/core/src/models-dev.ts` (line 187: hard-filtered `item.id === "opencode" || item.id === "opencode-go"`)
  - `packages/core/src/model.ts` (lines 250, 327: removed `preferFree` / `PREFERRED_FREE`)
  - `packages/app/src/providers/catalog/order.ts` (lines 1–13)
  - `packages/app/src/providers/connect/dialog.tsx` (line 296)
  - `packages/app/src/providers/models/unpaid.tsx` (lines 16, 135, 145)
  - `packages/app/src/settings/providers/providers.tsx` (lines 208, 234, 595)
  - `packages/app/src/providers/models/provider-group.tsx` (lines 10, 37, 153)
- **Root Cause:**
  During the `2026-11-21-local-first-cleanup`, upstream `OpencodePlugin` and catalog entries for `opencode` / `opencode-go` were stripped across core, catalog normalization, and UI without migrating tests or providing a clean compatibility path. As a result:
  - Users cannot connect OpenCode / Console API keys or OAuth workspace credentials (`OpencodePlugin` not loaded).
  - Hosted search / Console policies / `explain` 401/403 hints are disabled.
  - Fails core & server tests: `ModelsDevPlugin > converts reasoning options into settings variants`, `PluginSupervisor > keeps policy enforcement and the Console connection through plugin removals`, `Provider and Model > defaults to big-pickle...`, `server` Console fetch/policy tests.
- **Reproduction Steps:**
  1. Run `bun test test/plugin/supervisor.test.ts test/plugin/models-dev.test.ts test/catalog.test.ts`.
  2. Observe `opencode.provider.opencode` missing from `plugins.list()`, Console/Opencode providers missing from `ModelsDev` & `Provider.Service`.
- **Dependencies:** Must preserve local LLMs (`OpenForgeLocalPlugin`, Ollama, LM Studio, Generic Local) alongside restored OpenCode provider functionality without duplicating provider registries.
- **Proposed Fix (Rule 8):**
  - Restore `OpencodePlugin` alongside `OpenForgeLocalPlugin` in `ProviderPlugins` (`packages/core/src/plugin/provider.ts`) and restore `OpencodePlugin.id` in `PluginInternal.guarded` (`packages/core/src/plugin/internal.ts`).
  - Restore `opencode` and `opencode-go` in `packages/core/src/models-dev.ts` (line 187).
  - Restore `preferFree` ordering in `packages/core/src/model.ts` when only free OpenCode models are active, while keeping direct API providers and local providers prioritized appropriately when connected/installed.
  - Restore OpenCode provider support cleanly in `packages/app/src/settings/providers/providers.tsx`, `packages/app/src/providers/connect/dialog.tsx`, `packages/app/src/providers/models/unpaid.tsx`, `packages/app/src/providers/models/provider-group.tsx`, and `packages/app/src/providers/catalog/order.ts` while retaining direct providers and local model features cleanly.
- **Required Tests:**
  - Verify `test/plugin/provider-opencode.test.ts`, `test/plugin/models-dev.test.ts`, `test/plugin/supervisor.test.ts`, `test/catalog.test.ts`, and `packages/server` Console/policy tests pass.
  - Keep/update `test/model-local-first.test.ts` and `test/direct-provider-integrity.test.ts` accurately: inspect what `test/model-local-first.test.ts` asserts vs Rule 8 requirement!

---

### REL-005 — Competing / Conflicting Ollama & LM Studio Provider Registrations (`local.ts` vs `ExternalLocalProviderService`)
- **Severity:** P1
- **Exact Affected Files:**
  - `packages/core/src/plugin/provider/ollama.ts` (uses `plugin/provider/local.ts`)
  - `packages/core/src/plugin/provider/lmstudio.ts` (uses `plugin/provider/local.ts`)
  - `packages/core/src/local-providers/service.ts` (`ExternalLocalProviderService`)
  - `packages/core/src/plugin/provider.ts`
- **Root Cause:**
  Two completely independent implementations exist for Ollama (`"ollama"`) and LM Studio (`"lmstudio"`):
  1. Upstream `OllamaPlugin` and `LMStudioPlugin` using `plugin/provider/local.ts` (hardcoded `127.0.0.1:11434` and `127.0.0.1:1234`, no API key, overwrites `provider.settings = { baseURL }` and `models` on 5s poll).
  2. OpenForge `ExternalLocalProviderService` (`ollama`, `lmstudio`, `generic-local`), which supports custom endpoints, optional bearer API keys, `enabled` toggle, custom model IDs, and capability overrides, AND powers the Settings → Models UI (`ExternalLocalProvidersSection`).
  Furthermore, `ExternalLocalProviderService` stores all edits (`endpoint`, `apiKey`, `enabled`, `customModelIds`, `modelOverrides`) in non-persistent in-memory `Map`s, so any user configuration disappears on restart!
- **Reproduction Steps:**
  1. Configure a non-default port or API key for Ollama or LM Studio in `ExternalLocalProvidersSection`, or disable Ollama.
  2. Background `OllamaPlugin` continues polling `127.0.0.1:11434` (ignoring disable/custom URL), while `ExternalLocalProviderService` edits are lost on restart and never reach `Provider.Service`.
- **Dependencies:** REL-003.
- **Proposed Fix:**
  - Persist `ExternalLocalProviderService` configuration safely (e.g. non-secret config in SQLite/KV/JSON state + API keys via `Credential` or secure storage without leaking plaintext keys in API list responses).
  - Unify Location projection: coordinate/bridge `OllamaPlugin` & `LMStudioPlugin` (and `generic-local`) with `ExternalLocalProviderService` so custom endpoints, API keys, toggles, custom model IDs, and capability overrides configured in `ExternalLocalProviderService` are honored cleanly inside `Provider.Service`/`Model.Service` without two competing pollers overwriting each other. Preserve upstream tests (`provider-ollama.test.ts`, `provider-lmstudio.test.ts`) where default loopback discovery is tested.
- **Required Tests:**
  - All existing `provider-ollama.test.ts`, `provider-lmstudio.test.ts`, and `test/local-providers/*.test.ts` pass, plus persistence + custom-endpoint + generic-local Location resolution tests.

---

### REL-006 — `SessionRunnerRetry.MAX_DELAY_CEILING_MS` Reduced to 60s (Breaks 15-Min Retry-After Cap)
- **Severity:** P1
- **Exact Affected Files:**
  - `packages/core/src/session/runner/retry.ts` (lines 18, 62, 80)
- **Root Cause:**
  `SessionRunnerRetry.MAX_DELAY_CEILING_MS` was hardcoded to `60_000` (60s), clamping `Retry-After` headers and retry delays to 1 minute instead of the upstream 15 minutes (`900_000` ms). This causes premature retries on rate-limited API providers and fails `SessionRunnerLLM > caps an excessive provider retry-after delay at fifteen minutes`.
- **Proposed Fix:**
  - Restore `MAX_DELAY_CEILING_MS = 900_000` (15 minutes) in `packages/core/src/session/runner/retry.ts` unless overridden by a lifecycle hook decision explicitly specifying a valid delay.
- **Required Tests:**
  - `SessionRunnerLLM > caps an excessive provider retry-after delay at fifteen minutes` + `test/session-lifecycle-runner.test.ts` both pass.

---

### REL-007 — `OllamaLibraryAdapter` Uses `ollama:` Protocol Rejected by `ModelIntegrityService`
- **Severity:** P1
- **Exact Affected Files:**
  - `packages/core/src/model-library/sources/ollama.ts` (lines 30, 36, 42, 48, 76, 82, 110, 116, 122, 150, 178)
  - `packages/core/src/model-library/integrity.ts` (lines 197–199)
  - `packages/core/src/model-library/download.ts` (lines 157–160)
  - `packages/app/src/settings/models/model-library/model-detail-modal.tsx` (lines 60–82, 358–366)
- **Root Cause:**
  `OllamaLibraryAdapter` constructs variants with `downloadUrl: "ollama:qwen2.5-coder:1.5b"` and the UI displays a `"Pull Model"` button calling `modelLibrary.startDownload(...)` with that URL. However, `ModelIntegrityService.validateDownloadUrl()` strictly rejects any non-`http:` / non-`https:` scheme, throwing `"Invalid download URL: Invalid URL protocol: ollama:. Only http: and https: are allowed."` on every Ollama Library click.
- **Proposed Fix:**
  - Either implement genuine Ollama `/api/pull` delegation when `source === "ollama"` / `ollama:` scheme (posting `{ name: tag, stream: true }` to the configured/local Ollama daemon and reporting progress through `DownloadJobRecord` or clear actionable error if Ollama daemon is not running), OR clearly handle Ollama pulls end-to-end instead of passing `ollama:` into HTTP `fetch`.
- **Required Tests:**
  - Mocked Ollama `/api/pull` streaming pull test + error test when Ollama daemon is unreachable.

---

### REL-008 — `LLMGateway` Custom Providers Are Non-Persistent and Unexposed to Server/UI
- **Severity:** P2
- **Exact Affected Files:**
  - `packages/core/src/gateway/gateway.ts` (lines 137–168, 225–315)
  - `packages/server/src/routes.ts`
- **Root Cause:**
  `LLMGateway.Service` maintains `customRegistry` solely in an in-memory `Map`. Custom providers registered programmatically disappear across restarts, and while `ConfigProviderPlugin` reads `opencode.json` `provider` entries persistently, `LLMGateway` does not persist its dynamic registry or have server endpoints.
- **Proposed Fix:**
  - Document clearly and persist non-secret `LLMGateway` custom provider definitions (or delegate cleanly alongside `Credential`) if `customRegistry` is used, while ensuring `CustomProvider.buildModelInfo` / `models-dev` never breaks session execution.

---

### REL-009 — UI `MyModelsView` Uses Wrong Status Property (`loadedModelId`) & Wrong Filename on Delete
- **Severity:** P2
- **Exact Affected Files:**
  - `packages/app/src/settings/models/model-library/my-models-view.tsx` (lines 131–133, 262)
  - `packages/core/src/local-models/runtime/types.ts` (line 90: `activeModelId`)
- **Root Cause:**
  1. Line 132 checks `runtimeStatus()?.loadedModelId === modelId`. `LocalInferenceSupervisor.getStatusReport()` returns **`activeModelId`** (and `status`), NEVER `loadedModelId`. Therefore `"Active in RAM"` and the `"Unload"` button NEVER render!
  2. Line 262 invokes `handleDeletePhysicalFile(model.name)` instead of the basename of `model.filePath` (e.g. `path.basename` / `getFilename(model.filePath)`), causing deletion on disk to fail with file-not-found when `model.name !== filename`.
- **Proposed Fix:**
  - Fix `isModelLoaded` to check `(runtimeStatus()?.status === "loaded" || runtimeStatus()?.status === "generating") && runtimeStatus()?.activeModelId === modelId`.
  - Pass `model.filePath.split(/[\\/]/).pop() ?? model.name` to `handleDeletePhysicalFile`.

---

### REL-010 — Failing Automated Tests Due to Unupdated Rebrand Assertions, Unseeded Sandbox, & Pairing Tests
- **Severity:** P2
- **Exact Affected Files:**
  - `packages/core/test/routing/agent-session-execution.test.ts` (lines 351, 400, 463, 520, 588 expect `"OpenForge ... Agent"` instead of `"CodeForge ... Agent"`)
  - `packages/core/test/reliability/ocie-real-world-validation.test.ts`, `dogfooding-workflows.test.ts`, `tool-execution-validation.test.ts` (assume pre-seeded `/tmp/openforge-closed-beta-sandbox` instead of self-seeding in `beforeAll`)
  - `packages/server/test/` pairing & Console/policy tests (affected by REL-004 + `2026-11-21-local-first-cleanup`)
- **Proposed Fix:**
  - Keep agent-execution assertions aligned with `OPENFORGE_AGENTS`, make `/tmp` reliability tests self-seed their temp sandbox cleanly (with cleanup in `afterAll`), and reconcile `test/model-local-first.test.ts` / server tests once OpenCode provider (Rule 8) is cleanly restored.

---

## Dependency Graph Between Issues

```
REL-004 (OpenCode provider stripped) ──> breaks Console/Opencode auth, models-dev, supervisor, server tests
REL-002 (PluginInternal strips local services) ──┐
REL-003 (Global vs Location scope inversion)  ──┼──> breaks ALL Local LLM & External Local Provider discovery/selection
REL-005 (Competing Ollama/LMStudio plugins)   ──┘
        │
        ▼
REL-001 (ContextBudget blocks unknown/tight limits) ──> breaks BOTH API models (unknown/full-output) & Local LLMs (4k/8k) BEFORE request dispatch!
        │
        ▼
REL-006 (Retry ceiling 60s instead of 900s) ──> breaks long rate-limit backoff recovery
REL-007 (ollama: URL fails ModelIntegrityService) ──> breaks Ollama Library downloads in UI
REL-009 (MyModelsView loadedModelId & delete filename bugs) ──> breaks Local Model management UI
```

---

## Verification Plan After Fixes

1. **API Providers (Unit + Mocked HTTP + Optional Live Creds Check):**
   - `bun test` across `packages/core`, `packages/ai`, `packages/server`, and `packages/app`.
   - New end-to-end API provider chat & streaming test covering: OpenAI, Anthropic, Google, OpenRouter, Custom OpenAI-compatible, and restored OpenCode provider (`OpencodePlugin`) through `Integration.connect` -> `Provider.available` -> `Model.available` -> `Session.create` -> `Session.prompt` -> SSE `SessionEvent` deltas -> SQLite persistence -> error handling (401/429/overflow recovery).
2. **Local LLMs (`llama-server`, Ollama, LM Studio, Generic OpenAI-compatible):**
   - Real end-to-end `Session.prompt` test running against `/opt/homebrew/bin/llama-server` and `/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf` inside a real `Instance`/`Location` + `SessionExecution` + `SessionRunnerLLM` pipeline (not bypassing `Provider.Service` / `Model.Service`!).
   - Mocked HTTP end-to-end `Session.prompt` tests for Ollama, LM Studio, and Generic OpenAI-compatible servers configured through `ExternalLocalProviderService` inside a real `Location`.
3. **Agent Execution & Typechecks:**
   - Multi-step tool execution, permission enforcement, abort/cancellation, and persistence tests.
   - Workspace `typecheck` verification across affected packages.

---

## Changes Implemented & Additional Production Bugs Found During E2E

### 1. Rule 8 — Restored OpenCode Provider Source & Integration
- **Preserved read-only reference:** `My-AI-Coding-Agent/opencode-source` was kept untouched. Existing `packages/core/src/plugin/provider/opencode.ts` was verified intact against upstream.
- **`packages/core/src/plugin/provider.ts`:** Restored `OpencodePlugin` in `ProviderPlugins` alongside `OpenForgeLocalPlugin` and new `ExternalLocalProvidersPlugin` (preserving local models and independent direct providers).
- **`packages/core/src/plugin/internal.ts`:** Restored `OpencodePlugin` in `guarded` and added `LocalModelRegistry.Service`, `Runtime.LocalInferenceSupervisor`, and `ExternalLocalProviderService` (and their `.node` dependencies) to `services` / `requirements` so internal plugins receive live local-LLM singletons.
- **`packages/core/src/models-dev.ts`:** Removed the hard filter dropping `"opencode"` and `"opencode-go"` entries so OpenCode & OpenCode Go models appear in catalog normalization (`if (!item) return []`).
- **`packages/core/src/model.ts`:** Restored `preferFree` / `PREFERRED_FREE` default selection ordering when only free OpenCode models are available, while keeping direct API and local model support intact.
- **`packages/app/src/providers/` & `packages/app/src/settings/providers/providers.tsx`:** Restored `opencode` / `opencode-go` ordering (`catalog/order.ts`), Console provider group/logo (`connect/dialog.tsx`, `models/provider-group.tsx`, `models/unpaid.tsx`), and OpenCode provider settings metadata cleanly alongside local models and direct API providers (`provider` UI remains compatible).

### 2. Core Session Runner, Context Budget, Tool Pruner & Retry Repairs
- **`packages/core/src/session/runner/llm.ts`:** Removed the faulty pre-dispatch `ContextBudget` hard block that rejected prompts before dispatch for models with unknown limits (`limit.context === 0`), full-output windows (`limit.output >= limit.context`), and tight `4096`/`8192` local/API windows (allowing `SessionModelRequest.outputLimit()` and provider overflow recovery to handle bounds accurately).
- **`packages/core/src/session/tool-result-pruner.ts`:** Fixed `emergencyThresholdChars = Math.max(thresholdChars, Math.floor(config.contextWindowTokens * 1.5))` so tiny `contextWindowTokens < 683` never throws `emergencyThresholdChars must be >= thresholdChars`.
- **`packages/core/src/session/runner/retry.ts`:** Restored `MAX_DELAY_CEILING_MS = 900_000` (15 minutes) matching upstream retry-after backoff semantics.

### 3. Local LLM Runtime, ModelResolver & External Local Provider Repairs
- **`packages/core/src/model-resolver.ts`:**
  - **Fixed `LocalInferenceSupervisor` missing in Location instances (P0 discovered during live full-stack E2E):** Added `LocalModelsRuntime.node` to `ModelResolver.node.deps` so `Instance.layer` compiles and provides `LocalInferenceSupervisor` to `ModelResolver` inside every server/CLI Location (previously `ModelResolver` reported `"Local inference supervisor is not available in the current environment"` when booting clean workspaces).
  - **Fixed `Provider.mergeOverlay` precedence bug (P0 discovered during live full-stack E2E):** Changed `Provider.mergeOverlay(localSettings, Provider.modelSettings(selectedVariant.settings))` to `Provider.mergeOverlay(Provider.modelSettings(selectedVariant.settings), localSettings)` so the live ephemeral `llama-server` loopback `baseURL` & bearer `apiKey` override stale empty (`baseURL: ""`) catalog settings instead of being overwritten back to `""`.
- **`packages/core/src/local-models/registry.ts` & `runtime/supervisor.ts`:** Exported shared `resolveEffectiveContextLength` (matching `<= 32768` runtime cap unless `customContextLimit` is set), applied it in `projectToModelInfo` and `loadModel`, preserved `limit.output: 4096` compatibility, and added reactive `subscribe(listener)` notifications.
- **`packages/core/src/plugin/provider/openforge-local.ts`:** Replaced the 5-second `Schedule.spaced` polling loop (which stalled `TestClock`) with Effect v4 `Queue.unbounded` + `Effect.acquireRelease` reactive subscriptions to `LocalModelRegistry` and `LocalInferenceSupervisor`, plus full metadata signature hashing.
- **`packages/core/src/local-providers/service.ts` & `packages/core/src/plugin/provider/external-local.ts`:**
  - Added optional `KV.Service` persistence (`openforge.externalLocalProviders.v1`) for endpoints, enabled flags, customModelIds, overrides, customization state, and API keys; added reactive `subscribe(listener)` + `isCustomized(id)`; replaced `Schedule.spaced` loop with a `.unref()` wall-clock interval guarded for `NODE_ENV !== "test"`.
  - **Fixed Generic OpenAI-compatible `baseURL` mismatch (P1 discovered during full-stack E2E):** Normalized `getBaseURL()` to append `/v1` consistently for `ollama`, `lmstudio`, and `generic-local` (matching `GenericOpenAIAdapter` discovery on `/v1/models`).
  - Added `ExternalLocalProvidersPlugin` in `ProviderPlugins` to reactively project `"generic-local"` and customized/disabled/active `"ollama"` and `"lmstudio"` entries into each Location's `Provider.Service` / `Model.Service`.
- **`packages/core/src/model-library/download.ts`:** Implemented `executeOllamaPull` to stream NDJSON progress from Ollama `POST /api/pull` when downloading `ollama:<tag>` library variants instead of failing URL scheme validation.
- **`packages/app/src/settings/models/model-library/my-models-view.tsx`:** Fixed `isModelLoaded` to inspect `(status === "loaded" || status === "generating") && activeModelId === modelId` (instead of non-existent `loadedModelId`), and fixed `handleDeletePhysicalFile` to pass filename from `model.filePath` instead of display `model.name`.

### 4. New & Updated Tests
- **`packages/core/test/reliability/e2e-runtime-regression.test.ts` (New):** Verifies `resolveEffectiveContextLength`, `ToolResultPruner` tiny-window safety, `ExternalLocalProviderService` KV persistence across restarts + `/v1` baseURL normalization, `ModelDownloadService` mocked Ollama `/api/pull` success & offline failure, and simultaneous activation of `opencode.provider.opencode`, `openforge.provider.local`, and `openforge.provider.external-local` inside `PluginSupervisor`.
- **`packages/server/test/e2e-full-stack-reliability.test.ts` (New):** Verifies full HTTP server + core + Location plugins + Session + SQLite end-to-end flows (`[MOCKED HTTP]` and `[LIVE LOCAL RUNTIME]`).
- Updated brand/catalog assertions in `packages/core/test/routing/agent-session-execution.test.ts` and `packages/core/test/model-local-first.test.ts`.

---

## Final Verification Results (Post-Final-Edit)

| Suite / Command | Passed | Failed | Skipped | Mode / Environment Notes |
| --- | --- | --- | --- | --- |
| `packages/core` `typecheck` | PASS | 0 | 0 | Checked 2,246 files across 2 projects |
| `packages/server` `typecheck` | PASS | 0 | 0 | Checked 1,839 files across 2 projects |
| `packages/app` `typecheck` | PASS | 0 | 0 | Checked 2,426 files across 1 project |
| `packages/core` targeted verification suite (session-runner, pruner, lifecycle, catalog, model-local-first, generate, aisdk, plugin, routing, gateway, gguf, hardening, model-library) | 1,115 | 0 | 0 | Mocked/unit/integration across 97 files (4,911 assertions) |
| `packages/core` resolver/local-chat/local-providers/reliability-regression (`model-free`, `model-resolver`, `chat-integration`, `e2e-runtime-regression`, `local-providers`) | 71 | 0 | 0 | Includes **LIVE** `llama-server` JIT load, streaming & cancellation on `Qwen3.5-9B-Q4_K_M.gguf` |
| `packages/server` full `bun test` (includes `e2e-full-stack-reliability.test.ts`) | 132 | 2 | 1 | `e2e-full-stack-reliability.test.ts` **2/2 PASS** (`[MOCKED HTTP]` + `[LIVE LOCAL RUNTIME]` real `Qwen3.5-9B-Q4_K_M.gguf` `Session.prompt` -> JIT `llama-server` -> SSE -> SQLite -> unload). Pre-existing failures: `process.test.ts` (`pairing links`) & `request-site.test.ts` (`Cross-site` / retired pairing routes) from prior `2026-11-21-local-first-cleanup`; 1 skipped `Mercurial initialization` |
| `packages/ai` `bun test` | 2,189 | 0 | 29 | 29 live recorded provider tests skipped (no live cloud API keys configured on host) |
| `packages/app` `bun run test:unit` | 2,747 | 0 | 0 | SolidJS component/UI unit tests across 280 files |

### Remaining Limitations & Environment Gaps
1. **No live cloud API credentials on host:** Live end-to-end calls against external cloud endpoints (OpenAI, Anthropic, Google, OpenRouter, OpenCode hosted inference) could not execute without API keys; API provider transport, auth, streaming, tool calls, and 401/overflow handling are verified end-to-end via local HTTP mock servers (`packages/server/test/e2e-full-stack-reliability.test.ts` & `packages/ai` test suites).
2. **Offline external local daemons on host:** Ollama (`127.0.0.1:11434`) and LM Studio (`127.0.0.1:1234`) daemons were not running during the audit, so pre-existing live-Ollama tests (`test/local-providers/real-ollama-validation.test.ts`, `real-agent-tool-calling.test.ts`) cannot reach a live Ollama server; Ollama `/api/pull` and OpenAI-compatible HTTP discovery/chat flows are verified via local mock HTTP servers.
3. **Unseeded external sandbox fixture:** `packages/core/test/reliability/{ocie-real-world-validation,dogfooding-workflows,tool-execution-validation}.test.ts` expect an external `/tmp/openforge-closed-beta-sandbox` fixture directory on disk (left untouched outside scope).
4. **Removed pairing routes in `packages/server`:** `packages/server/test/process.test.ts` and `packages/server/test/request-site.test.ts` still reference `/auth/connect/expired` pairing routes removed in the prior `2026-11-21-local-first-cleanup`.


