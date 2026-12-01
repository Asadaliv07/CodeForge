# OPENFORGE LOCAL AI SUBSYSTEM

## MILESTONE 6: EXTERNAL LOCAL PROVIDER DISCOVERY & INTEGRATION — ARCHITECTURAL AUDIT

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream:** `opencode-source/` (STRICTLY READ-ONLY — 0 modifications)  
**Date:** November 22, 2026  
**Document Version:** 1.0.0  
**Status:** PHASE 0 ARCHITECTURAL AUDIT & INTEGRATION SPECIFICATION

---

## 1. EXECUTIVE SUMMARY

Milestone 6 expands OpenForge's local AI capabilities beyond its internal GGUF runtime (`openforge-local`) to support **externally managed local AI inference providers**. Millions of developers run inference services such as **Ollama**, **LM Studio**, **LocalAI**, **vLLM**, or custom **llama.cpp / OpenAI-compatible** daemons on their workstations.

The objective of Milestone 6 is to provide a seamless, secure, zero-friction discovery and integration layer that detects running local services, queries their model inventories, normalizes model capabilities, and makes them instantly selectable across OpenForge's normal chat, composer, and autonomous agent workflows.

---

## 2. EXISTING ARCHITECTURE ANALYSIS

An in-depth inspection of the current OpenForge codebase reveals the following components:

### 2.1 Provider Architecture (`packages/core/src/provider.ts` & `plugin/provider/`)

- OpenForge features an extensible Effect-based provider system managed by `Provider.Service`.
- Providers are configured with an ID (`Provider.ID`), a name, an activation state (`auto`, `enabled`, `disabled`), a package specifier (e.g. `@opencode/ai/providers/openai-compatible`), and connection settings (e.g. `baseURL`, `apiKey`).
- Built-in provider plugins reside in `packages/core/src/plugin/provider/`.
- A generic helper `createLocalProviderPlugin` exists in `packages/core/src/plugin/provider/local.ts` which provides basic background polling (`Schedule.spaced("30 seconds")`) and registers models if discovery succeeds.
- Plugins for `ollama` (`ollama.ts`), `lmstudio` (`lmstudio.ts`), and `vllm` (`vllm.ts`) exist in rudimentary forms.

### 2.2 Model Catalog & Resolution (`ModelResolver.ts` & `model.ts`)

- `ModelResolver.Service` resolves an active catalog selection (`Provider.ID` + `Model.ID`) into a live AI SDK language model.
- For `openforge-local` (Milestones 1–5), `ModelResolver` invokes `LocalInferenceSupervisor.loadModel()` JIT, receiving dynamic loopback port and bearer token.
- For external providers using `@opencode/ai/providers/openai-compatible`, `ModelResolver` prepares `baseURL` and passes credentials via standard Authorization headers.
- Models expose `capabilities` (`tools`, `input: ["text", "image"]`, `output: ["text"]`) and `limit: { context: number }`.

### 2.3 Local GGUF Subsystem (`packages/core/src/local-models/`)

- Milestones 1–5 established a rock-solid, production-ready internal GGUF subsystem (`LocalModelRegistry`, GGUF binary parser, `LocalInferenceSupervisor`, memory safety advisor in `memory.ts`, signal registry in `process.ts`).
- This internal subsystem runs as an independent supervised daemon (`llama-server`) with zero interference from external services.

### 2.4 Desktop UI & Settings

- Model settings reside in `packages/app/src/settings/models/models.tsx`, which mounts `LocalModelsSection` (`local-models.tsx`).
- Provider connections reside in `packages/app/src/settings/providers/providers.tsx`.
- Currently, external local providers (Ollama, LM Studio) have no dedicated management interface, health indicators, or configuration cards.

---

## 3. REUSABLE ASSETS & INFRASTRUCTURE

OpenForge already possesses strong building blocks that will be leveraged for Milestone 6:

1. **OpenAI-Compatible AI Package:** `@opencode/ai/providers/openai-compatible` handles completions, SSE streaming deltas, and standard function-calling tool invocations over HTTP.
2. **Effect HttpClient:** `effect/http` (`HttpClient`, `HttpClientRequest`, `HttpClientResponse`) provides robust, cancelable, schema-validated HTTP requests with timeouts.
3. **Model Capabilities Schema:** `Model.Capabilities` supports granular capability tagging for tools, multimodal vision, and context limits.
4. **SessionRunner & Agent Tool Execution:** `packages/core/src/session/runner/` and `tool/runtime.ts` automatically respect model tool capabilities and enforce `Permission.Service` policies.
5. **Secret Redaction:** `packages/util/src/redact.ts` (`redactSecret`) provides string-level token masking.

---

## 4. ARCHITECTURAL GAPS & DEFICIENCIES IDENTIFIED

Despite the presence of `createLocalProviderPlugin`, several critical defects and architectural gaps prevent production-grade external provider usage:

