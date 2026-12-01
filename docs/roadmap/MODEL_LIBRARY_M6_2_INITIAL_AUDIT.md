# OPENFORGE — LOCAL AI SUBSYSTEM

# MILESTONE 6.2: MODEL LIBRARY, DISCOVERY, DOWNLOAD & MANAGEMENT INITIAL ARCHITECTURE AUDIT

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream Repository:** `opencode-source/` (Strictly Read-Only, 0 modifications)  
**Milestone:** M6.2 — Model Library, Discovery, Download & Management  
**Date:** November 24, 2026  
**Status:** ARCHITECTURE AUDIT & IMPLEMENTATION BLUEPRINT APPROVED

---

## 1. EXECUTIVE SUMMARY & AUDIT MANDATE

The objective of Milestone 6.2 is to transform OpenForge's local model management subsystem into a native, comprehensive **Model Library**.

OpenForge currently possesses:

- A verified, persistent Local Model Registry (`packages/core/src/local-models/registry.ts`) storing GGUF models in SQLite.
- A high-performance GGUF binary parser and metadata normalizer (`packages/core/src/local-models/gguf/`).
- A managed inference supervisor (`LocalInferenceSupervisor`) and JIT model resolver (`packages/core/src/local-models/runtime/`).
- External local provider adapters for Ollama, LM Studio, and Generic OpenAI services (`packages/core/src/local-providers/`).
- Principled memory estimation algorithms (`packages/core/src/local-models/runtime/memory.ts`).
- Adversarially hardened SSRF and redirect protection (`packages/core/src/local-providers/security.ts`).

However, users must currently manually locate, download, and store `.gguf` files outside OpenForge before importing them. Milestone 6.2 bridges this final friction point by creating an in-app discovery, inspection, streaming download, verification, and personal library management experience.

This audit establishes the architecture, service contracts, data schemas, security boundaries, and step-by-step implementation plan before modifying any production code.

---

## 2. REPOSITORY BASELINE & GIT STATUS

An audit of repository roots was executed:

- **`our-product/`**: On branch `product/main`. Uncommitted files correspond strictly to local model subsystem features (M1–M6.1) and benchmark artifacts.
- **`opencode-source/`**: 100% clean. Zero modified files, zero untracked files (`git status -s` produces no output). Upstream neutrality will remain strictly preserved.

---

## 3. EXISTING LOCAL MODEL ARCHITECTURE REVIEW (M1–M6.1)

OpenForge's local model architecture is built on reusable, Effect-based services:

1. **`LocalModelRegistry` (`packages/core/src/local-models/registry.ts`)**:
   - Manages CRUD operations in the SQLite `local_models` table.
   - Provides `register`, `get`, `list`, `update`, `remove`, `relink`, and `checkAvailability`.
   - Projects models dynamically into `Model.Info` for consumption by the Composer and Agent pipelines with `providerID: "openforge-local"`.
   - **Crucial Rule:** Unregistering a model from the registry removes the SQLite record but never deletes the underlying physical file. File deletion must remain an explicit, separate confirmation.

2. **`LocalInferenceSupervisor` (`packages/core/src/local-models/runtime/supervisor.ts`)**:
   - Controls supervised child processes (`llama-server`) with JIT loading, process tree cleanup, and idle unloading.

3. **`estimateModelMemory` (`packages/core/src/local-models/runtime/memory.ts`)**:
   - Grounded mathematical memory estimation accounting for:
     - Weights footprint ($1.05 \times \text{file size}$)
     - KV cache footprint based on parameter-scaled bytes per token (64 KB for $\le 3\text{B}$, 128 KB for 7B–9B, 192 KB for 14B–32B, 320 KB for 70B+)
     - Activation overhead (bounded between 500 MB and 1.5 GB)
     - Operating system reserve buffer (25% or 2.5 GB to 4.0 GB)
   - Evaluates whether total required bytes fit within `safeAllocationLimitBytes`.

