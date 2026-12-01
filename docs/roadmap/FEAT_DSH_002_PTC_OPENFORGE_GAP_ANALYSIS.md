# FEAT-DSH-002: Programmatic Tool Calling (PTC)
## OpenForge Architectural Audit & Gap Analysis

**Document Status:** COMPLETE — PHASE 1 RESEARCH ARTIFACT  
**Author:** OpenForge Architecture Team  
**Target Product:** `our-product/` (`OpenForge`)  
**Reference Product:** `deepseek-harness-reference/` (`DeepSeek Harness`)  

---

## 1. OpenForge Current Tool Architecture Audit

An exhaustive code audit was conducted on OpenForge's production codebase to understand how tools are currently defined, discovered, received, and executed.

### 1.1 Tool Registration & Schema Projection
- **Location:** [`packages/core/src/tool.ts#L180-L240`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/tool.ts#L180-L240).
- OpenForge uses `Registry.Service` storing registered tools in a reactive `Ref.Ref<State>`.
- Built-in tools and MCP servers register via `registry.register(tool)`.
- Tools declare an Effect Schema or StandardSchema for input, and an optional schema for output.
- In [`packages/core/src/tool/runtime.ts#L22-L29`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/tool/runtime.ts#L22-L29), `definition(tool)` converts each `Tool.Info` into an OpenAI-compatible JSON Schema `ToolDefinition`.

### 1.2 Tool Reception & Model Streaming
- **Location:** [`packages/core/src/session/runner/step.ts#L50-L150`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/session/runner/step.ts#L50-L150).
- In `step.ts:attempt`, the runner initiates an LLM stream. As the provider returns `tool-call` chunks, OpenForge streams tool input into memory.
- When a `tool-call` chunk finishes, it launches tool execution via `prepared.executeTool(call)`.

### 1.3 Tool Execution & Permission Enforcement
- **Location:** [`packages/core/src/session/model-request.ts#L447-L461`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/session/model-request.ts#L447-L461), [`packages/core/src/tool/runtime.ts#L31-L63`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/tool/runtime.ts#L31-L63).
- Tool execution runs through `runtime.ts:execute`:
  1. `decodeInput`: parses and validates arguments against the schema.
  2. `tool.execute`: runs the actual tool implementation.
  3. Leaf Permission Assertions: Every destructive leaf tool (`FileWrite.write`, `shell.ts:60`, `read.ts`, `patch.ts`, `webfetch.ts`) directly calls `Permission.assert`.
  4. Defect Tunneling: If a user or policy declines an action, `Permission.DeclinedError` is thrown as an Effect defect (`Effect.die`), bypassing generic tool try/catch blocks until caught at `model-request.ts:449` via `Effect.catchCauseFilter`.

### 1.4 Critical Audit Finding: The Hidden CodeMode Subsystem
OpenForge already possesses a bytecode-compiled JavaScript interpreter in [`packages/codemode`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/codemode) and a tool wrapper in [`packages/core/src/codemode/tool.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/codemode/tool.ts) (`execute`).

**HOWEVER, an audit of all tool plugins reveals a critical limitation:**
Every core developer tool explicitly marks:
```typescript
options: { codemode: false }
```
Verified in:
- `read.ts:49`: `options: { codemode: false }`
- `write.ts:41`: `options: { codemode: false, permission: "edit" }`
- `edit.ts:271`: `options: { codemode: false, permission: "edit" }`
- `patch.ts:65`: `options: { codemode: false, permission: "edit" }`
- `shell.ts:349`: `options: { codemode: false }`
- `glob.ts:60`: `options: { codemode: false }`
- `grep.ts:78`: `options: { codemode: false }`
- `webfetch.ts:138`: `options: { codemode: false }`
- `websearch.ts:43`: `options: { codemode: false }`
- `question.ts:58`: `options: { codemode: false }`
- `subagent.ts:104`: `options: { codemode: false }`

**Architectural Consequence:**
Because every core coding tool is marked `codemode: false`, the model is **forbidden** from calling `read`, `write`, `edit`, `patch`, `shell`, `grep`, or `glob` from code! The only tools exposed in OpenForge's current `execute` catalog are internal schedule/artifact utilities and MCP endpoints.
Consequently:
- OpenForge currently forces 100% of core developer tasks through sequential, multi-turn LLM function-calling.
- To inspect 15 files and run 3 shell tests, OpenForge must execute **18 separate model round trips**!

---

## 2. Comparative Capability Matrix

| Capability Dimension | DeepSeek Harness (DSH) | OpenForge (Current) | Architectural Gap | Adoption Priority |
| :--- | :--- | :--- | :--- | :--- |
| **1. Programmatic Execution Runtime** | Dedicated `PtcRuntimeNode` with Node VM / child worker. | Pure bytecode interpreter in `@opencode/codemode`. | DSH uses Node subprocesses; OpenForge has a memory-safe bytecode interpreter, but it lacks core tools. | **P0 (Seam Exists, Core Tools Disabled)** |
| **2. TypeScript SDK System Prompt Projection** | Generates dynamic TypeScript declaration (`declare const tools: { ... }`) in `tools:sdk` system prompt. | Emits text-based catalog description (`CodeModeCatalog`) in instructions. | OpenForge lacks TypeScript typing in the prompt; models generate more syntax errors without TypeScript types. | **P1 (High Quality)** |
| **3. Core Developer Tool Programmatic Calling** | All core tools (`file_read`, `file_write`, `grep`, `glob`, `bash`) callable via `await tools.name(...)`. | Core tools explicitly set `codemode: false`. Model cannot script file or shell tools. | **Massive Gap**: OpenForge cannot script coding workflows. | **P0 (Absolute Blocker for PTC)** |
| **4. Local Variable & Data Composition** | Full JS/TS variable assignment, loops (`for`, `while`), arrays, mapping, filtering. | Supported by `@opencode/codemode` VM, but only for MCP/artifact tools. | Genuinely missing for coding tools. | **P0 (High Impact)** |
| **5. Sub-Dispatch Audit Logging** | Logs `tool/ptc-dispatch-start` and `tool/ptc-dispatch` events to durable session history. | Progress reported as ephemeral TUI state (`calls` Ref); no durable session events for individual sub-calls. | Missing durable audit trail for sub-dispatches. | **P1 (Auditability & Safety)** |
| **6. Result Isolation from Model Context** | Sub-calls return to program memory only; model receives only outer curated `inspect(...)` output. | `execute` returns combined `output` and `toolCalls` list, but without `inspect(...)` control. | Partial gap: OpenForge returns everything rather than letting model curate. | **P1 (Token Efficiency)** |
| **7. Concurrency & Parallel Sub-Dispatch** | Single-lane driver with `maxParallelSubCalls` (up to 8 concurrent) and exclusive barriers. | Sequential execution inside the interpreter; `Promise.allSettled` supported in VM. | OpenForge lacks concurrency governance and exclusive lock barriers for sub-dispatches. | **P2 (Optimization)** |
| **8. Rate Limiting & Runaway Loop Protection** | Strict quotas: `maxSubCallsPerMinute` (120) and `maxSubCalls` (aborts if exceeded). | VM has opcode execution step limits, but lacks explicit sub-call count ceiling. | Missing dedicated sub-dispatch limit. | **P1 (Safety)** |
| **9. Permission Validation** | Sub-calls pass through `ToolExecutionPipeline` with monotonic guards and `ctx.approval`. | Sub-calls pass through `executeTool` which hits `Permission.assert` at leaf tools. | **No Gap**: OpenForge's leaf `Permission.assert` is robust and tunnels declines as defects. | **Preserve & Leverage** |
| **10. Kernel-Level OS Sandboxing** | OS-level sandboxing (macOS Seatbelt, Linux Landlock/bwrap, Windows ACL). | None (relies on application-level `Permission.assert`). | DSH runs native Node processes, so it requires OS sandboxing. OpenForge's VM cannot execute OS syscalls. | **Architectural Divergence** |
| **11. Turn & Step Lifecycle Harmony** | PTC runs inside turn; sub-dispatches logged as child events. | FEAT-DSH-003 Turn & Step lifecycle active in `llm.ts` and `step.ts`. | PTC must be mapped to Step execution without corrupting `turn` or `step` numbers. | **P1 (Integration)** |
| **12. Context Budget Safety** | Fixed timeout and output truncation notes. | FEAT-DSH-003 `ContextBudget.assess` validates budget before step dispatch. | PTC outer output must be bounded and monitored by Context Budget. | **P0 (Safety)** |
| **13. Tool Result Pruner Harmony** | Outer result subject to compaction; sub-calls stay in session events. | FEAT-DSH-001 pruner runs in `model-request.ts`. | Outer `execute`/`run_code` result must be prunable by FEAT-DSH-001 pruner. | **P1 (Integration)** |
| **14. Multi-Modal (Image) Passing** | Dedicated `PtcImage` wrapper with local filesystem path exposure. | `ExecuteFile` collects base64 data URIs. | OpenForge uses base64 data URIs; DSH uses filesystem paths. | **Low Priority** |

---

## 3. Gap Classification

### 3.1 Capabilities Already Present in OpenForge
1. **Bytecode Compiler & Pure VM (`packages/codemode`):**
   OpenForge has a complete AST-to-bytecode compiler, opcode interpreter, and standard library (`stdlib/`). This is a **major asset**: unlike DSH, which must spawn heavy Node.js subprocesses and configure complex OS-level sandboxes (Seatbelt/Landlock) to prevent the script from calling `process.exit()` or `fs.unlinkSync()`, OpenForge's `@opencode/codemode` **physically cannot execute native syscalls**.
2. **Leaf Permission Enforcement (`Permission.assert`):**
   Every leaf tool validates path boundaries and prompts the user on unauthorized actions. Declines tunnel safely as defects (`Effect.die`).
3. **Turn & Step Lifecycle (FEAT-DSH-003):**
   Turn and Step counters, ephemeral event publishing (`turn.started`, `turn.ended`), and pre-step intent checks are established.
4. **Deterministic Tool Result Pruning (FEAT-DSH-001):**
   Historical tool results in the transcript are automatically head-and-tail pruned without mutating stored records.
5. **Context Budgeting (FEAT-DSH-003):**
   Safety-adjusted token estimation and bounded overflow recovery prevent context window overflow before provider dispatch.

### 3.2 Capabilities Partially Present
1. **Tool Progress Reporting:**
   `CodeModeTool` currently emits progress updates via `context.progress({ toolCalls })`, but this is ephemeral TUI state rather than durable session log events.
2. **Catalog Description:**
   `CodeModeCatalog` renders a Markdown list of signatures in instructions, but does not provide static TypeScript SDK definitions (`tools:sdk`) with JSDoc comments.

### 3.3 Capabilities Genuinely Missing
1. **Core Coding Tools Availability in CodeMode:**
   The fundamental blocker: all core file and shell tools are hardcoded to `codemode: false`.
2. **Durable Sub-Dispatch Event Streaming:**
   When an inner tool runs inside code mode, OpenForge does not emit `SessionEvent.Tool.PtcDispatch` events to the database or event bus.
3. **Prompt-Level TypeScript SDK Codegen:**
   No automated projection from `Tool.Info` schemas to TypeScript `declare const tools: { ... }` in the prompt.
4. **Selective Output Inspection (`inspect(...)` API):**
   OpenForge currently dumps the entire program return value and call summary into the prompt, whereas DSH allows the model to select exactly what to output via `inspect(...)`.
5. **Sub-Call Quotas & Rate Limits:**
   No safeguard against scripts executing 10,000 sub-tool calls in a loop.

### 3.4 Features Where OpenForge Has a Superior Implementation
1. **Zero-Vulnerability Pure Bytecode VM:**
   DeepSeek Harness uses Node.js VM (`node:vm`) or subprocesses. Node's `node:vm` is famously **not** a security sandbox (it can escape via `this.constructor.constructor("return process")()`), forcing DSH to maintain platform-specific C++ kernel sandbox wrappers (`sandbox-windows-acl`, Seatbelt, Landlock). OpenForge's `@opencode/codemode` is a pure interpreter written in TypeScript with zero host bindings unless explicitly provided in the `Run` context. It is immune to Node VM escape exploits.
2. **Effect-TS Concurrency & Cancellation:**
   OpenForge uses Effect fibers. If a user cancels a turn or a timeout triggers, the fiber is instantly interrupted, safely tearing down all child fibers and tool executions without orphaned processes or zombie handles.
3. **Unified Schema Validation:**
   OpenForge uses StandardSchema and Effect Schema with automated input repair for local models ([`packages/core/src/tool/runtime.ts#L65-L88`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/packages/core/src/tool/runtime.ts#L65-L88)).

---

## 4. Gap Analysis Conclusion

OpenForge does **not** need to adopt DeepSeek Harness's heavy Node.js subprocess model, platform-specific C++ sandbox bindings, or `birpc` IPC infrastructure. OpenForge already has a vastly superior, pure, memory-safe execution engine in `@opencode/codemode`.

**The actual gap in OpenForge is operational, not foundational:**
1. Core developer tools must be enabled for programmatic calling (`codemode: true`).
2. Sub-tool dispatches must be audited via durable `SessionEvent` records (`tool/ptc-dispatch`).
3. Registered tools must project a clean TypeScript SDK (`declare const tools`) into the prompt.
4. The execution environment must support `inspect(...)` for curated output and strict sub-call rate limiting.
5. PTC must integrate seamlessly into the FEAT-DSH-003 Turn/Step lifecycle and FEAT-DSH-001 pruner.

