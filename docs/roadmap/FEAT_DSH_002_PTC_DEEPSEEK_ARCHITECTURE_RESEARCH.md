# FEAT-DSH-002: Programmatic Tool Calling (PTC)
## DeepSeek Harness Implementation Research & Architectural Analysis

**Document Status:** COMPLETE — PHASE 1 RESEARCH ARTIFACT  
**Author:** OpenForge Architecture Team  
**Reference Repository:** `deepseek-harness-reference/` (Branch: `master`, Commit: `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`)  
**Target Product:** `our-product/` (`OpenForge`)  

---

## 1. Executive Summary

Programmatic Tool Calling (PTC) is one of the most powerful architectural capabilities in modern AI coding agents. In traditional function-calling harnesses, every single tool invocation requires a full model inference round-trip: the model outputs a tool call, the harness executes it, appends the result to history, and sends the entire conversation back to the model. For multi-file codebases, complex debugging, and symbol searches, this approach introduces severe bottlenecks:
1. **Multiplied Latency:** 20 tool calls require 20 sequential LLM generations, each taking seconds.
2. **Context Window Saturation:** Raw tool results consume tens of thousands of tokens across turns, pushing models toward context limits.
3. **Loss of Composition:** The model cannot write loops, conditional branches, or local data transformations across tool outputs without human or LLM intervention.

DeepSeek Harness addresses this through **PTC**: the LLM outputs a single `run_code` tool call containing a TypeScript/JavaScript script. That script executes in a confined runtime where host tools are exposed as typed asynchronous JavaScript functions (`await tools.name(args)`). The script loops, aggregates, filters, and transforms data in-process or in a sandboxed child worker, returning only curated, high-signal results to the conversation history.

This document presents a rigorous, evidence-based code investigation of the DeepSeek Harness PTC implementation.

---

## 2. Source Inventory & Package Mapping

The PTC subsystem in `deepseek-harness-reference` spans several decoupled packages:

| Component | DSH Source Package & Location | Primary Role & Responsibility |
| :--- | :--- | :--- |
| **PTC Tool Executor** | `packages/core/tool-executor-ptc/` | Declares the model-facing `run_code` tool transport, coordinates nested sub-calls, manages child dispatches, and renders results. |
| **Abstract Runtime Contract** | `packages/ptc-runtime/ptc-runtime/` | Defines base types (`PtcRuntime`, `PtcRunRequest`, `PtcRunResult`, `PtcOutput`, `PtcImage`, `PtcJsonValue`). |
| **Node.js Execution Provider** | `packages/ptc-runtime/ptc-runtime-node/` | Concrete runtime provider executing TypeScript via Node.js VM contexts, worker processes, and type-stripping. |
| **Evaluators** | `packages/ptc-runtime/ptc-runtime-node/src/evaluators/` | Evaluator strategies: `vm-script.ts` (with top-level await), `async-function.ts` (strict async body), and `scoped-repl.ts`. |
| **Sandbox Confinement** | `packages/sandbox/sandbox/` & `sandbox-local/` | Kernel-level OS sandboxing: macOS Seatbelt (`sandbox-exec`), Linux Landlock & Bubblewrap (`bwrap`), Windows ACL tokens. |
| **Tool Execution Pipeline** | `packages/core/tools/pipeline/` | The host-side invocation pipeline through which every nested PTC sub-dispatch is routed. |
| **TypeScript SDK Codegen** | `packages/core/tool-executor-ptc/src/ts-types.ts` | Pure projection that compiles JSON Schema tool definitions into the `tools:sdk` TypeScript declaration string for the system prompt. |

---

## 3. Runtime Architecture & Execution Lifecycle

### 3.1 End-to-End Execution Trace