4. **Security Hardening (`packages/core/src/local-providers/security.ts`)**:
   - `validateEndpoint`: Validates URL scheme, port bounds, rejects IPv4-mapped IPv6 metadata (`::ffff:169.254.169.254`, `::ffff:a9fe:a9fe`), link-local (`fe80::`), broadcast, and embedded credential smuggling.
   - `safeFetch`: Intercepts HTTP 301/302 redirects, validating each destination hop, preventing redirect SSRF, and stripping `Authorization` headers on cross-origin redirects.

---

## 4. MODEL DISCOVERY SYSTEM & SOURCE ADAPTER ARCHITECTURE

The discovery system adopts an extensible source-adapter pattern:

```
                          ┌───────────────────────────┐
                          │   ModelDiscoveryService   │
                          └─────────────┬─────────────┘
                                        │
             ┌──────────────────────────┼──────────────────────────┐
             ▼                          ▼                          ▼
    ┌───────────────────┐      ┌──────────────────┐      ┌──────────────────┐
    │ HuggingFaceAdapter│      │OllamaLibraryAdapt│      │  Future Adapters │
    └───────────────────┘      └──────────────────┘      └──────────────────┘
```

### 4.1 Interface Contract: `ModelDiscoverySource`

Each source implements:

```typescript
export interface ModelDiscoverySource {
  readonly id: string
  readonly name: string
  readonly description: string
  search(query: DiscoverySearchQuery, signal?: AbortSignal): Promise<DiscoverySearchResult>
  getModel(id: string, signal?: AbortSignal): Promise<DiscoveredModelDetail>
}
```

### 4.2 Initial Supported Sources

1. **Hugging Face (`huggingface`)**:
   - API: `https://huggingface.co/api/models`
   - Queries public models filtered by tags (e.g. `gguf`, `conversational`, `text-generation`).
   - Retrieves repository metadata, author/publisher, model description, downloads, likes, license, and repository URL.
   - Queries `https://huggingface.co/api/models/{id}/tree/main` to discover all available GGUF files, quantization variants (Q4_K_M, Q5_K_M, Q8_0, etc.), file sizes, and download URLs (`https://huggingface.co/{id}/resolve/main/{filename}`).
   - Safe download URL resolution with author, repo, and branch validation.
2. **Ollama Library (`ollama`)**:
   - Discovers official and popular Ollama library models (e.g. `qwen2.5-coder`, `llama3.2`, `deepseek-r1`, `mistral`, `phi4`).
   - Retrieves model descriptions, available tags, parameter sizes, capabilities (tools, vision, reasoning), and links to `https://ollama.com/library/{model}`.
   - Explicitly distinguishes Ollama-pullable models from direct GGUF file downloads.

### 4.3 Discovery Queries & Controls

- **Search**: Keyword search across model name, publisher, architecture, and family.
- **Sorting**: Popularity (downloads/likes), Recently Updated, Model Size, Relevance.
- **Filtering**: Source adapter, Parameter Size (<3B, 3B-7B, 7B-14B, 14B-32B, >32B), Quantization, Capabilities (Tools, Vision, Reasoning), License.
- **Caching & Rate-Limiting**: In-memory LRU TTL cache (5 minutes) for search results and model details to avoid exhausting public API rate limits.
- **Cancellation**: Full `AbortSignal` forwarding on all outgoing network fetches.

---

## 5. MODEL DETAIL & CAPABILITY EVIDENCE TIERS

Every discovered model provides an exhaustive detail view:

- **Identity**: Title, Publisher/Author, Description, Repository URL, Model Family, Architecture, Release/Update Timestamps.
- **Technical Specifications**: Parameter count, Context window, Model format (GGUF / Ollama), Quantization variants, File size breakdown, Modalities.
- **Capabilities & Evidence Tiers**:
  - `verified`: Formally verified through OpenForge physical benchmark or test execution.
  - `publisher-reported`: Explicitly declared by the model publisher in metadata or modelcard.
  - `inferred`: Estimated through architecture heuristics or parameter thresholds (never displayed as verified).
  - `unknown`: No conclusive evidence available.
- **Runtime Compatibility**:
  - OpenForge Native GGUF: Applicable if GGUF format and within system resource capacity.
  - Ollama: Applicable if available in Ollama library or imported via Modelfile.
  - LM Studio: Applicable if OpenAI-compatible endpoint.
