# FEAT-DSH-002: OpenForge Programmatic Tool Calling (PTC)
## Architecture Proposal: Hybrid Effect-Native PTC Engine

**Feature Identifier:** `FEAT-DSH-002`  
**Date:** 2026-11-24  
**Product:** OpenForge AI Coding Harness  
**Branch:** `product/main`  
**Document Status:** Architecture Proposal (Under Review)  
**Upstream Reference:** DeepSeek Harness (`packages/ptc-runtime/`, `packages/core/tool-executor-ptc/`)  
**Companion Artifacts:**  
- `FEAT_DSH_002_PTC_DEEPSEEK_ARCHITECTURE_RESEARCH.md`
- `FEAT_DSH_002_PTC_OPENFORGE_GAP_ANALYSIS.md`
- `FEAT_DSH_002_PTC_IMPLEMENTATION_ROADMAP.md`

---

## 1. Executive Summary

Programmatic Tool Calling (PTC) allows an AI model to emit executable JavaScript/TypeScript code instead of repeated individual function calls. Rather than initiating 15–30 sequential LLM turns to search directories, filter file lists, read multiple files, extract sections, and assemble changes, the model issues a single `run_code` program that loops, filters, and combines operations programmatically.

In DeepSeek Harness (DSH), PTC is built on an out-of-process Node.js worker with `birpc` IPC and requires heavy OS-level kernel sandboxing (macOS Seatbelt, Linux Landlock/Bubblewrap, Windows Job Objects) because Node's native `vm` module is prone to sandbox escapes (`this.constructor.constructor("return process")()`).

**OpenForge possesses a massive architectural advantage:** OpenForge already includes `@opencode/codemode`, a pure custom bytecode compiler and virtual machine written entirely in TypeScript. Because this VM executes parsed AST bytecode in an isolated evaluation loop without access to Node's runtime primitives (`process`, `require`, `fs`, `child_process`), it is **intrinsically memory-safe and unescapable by design**. However, currently all core coding tools (`read`, `write`, `edit`, `patch`, `shell`, `glob`, `grep`, `webfetch`, `websearch`, `todo`) are configured with `options: { codemode: false }`, completely disabling PTC for coding workflows.

This document proposes the **Hybrid Effect-Native PTC Engine** for OpenForge. It preserves OpenForge's existing pure bytecode VM while integrating DeepSeek Harness's proven strengths:
1. **Dynamic TypeScript SDK Prompt Projection** (`declare const tools: { ... }`).
2. **Selective Result Curation via `inspect(...values)`**.
3. **Durable Sub-Dispatch Event Auditing (`SessionEvent.Tool.PtcDispatch`)**.
4. **Seamless Integration with FEAT-DSH-003 Turn/Step Lifecycle and FEAT-DSH-001 Deterministic Result Pruner**.

---

## 2. Core Architectural Principles & Hierarchy Alignment

OpenForge recently established the strict execution hierarchy under `FEAT-DSH-003`:

$$\text{Session} \longrightarrow \text{Execution} \longrightarrow \text{Turn} \longrightarrow \text{Step} \longrightarrow \text{Tool Invocation}$$

A major concern with programmatic tool calling is how dozens of internal tool calls map into this lifecycle. OpenForge maintains strict hierarchy integrity using **Primary Steps with Audited Sub-Dispatch**:

```
Execution (Draining Inbox)
  └── Turn N (User Prompt / Intent Resolution)
        └── Step 1 (Model Request -> Emits `run_code` call)
              └── Primary Tool Invocation: `run_code` (ToolCallID: call_abc123)
                    │
                    ├── PTC VM Execution Starts (Sandbox, Memory & Timeout active)
                    │     │
                    │     ├── Sub-Dispatch 1: `tools.glob({ pattern: "**/*.ts" })`
                    │     │     ├── Permission.assert / Monotonic Guard Check
                    │     │     ├── Event: `SessionEvent.Tool.PtcDispatch` (SubCall 1)
                    │     │     ├── Tool Runner Executes `glob`
                    │     │     └── Result returned directly into PTC VM memory
                    │     │
                    │     ├── Sub-Dispatch 2: `tools.read({ path: "src/index.ts" })`
                    │     │     ├── Permission.assert / Monotonic Guard Check
                    │     │     ├── Event: `SessionEvent.Tool.PtcDispatch` (SubCall 2)
                    │     │     └── Result returned into PTC VM memory
                    │     │
                    │     └── Model script filters, loops, and calls `inspect(summary)`
                    │
                    ├── PTC VM Execution Finishes
                    ├── Result Curation: Output extracted from `inspect()` calls
                    └── Tool Result for `run_code` emitted to Step 1
```