```mermaid
sequenceDiagram
    autonumber
    actor Model as DeepSeek LLM
    participant Agent as DSH Agent Loop
    participant PTC as PtcExecutor (ptc.ts)
    participant Worker as ProgramWorker (worker.ts)
    participant Evaluator as Node VM / Evaluator
    participant HostPipeline as ToolExecutionPipeline
    participant Tool as Target Tool Body (e.g. read_file)

    Model->>Agent: Tool Call: run_code({ code: "...", description: "..." })
    Agent->>PTC: execute(args, execContext)
    PTC->>Worker: run(spec, bindings) with OS Sandbox
    Worker->>Evaluator: stripTypeScriptTypes(code) & evaluate()
    
    loop Programmatic Execution
        Evaluator->>Evaluator: Execute local loops, logic, conditionals
        Evaluator->>Worker: await tools.file_read({ path: "foo.ts" })
        Worker->>PTC: IPC: callBinding("tools", "file_read", args)
        PTC->>PTC: jsonNormalizeArgs & assign subCallId
        PTC->>HostPipeline: Dispatch via ToolExecutionPipeline
        HostPipeline->>HostPipeline: pre-execute waterfall & Monotonic Guards
        HostPipeline->>HostPipeline: Permission validation & ctx.approval check
        HostPipeline->>Tool: execute(args, context)
        Tool-->>HostPipeline: Raw tool output
        HostPipeline->>HostPipeline: post-execute waterfall
        HostPipeline-->>PTC: ToolExecutionResult
        PTC->>PTC: Emit session event: tool/ptc-dispatch
        PTC-->>Worker: IPC Return: lossless JSON result
        Worker-->>Evaluator: Promise resolves with data
        Evaluator->>Evaluator: inspect(filteredData)
    end

    Evaluator-->>Worker: Completion value & captured inspect logs
    Worker-->>PTC: PtcRunResult ({ output: [...] })
    PTC->>PTC: renderRunOutput (format text, images, truncation notes)
    PTC-->>Agent: Outer run_code ToolResultPart
    Agent-->>Model: Compact, curated turn result
```

### 3.2 Step-by-Step Lifecycle Analysis

#### Step 1: Model Invocation of `run_code`
- Defined in [`packages/core/tool-executor-ptc/src/ptc.ts#L263-L296`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L263-L296).
- The model provides:
  - `code` (string): The TypeScript program to execute.
  - `description` (string): Concise active-voice summary of the program (5–10 words, displayed in UI).
  - Optional `timeoutMs`: Budgeted execution deadline in milliseconds.
  - Optional `sandbox_permissions` & `justification`: Escalation request if wider disk/process access is needed.

#### Step 2: Runtime Initialization & Confinement
- In [`ptc.ts#L301-L330`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L301-L330), `getRuntime()` resolves the active `PtcRuntime` (`ptcRuntimeNode`).
- Standing sandbox policy (`resolveSandboxPolicy`) is queried. If escalation was requested, `approveEscalation` prompts the user via `ctx.approval`.
- A run-scoped `AbortController` (`runController`) is tied to the parent turn's cancellation signal ([`ptc.ts#L336-L339`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L336-L339)).