- **Licensing**: Source license identifier (MIT, Apache-2.0, Llama-3.1, etc.), link to official license, with clear flags for non-commercial or ambiguous licenses.

---

## 6. HARDWARE COMPATIBILITY & RESOURCE ESTIMATOR

Reuses and extends OpenForge's M5.1 `estimateModelMemory`:

- **Inputs**:
  - Model file size
  - Parameter count (e.g. "7B", "9B", "14B")
  - Context length (defaulting to 4096 if unspecified for estimate)
  - Host hardware profile (total physical RAM, active free RAM, Metal/CUDA acceleration)
- **Computed Outputs**:
  - Weights memory ($1.05 \times \text{size}$)
  - KV-cache overhead
  - Activation buffer
  - Total estimated RAM
  - Safe allocation ceiling ($75\%$ of system RAM or max $4.0\text{ GB}$ OS reservation)
- **Classification Tiers**:
  1. `likely_compatible`: Total estimated RAM $\le \text{Safe Limit}$.
  2. `potentially_compatible`: Total estimated RAM exceeds safe limit by $< 15\%$ or host is currently under temporary RAM pressure.
  3. `insufficient_resources`: Total estimated RAM exceeds physical capacity.
  4. `unknown`: Hardware memory cannot be reliably measured.

---

## 7. DOWNLOAD MANAGER ARCHITECTURE

Downloads of multi-gigabyte model files must be resilient, resumable, concurrent, and non-blocking.

### 7.1 Lifecycle & State Machine

```
[ pending ] ──( start )──> [ downloading ] ──( pause )──> [ paused ]
                                   │                           │
                                ( complete )               ( resume )
                                   │                           │
                                   ▼                           ▼
                             [ completed ]              [ downloading ]
                                   │
                           ( fail / abort )
                                   │
                                   ▼
                          [ failed / cancelled ]
```

### 7.2 Service Capabilities: `ModelDownloadService`

- **Streaming Pipeline**: Uses Node/Bun streaming response pipes into `fs.createWriteStream`. Buffers are never loaded entirely into memory.
- **Resumability (HTTP Range Requests)**:
  - When paused or interrupted, queries existing partial file size (`fs.statSync(tempPath).size`).
  - Sends HTTP header `Range: bytes=${downloadedBytes}-`.
  - If server responds with HTTP `206 Partial Content`, appends with `{ flags: "a" }`.
  - If server responds with HTTP `200 OK`, restarts file from 0.
- **Speed & ETA Calculation**: Maintains a rolling 5-second moving average of downloaded chunk deltas to calculate transfer rate (MB/s) and estimated time remaining.
- **Concurrency Management**: Supports a configurable concurrency limit (default: 2 active downloads). Additional items remain in `pending` queue.
- **Persistence Across Restarts**: Download jobs are persisted to SQLite table `model_downloads`. Interrupted downloads are safely recovered in `paused` state on app launch.
- **Atomic Finalization**: Downloads to `.tmp` file (`<storage>/incomplete/<id>.tmp`). Upon complete byte verification and checksum validation, atomically renames to `<storage>/<filename>`.

---

## 8. MODEL FILE INTEGRITY & SECURITY ARCHITECTURE

Security is paramount when downloading and storing external model binaries.

1. **Cryptographic Checksum Verification**:
   - Calculates streaming SHA-256 hash using `crypto.createHash("sha256")` as chunks arrive.
   - If the upstream source provides an authoritative SHA-256 (e.g. Hugging Face LFS sha256), compares after download finishes.
   - If checksum mismatches, download fails, temp file is deleted, and error is recorded.
   - If no checksum is available from the source, UI displays: _"Cryptographic checksum not provided by publisher; size verified."_
2. **File Size Enforcement**:
   - Validates that received bytes match `Content-Length`.
3. **URL & Redirect Protection**:
   - All download URLs are parsed and validated with `validateEndpoint`.
   - Uses `safeFetch` / manual redirect validation to follow CDN redirects (e.g. Hugging Face LFS to Cloudflare CDN) while blocking redirects to loopback addresses, local LAN IPs, or cloud metadata endpoints (`169.254.169.254`).