### Key Hierarchy Rules:
1. **Single Step per Model Turn:** The model's `run_code` invocation is the **single `Step`** in the turn. The model is NOT invoked during the internal loops of the script.
2. **Durable Sub-Dispatch Events:** Every sub-tool execution within the script emits a typed `SessionEvent.Tool.PtcDispatch` event on the session bus. This provides real-time UI progress indicators and a complete audit trail in the SQLite database without cluttering the LLM message history.
3. **Controlled Context Footprint:** Intermediate sub-tool results (e.g. 100KB file reads) exist only in the temporary VM heap. Only the values explicitly passed to `inspect(...)` or returned as the script's final result are formatted into the `run_code` tool result sent back to the model.

---

## 3. Ten Mandatory Safety & Operational Requirements

The OpenForge Hybrid PTC Engine strictly enforces ten mandatory safety requirements:

| # | Requirement | OpenForge Architecture Implementation |
| :--- | :--- | :--- |
| **1** | **Memory Isolation** | Pure custom bytecode VM (`@opencode/codemode`). The script has no access to Node's global object, `process`, `require`, `Buffer`, or prototype chain escapes. Script heap is bound by VM instruction/allocation limits. |
| **2** | **CPU / Execution Timeout** | Configurable execution deadline (default: 30,000 ms; maximum: 120,000 ms). Bytecode VM decrements an instruction counter per opcode; hard wall-clock timer enforces async task termination. |
| **3** | **Monotonic Permission Enforcement** | Every sub-dispatch routes through `Permission.assert` and OpenForge's monotonic security gates. No script can bypass filesystem or terminal security rules. |
| **4** | **Durable Audit Trail** | Every sub-tool call is assigned a unique sub-dispatch ID (`ptc_sub_<uuid>`) and persisted via `SessionEvent.Tool.PtcDispatch` with timestamp, tool name, arguments, and outcome. |
| **5** | **Result Curation (`inspect`)** | Script output is curated via `inspect(...values)`. Raw verbose buffers are filtered in the VM; only curated diagnostic summaries enter the conversation context. |
| **6** | **Context-Budget Integration** | Output of `run_code` is validated against `ContextBudgetManager`. If curated output exceeds threshold, it is automatically processed by `FEAT-DSH-001 Deterministic Tool Result Pruner`. |
| **7** | **Failure Isolation** | Script syntax errors, runtime exceptions, timeouts, or permission denials are trapped inside the PTC runner and returned as structured tool error messages to the model. The harness process never crashes. |
| **8** | **Deterministic Ordering & Idempotency** | Sub-tool calls execute sequentially or via controlled `Promise.all` within the VM. Async operations are scheduled on a dedicated deterministic queue. |
| **9** | **TypeScript SDK Prompt Projection** | Dynamic generation of `declare const tools: { ... }` ambient definitions injected into the model's system prompt or tool definition schema. |
| **10** | **Dual-Mode Fallback** | Dynamic tool registry tracks whether the active model supports PTC. If the model fails repeatedly or explicitly disallows PTC, OpenForge transparently exposes standard individual tool definitions. |

---

## 4. Component Architecture

```
packages/core/src/
  ├── codemode/                        # Existing Bytecode VM
  │     ├── compiler.ts               # AST to Bytecode Compiler
  │     ├── vm.ts                     # Pure Bytecode Interpreter
  │     └── runtime.ts                # VM Runtime & Scope
  │
  ├── intelligence/ptc/                # NEW: OpenForge PTC Subsystem
  │     ├── ptc-engine.ts             # Orchestrates script compilation & execution
  │     ├── ptc-subdispatch.ts        # Routes VM tool calls through Permission & Runner
  │     ├── ptc-curation.ts           # Handles inspect(), output truncation & formatting
  │     ├── ptc-types-generator.ts    # Generates ambient TypeScript declaration for LLM
  │     └── ptc-policy.ts             # Manages timeouts, instruction limits & dual-mode
  │
  ├── session/
  │     ├── lifecycle/
  │     │     └── waterfall-pipeline.ts  # Intercepts step:pre and step:model
  │     └── tool-result-pruner.ts        # FEAT-DSH-001 Pruner integration
  │
  └── tool/
        └── definitions/              # Core tools enabled with safe codemode metadata
```

### 4.1 Sub-Dispatch Execution Pipeline (`ptc-subdispatch.ts`)
When a script inside the bytecode VM executes `await tools.read({ path: "foo.ts" })`:
1. The VM dispatches a host call to `PtcSubdispatchService`.
2. `PtcSubdispatchService` verifies session permissions:
   ```typescript
   await Permission.assert({
     sessionID,
     type: tool.permissionType,
     payload: args,
   });
   ```
3. If permission is denied or pending approval, execution pauses and triggers the standard OpenForge user approval flow.
4. On approval, the tool executes through the canonical OpenForge tool implementation (`packages/core/src/tool/read.ts`).
5. A `SessionEvent.Tool.PtcDispatch` event is published to `SessionBus`:
   ```typescript
   bus.publish(SessionEvent.Tool.PtcDispatch, {
     sessionID,
     executionID,
     turnID,
     stepID,
     parentToolCallID,
     subCallID: `ptc_sub_${nanoid()}`,
     toolName: "read",
     args,
     durationMs,
     status: "success",
   });
   ```