#### Step 3: TypeScript Stripping & Evaluation
- In [`packages/ptc-runtime/ptc-runtime-node/src/execution.ts#L27`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/execution.ts#L27), the code is type-stripped using Node's built-in `stripTypeScriptTypes` (`node:module`).
- In [`packages/ptc-runtime/ptc-runtime-node/src/evaluators/vm-script.ts#L13-L61`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/evaluators/vm-script.ts#L13-L61), a Node VM context is initialized with standard ECMAScript globals.
- Top-level `await` is transformed and lowered via `processTopLevelAwait` ([`vm-script-await.ts#L5`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/evaluators/vm-script-await.ts#L5)).

#### Step 4: Tool Proxy Interception & Nested Scheduling
- When the running script invokes `await tools.toolName(args)`:
  - The binding function ([`ptc.ts#L463-L476`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L463-L476)) intercepts the call.
  - Sub-call allowance is verified: `++toolCallAttempts > maxSubCalls` throws `ToolCallLimitExceededError` and aborts the run controller ([`ptc.ts#L471-L475`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L471-L475)).
  - Arguments are detached and frozen as lossless JSON via `jsonNormalizeArgs(rawArgs)` ([`ptc.ts#L140-L156`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L140-L156)).
  - A deterministic sub-call ID is generated: `${exec.callId}:ptc:${n}` ([`ptc.ts#L478`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L478)).
  - The call is pushed into a single-lane driver queue (`pendingQueue`).

#### Step 5: Single-Lane Concurrency Scheduler
- In [`ptc.ts#L392-L446`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L392-L446), DSH runs an ordered event-driver loop (`drive()`):
  - **Submission Ordering:** Dispatches start strictly in order.
  - **Parallel vs Exclusive Barrier:** Tools declaring parallel mode overlap up to `maxParallelSubCalls` (default: 8). Exclusive tools (e.g. workspace writes) wait for the pool to drain, run completely alone, and hold an execution barrier through post-execute commit ([`ptc.ts#L404-L428`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L404-L428)).
  - **Commit Cursor:** Results commit through a head-of-line cursor (`commitQueue`) in exact submission order.

#### Step 6: Full Host Security Pipeline Dispatch
- Every sub-call executes through `ToolExecutionPipeline` ([`docs/tool-execution-pipeline.zh.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/docs/tool-execution-pipeline.zh.md)):
  1. `tools/pre-execute` waterfall (transforms input, checks preconditions).
  2. Monotonic security guards (cannot be reordered; evaluate identity and target).
  3. User approval prompt (`ctx.approval`) if an unapproved operation is requested.
  4. Leaf tool execution (`toolBody`).
  5. `tools/post-execute` waterfall (verifies invariants, formats content).

#### Step 7: Dual Logging & Curated Result Separation
- **Host Audit Trail:** Each sub-call records `tool/ptc-dispatch-start` and `tool/ptc-dispatch` in the session event stream ([`ptc.ts#L520-L534`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L520-L534)).
- **Program Return Value:** The tool's typed JSON return value is delivered directly back to the script's promise resolution.
- **Model Context Isolation:** Individual sub-call outputs do **not** become messages in the LLM's conversation history! Only the final `run_code` output (logs, images, and inspect items) is returned to the model ([`ptc.ts#L167-L191`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L167-L191)).

---

## 4. TypeScript SDK Codegen & System Prompt Projection

In DeepSeek Harness, the model does not guess how to call tools. Instead, `ts-types.ts` dynamically projects registered tool schemas into a static TypeScript declaration:

Source: [`packages/core/tool-executor-ptc/src/ts-types.ts#L1-L335`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ts-types.ts#L1-L335).

```typescript
// Example generated tools:sdk prompt projection:
declare const tools: {
  /** Read a file from the workspace filesystem. */
  read_file(args: { path: string; offset?: number; limit?: number }): Promise<{ content: string }>;
  
  /** Search files matching a regex pattern. */
  grep(args: { pattern: string; path?: string }): Promise<Array<{ file: string; line: number; match: string }>>;
  
  /** Write content to a file in the workspace. */
  write_file(args: { path: string; content: string }): Promise<{ success: boolean }>;
};

/** Output inspectable text or images to the user and model transcript. */
declare function inspect(...values: unknown[]): void;
```

### Architectural Highlights of the Codegen:
1. **Stack-Safe Document Tree:** Avoids recursive string concatenation for complex schemas via `TypeDocument` and an explicit work stack ([`ts-types.ts#L77-L93`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ts-types.ts#L77-L93)).
2. **Lossless Escaping:** JSDoc comments are sanitized (`*/` escaped as `*\/`) to prevent prompt injection or broken TypeScript declarations ([`ts-types.ts#L33-L39`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ts-types.ts#L33-L39)).
3. **Identifier Sanitization:** Keys that are valid JS identifiers are rendered bare (`tools.read_file`); invalid identifiers are quoted (`tools["my-custom-tool"]`) ([`ts-types.ts#L20-L25`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ts-types.ts#L20-L25)).

---

## 5. Security, Sandboxing & Invariant Guarantees

### 5.1 Two-Tier Defense Model
DeepSeek Harness implements a multi-layered security model for PTC:
1. **Tier 1 — OS Kernel Sandboxing (Process Confinement):**
   - The Node.js process is spawned under OS-level isolation ([`packages/sandbox/sandbox-local/src/profiles.ts`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/sandbox/sandbox-local/src/profiles.ts)):
     - macOS: `sandbox-exec` profiles restricting filesystem writes outside `workspaceRoot`.
     - Linux: Landlock rules restricting path traversal and Bubblewrap unsharing.
     - Windows: Restricted token sids and DACL trees.
2. **Tier 2 — In-Host Capability Dispatch:**
   - The script inside the worker process has **no direct access** to the host filesystem, network, or environment variables.
   - All external actions must be dispatched over IPC to the host.
   - The host pipeline independently re-evaluates all permissions, security guards, and user approvals for every individual sub-call.

### 5.2 Defense Against Manufactured Authorization
- A PTC script **cannot** manufacture authorization.
- Sub-calls inherit the parent turn's security token (`exec.token`) and agent identity (`exec.agent`).
- If an underlying tool requires user approval or is blocked by policy, the sub-call is rejected by the host pipeline. The denial is returned to the script as a rejected Promise ([`ptc.ts#L504-L506`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L504-L506)).

### 5.3 TOCTOU Argument Freezing
- When raw arguments enter `binding`, they are deep-frozen and detached:
  `jsonNormalizeArgs(value)` creates two detached copies: `dispatched` (passed to tool) and `logged` (stored in event) ([`ptc.ts#L140-L156`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L140-L156)).
- A running script cannot modify argument properties after submitting the call to bypass downstream validation.

---

## 6. Timeouts, Cancellation & Resource Limits

### 6.1 Bounded Deadlines
- The run budget `timeoutMs` is clamped between configured defaults (e.g. 120s) and maximums (e.g. 600s) via `clampTimeout` ([`execution.ts#L77`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/execution.ts#L77)).
- If `timeoutMs` expires, the worker process is sent `SIGKILL` or terminated via IPC, and active dispatches are aborted.

### 6.2 Sub-Call Quotas
- `maxSubCallsPerMinute` (default: 120) and `maxSubCalls` prevent runaway loops:
  `for (let i = 0; i < 1_000_000; i++) await tools.read_file(...)`
  Exceeding the quota throws `ToolCallLimitExceededError` and immediately aborts the run controller ([`ptc.ts#L471-L475`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L471-L475)).

### 6.3 Drain Dispatches on Cancellation
- In [`ptc.ts#L448-L456`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L448-L456), `drainDispatches()` guarantees:
  - If the user clicks "Cancel" mid-run, `runController.abort()` fires.
  - Queued-unstarted dispatches are abandoned.
  - In-flight dispatches are aborted cleanly.
  - Settle events (`tool/ptc-dispatch`) are completely committed before releasing the turn.
  - No orphaned child processes or zombie file locks remain.

---

## 7. Verified Code References

| Capability | File Path in `deepseek-harness-reference/` | Lines |
| :--- | :--- | :--- |
| `run_code` Tool Definition | `packages/core/tool-executor-ptc/src/ptc.ts` | [L263–L296](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L263-L296) |
| Nested Sub-Call Binding | `packages/core/tool-executor-ptc/src/ptc.ts` | [L463–L536](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L463-L536) |
| Single-Lane Concurrency Scheduler | `packages/core/tool-executor-ptc/src/ptc.ts` | [L342–L446](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L342-L446) |
| Detached Argument JSON Normalization | `packages/core/tool-executor-ptc/src/ptc.ts` | [L140–L156](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L140-L156) |
| Output Rendering & Truncation | `packages/core/tool-executor-ptc/src/ptc.ts` | [L167–L191](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ptc.ts#L167-L191) |
| TypeScript SDK Type Projection | `packages/core/tool-executor-ptc/src/ts-types.ts` | [L1–L335](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/core/tool-executor-ptc/src/ts-types.ts#L1-L335) |
| Node VM Script Evaluator | `packages/ptc-runtime/ptc-runtime-node/src/evaluators/vm-script.ts` | [L13–L61](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/evaluators/vm-script.ts#L13-L61) |
| Program Worker Process Management | `packages/ptc-runtime/ptc-runtime-node/src/worker.ts` | [L41–L110](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/ptc-runtime/ptc-runtime-node/src/worker.ts#L41-L110) |
| OS Sandbox Profiles | `packages/sandbox/sandbox-local/src/profiles.ts` | [L1–L150](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/packages/sandbox/sandbox-local/src/profiles.ts#L1-L150) |
| Tool Execution Pipeline Specification | `docs/tool-execution-pipeline.zh.md` | [L1–L80](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/docs/tool-execution-pipeline.zh.md#L1-L80) |