4. **Directory Traversal & Path Sanitization**:
   - File names are stripped of path separators (`/`, `\`), `..`, and control characters via `path.basename` and regex sanitization.
   - Destination path is checked via `path.resolve` and verified to reside strictly within the configured storage directory.
5. **No Auto-Execution or Auto-Import**:
   - Download completion merely finalizes the file on disk. The file is never executed or automatically registered without explicit user initiation.

---

## 9. MODEL IMPORT & REGISTRY INTEGRATION

Once a download completes:

1. **GGUF Inspection**: User can click "Inspect & Import". The file is parsed with `LocalModelGguf.parseGgufFile` to extract architecture, parameter count, quantization, context length, and capabilities.
2. **Registration**: Invokes `LocalModelRegistry.register` with `RegisterInput`. The model is immediately available in the Local Model Registry and projected to `Provider.Service`.
3. **Composer Selection**: The model instantly appears in OpenForge's model selector under the "OpenForge Local (GGUF)" provider.
4. **Ollama Integration**: For Ollama library models, clicking "Pull Model" triggers a call to the local Ollama daemon (`POST /api/pull`) or provides the CLI pull command.

---

## 10. MY MODELS & STORAGE MANAGEMENT

A unified personal library view ("My Models") that reconciles:

- **Registered GGUF Models**: Retrieved from `LocalModelRegistry.list()`.
- **Downloaded Files on Disk**: Scans the download storage directory for `.gguf` files that have not yet been registered.
- **External Local Models**: Shows models discovered from active Ollama and LM Studio instances.
- **Favorites**: Persisted favorite model IDs.
- **Explicit Separation of Unregister vs. Delete**:
  - `Unregister`: Calls `LocalModelRegistry.remove()`. The model disappears from OpenForge's model selector, but the physical file remains intact in storage.
  - `Delete File`: Displays a destructive confirmation modal. Upon confirmation, removes registry entry and deletes the file from disk using `fs.promises.unlink()`.

### Storage Configuration:

- Default storage directory: `~/.openforge/models` (or OS-standard app data path).
- Custom storage directory selection via native directory picker.
- Storage usage widget: Calculates total disk space, free disk space, and space consumed by OpenForge models.

---

## 11. API, PROTOCOL & EFFECT SERVICE DESIGN

### 11.1 Schema (`packages/schema/src/model-library.ts`)

- `DiscoveredModelSummary`
- `DiscoveredModelDetail`
- `DiscoverySearchQuery`
- `DiscoverySearchResult`
- `DownloadJobRecord`
- `DownloadProgressEvent`
- `StartDownloadInput`
- `StorageSettingsRecord`
- `HardwareCompatibilityReport`

### 11.2 Protocol Group (`packages/protocol/src/groups/model-library.ts`)

- `modelLibrary.search`: Search discovered models
- `modelLibrary.detail`: Get model detail
- `modelLibrary.compatibility`: Compute hardware compatibility
- `modelLibrary.startDownload`: Initiate model download
- `modelLibrary.pauseDownload`: Pause download
- `modelLibrary.resumeDownload`: Resume download
- `modelLibrary.cancelDownload`: Cancel download & delete temp
- `modelLibrary.retryDownload`: Retry failed download
- `modelLibrary.listDownloads`: List active and historical downloads
- `modelLibrary.storageInfo`: Get storage directory and disk metrics
- `modelLibrary.updateStoragePath`: Update download directory
- `modelLibrary.deleteFile`: Explicit physical file deletion

### 11.3 Server Handlers (`packages/server/src/handlers/model-library.ts`)

- Connects HTTP API endpoints to core `ModelLibraryService`.

---

## 12. STEP-BY-STEP IMPLEMENTATION PLAN

```
Phase A: Architecture audit & initial report [COMPLETE]
Phase B: Source adapters & discovery service
Phase C: Metadata detail & hardware compatibility estimator
Phase D: Download manager & integrity service
Phase E: Existing registry & provider integration
Phase F: My Models & storage management
Phase G: Desktop UI integration & polish
Phase H: Comprehensive testing & regression verification
Phase H: Final audits, roadmap update & sign-off
```

All modifications remain strictly within `our-product/`. Upstream `opencode-source/` remains pristine.