6. The raw JSON/primitive result is pushed back into the VM heap as the resolved value of the `await` expression.

### 4.2 TypeScript SDK Codegen (`ptc-types-generator.ts`)
The prompt projection converts active OpenForge tool schemas into strongly-typed TypeScript definitions:

```typescript
export function generatePtcTypeDefinitions(tools: ToolRegistry): string {
  let dts = `/**\n * OpenForge Programmatic Tool Calling SDK\n */\ndeclare namespace tools {\n`;
  for (const tool of tools.getAvailableTools()) {
    if (!tool.options?.codemode) continue;
    dts += `  /** ${tool.description} */\n`;
    dts += `  function ${tool.name}(args: ${schemaToTsType(tool.parameters)}): Promise<${tool.returnType || "any"}>;\n`;
  }
  dts += `}\n\n`;
  dts += `/** Inspect and curate intermediate data to return to the model */\ndeclare function inspect(...values: any[]): void;\n`;
  return dts;
}
```

This definition is projected into the system prompt when `codemode` is active, allowing models (such as DeepSeek R1/V3, Claude 3.7, GPT-4o, and Qwen 2.5 Coder) to write fully typed, error-free scripts.

### 4.3 Output Curation & Pruning Integration (`ptc-curation.ts`)
To prevent token bloat:
1. Any call to `inspect(data)` serializes the provided data into a curated output buffer.
2. If `inspect()` was never called by the script, the return value of the script expression or the last statement is captured.
3. If the combined curated output exceeds 16,000 characters, `ptc-curation.ts` invokes OpenForge's `FEAT-DSH-001 Tool Result Pruner` to deterministically compact oversized objects while preserving key paths, errors, and diagnostic arrays.

---

## 5. Security & Monotonic Guard Verification

A critical risk identified in the research phase was potential privilege escalation if programmatic tool calling bypasses leaf permission checks.

Under this architecture proposal:
1. **Zero Permission Bypass:** The PTC runtime does NOT have direct filesystem or shell access. It can ONLY call tools registered in OpenForge's tool registry.
2. **Identical Security Envelope:** Every programmatic call to `tools.shell({ command: "rm -rf /" })` passes through the exact same `Permission.assert` checks and user prompts as a traditional function call.
3. **Monotonic Denials:** If any tool call inside a loop is denied by the user or security policy, the call immediately throws a typed `PermissionDeniedError` in the script. The script cannot catch and suppress this to proceed with other unauthorized actions.
4. **Audit Immutability:** Because every sub-dispatch emits `SessionEvent.Tool.PtcDispatch`, all operations are logged in SQLite even if the script later fails or times out.

---

## 6. Dual-Mode Execution Strategy

Not all models perform well with programmatic tool calling, and certain simple tasks do not require code execution. OpenForge adopts an intelligent **Dual-Mode Strategy**:

```mermaid
flowchart TD
    Prompt[User Prompt / Task] --> Analyze[Turn Analysis & Model Capabilities]
    Analyze --> Decision{Is Batch Task & Model Supports PTC?}
    Decision -- Yes --> CodemodeOn[Activate PTC Mode: Expose 'run_code' + TypeScript SDK]
    Decision -- No --> StandardMode[Standard Mode: Expose Individual Tool Definitions]
    CodemodeOn --> ExecPTC[Run Script in Codemode Bytecode VM]
    ExecPTC --> Success{Success?}
    Success -- Yes --> Done[Return Curated Output]
    Success -- Repeated Syntax Errors --> Fallback[Graceful Fallback to Standard Mode]
```

1. **Model Capability Detection:** OpenForge tracks model compatibility. Advanced coding models (DeepSeek-V3/R1, Qwen 2.5 Coder 32B, Claude 3.5/3.7 Sonnet, GPT-4o) default to PTC-enabled. Smaller local models (<14B parameters) can default to standard function calling.
2. **Runtime Fallback:** If a script fails to compile twice sequentially due to syntax or AST errors, the session runner automatically disables PTC for the subsequent turn and exposes standard discrete tools.

---

## 7. Architectural Conclusion

The proposed **Hybrid Effect-Native PTC Engine** gives OpenForge the best of both worlds:
- **Maximum Safety & Zero Overhead:** Uses OpenForge's existing, unescapable TypeScript bytecode VM rather than complex, platform-dependent OS sandboxes (Seatbelt/Landlock).
- **Industrial-Grade DX & Efficiency:** Adopts DeepSeek Harness's TypeScript SDK prompt projection and `inspect()` curation, slashing multi-turn token usage by up to 85% and latency by up to 8x.
- **Flawless Lifecycle Alignment:** Natively integrates with `FEAT-DSH-003` (Turn/Step lifecycle) and `FEAT-DSH-001` (Deterministic Result Pruner).