| Gap ID     | Description                                                                                                                                                                                                                                                                            | Impact                                                                                            |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------ |
| **GAP-01** | **No Health State or Diagnostics:** If Ollama or LM Studio is closed or crashes, `createLocalProviderPlugin` simply catches the error and silently drops the provider or retains stale entries. The user has no way of seeing whether the server is running, unreachable, or in error. | Confusion; users cannot tell why models disappeared or failed to answer.                          |
| **GAP-02** | **No Custom Endpoint Configuration in UI:** `ollama.ts` defaults to port 11434, `lmstudio.ts` defaults to port 1234. If the user runs Ollama in Docker on port 11435 or LM Studio on a custom port, there is no UI to configure or test the endpoint.                                  | Disables users running non-standard setups.                                                       |
| **GAP-03** | **No Generic Local OpenAI Provider:** Users of LocalAI, text-generation-webui, Jan, Tabby, or standalone llama-server have no native local provider card to connect their base URL, test the connection, and auto-discover `/v1/models`.                                               | Forces users to hack JSON configuration files.                                                    |
| **GAP-04** | **Unsafe Discovery & Lack of SSRF Protection:** Existing discovery attempts do not validate URLs against Server-Side Request Forgery (SSRF) or differentiate between safe loopback addresses (`127.0.0.1`, `localhost`) and arbitrary remote/internal network subnets.                 | Security vulnerability if malicious configs point to cloud metadata services (`169.254.169.254`). |
| **GAP-05** | **Naive Tool & Reasoning Capability Detection:** Ollama reports `capabilities: ["completion", "tools"]` in `/api/show`, but many models lack tool calling or have Jinja template quirks. Capability detection must be principled and allow user override.                              | Small models failing catastrophically when agent tools are passed.                                |
| **GAP-06** | **Blocking / Slow Polling Hazards:** Long HTTP timeouts (15 seconds in `local.ts`) on dead endpoints can tie up resources and produce UI sluggishness.                                                                                                                                 | Slow app startup or settings navigation.                                                          |

---

## 5. PROPOSED INTEGRATION ARCHITECTURE

We design a unified, modular subsystem in `packages/core/src/local-providers/`:

```text
                               OpenForge UI
                        (Settings -> Local AI)
                                   |
                       HTTP API / Protocol Layer
                   (ExternalLocalProviderGroup)
                                   |
                  ExternalLocalProviderService
               +-------------------+-------------------+
               |                   |                   |
         OllamaProvider     LMStudioProvider    GenericProvider
       (127.0.0.1:11434)   (127.0.0.1:1234)    (Custom URL/Key)
               |                   |                   |
               +-------------------+-------------------+
                                   |
                             Security Layer
                 - Strict URL & SSRF Validation
                 - Loopback Enforcement (Unless Explicit)
                 - Bounded Request Timeouts (3s - 5s)
                 - Secret Redaction & Token Masking
                                   |
                           Provider.Service
                                   |
                             ModelResolver
                                   |
                       SessionRunner / Agents
```

### 5.1 Provider Adapters

1. **Ollama Adapter:**
   - Probes `GET /api/tags` and `POST /api/show` with bounded timeouts.
   - Normalizes model parameter size (`details.parameter_size`), family (`details.family`), quantization (`details.quantization_level`), context length (from `model_info`), and tool support (`capabilities.includes("tools")`).
2. **LM Studio Adapter:**
   - Probes `GET /api/v1/models` (or fallback `GET /v1/models`).
   - Extracts architecture, loaded instance context length, vision adapter presence, and `capabilities.trained_for_tool_use`.
3. **Generic OpenAI-Compatible Local Adapter:**
   - Probes `GET /v1/models`.
   - Parses OpenAI-standard model list (`{ data: [{ id: "..." }] }`).
   - Supports user-specified fallback models when `/v1/models` discovery is restricted.
   - Provides live connection testing endpoint.

### 5.2 Security Architecture & SSRF Defense

- **Zero Network Scanning:** The system **NEVER** scans subnets, LAN IP ranges, or random ports.
- **Loopback Default:** Auto-discovery is strictly restricted to `127.0.0.1`, `localhost`, and `::1`.
- **SSRF Guard:** Endpoints targeting cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`), multicast, or broadcast ranges are rejected. Non-loopback endpoints require explicit user configuration.
- **Request Boundaries:** All discovery probes enforce a strict 3,000ms timeout and maximum response size cap (2MB) to prevent buffer exhaustion.
- **Secret Protection:** API keys are never echoed in diagnostics, logs, or error responses.

### 5.3 Health & State Management

Each provider maintains an explicit health state:

- `disconnected`: Service is not running or unreachable on configured port.
- `discovering`: Probing endpoint and fetching models.
- `connected`: Endpoint verified and models successfully cataloged.
- `degraded`: Endpoint responds, but model catalog query failed or returned 0 models.
- `error`: Endpoint returned unexpected HTTP status or invalid payload.

---

## 6. IMPLEMENTATION SEQUENCE

1. **Phase 1: Security & Endpoint Validator:** Implement `security.ts` with SSRF guards, loopback assertions, and URL sanitization.
2. **Phase 2: Core External Provider Architecture:** Implement `ExternalLocalProviderService`, provider types, and normalized model schemas.
3. **Phase 3: Provider Adapters:**
   - Implement Ollama discovery and capability parser.
   - Implement LM Studio discovery and capability parser.
   - Implement Generic OpenAI-compatible discovery and manual model fallback.
4. **Phase 4: Provider Projection & ModelResolver Integration:** Connect `ExternalLocalProviderService` into `Provider.Service` and `ModelResolver`.
5. **Phase 5: Protocol & Server Handlers:** Expose HTTP API endpoints for listing providers, testing connections, updating endpoints, and refreshing catalogs.
6. **Phase 6: Native OpenForge UI:** Build the Local AI provider card in Settings, providing live status badges, endpoint inputs, test buttons, and model inspection.
7. **Phase 7: Comprehensive Testing:** Unit tests, mock server integration tests, security SSRF tests, and regression tests.
8. **Phase 8: Real Hardware Validation & Verification:** Probe host machine for local services (`ollama`) and document results.
9. **Phase 9: Documentation & Roadmap Update.**
