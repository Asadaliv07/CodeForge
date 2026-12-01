# OPENFORGE — LOCAL LLM SUBSYSTEM

## MILESTONE 4: FULL AGENT CAPABILITY INTEGRATION

### ARCHITECTURE AUDIT & TECHNICAL SPECIFICATION

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Upstream:** `opencode-source/` — STRICTLY READ-ONLY  
**Date:** 2026-11-22  
**Status:** AUDIT COMPLETE & SPECIFICATION ESTABLISHED

---

## 1. EXECUTIVE OVERVIEW

Milestones 1 through 3 established the core foundation for local GGUF models in OpenForge:

- **M1:** Dedicated SQLite model registry, branded IDs, and catalog projection.
- **M2:** Fast binary GGUF parser, metadata normalizer, capability detection, and native settings UI.
- **M3 Phase 1:** Engine discovery (`llama-server`), supervised child process isolation, loopback security, Metal GPU acceleration, and streaming inference.
- **M3 Phase 2:** Integration into OpenForge's core AI provider (`OpenForgeLocalPlugin`), JIT model loading via `ModelResolver.prepare`, idempotent fast-path (1ms), and native model selector badging.

Milestone 4 addresses the critical transition from **conversational chat** to **full autonomous agent execution**.

### Core Directive:

Local models must not become a separate, isolated agent system or parallel chat runtime. They must participate directly in OpenForge's **existing agent orchestration infrastructure** (`SessionRunner`, `SessionStep`, `Tool.Service`, `Permission.Service`), inheriting tool execution, approval workflows, Skills, MCP servers, context compaction, and multi-step continuation wherever technically compatible.

---

## 2. EXISTING OPENFORGE AGENT ARCHITECTURE AUDIT

### 2.1 Agent Orchestration & Execution Lifecycle

The OpenForge agent execution lifecycle is orchestrated through Effect.js services in `packages/core/src/session/`:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        User Prompt / Input Event                       │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                          SessionRunner.drain                           │
│                 (packages/core/src/session/runner/index.ts)            │
│  • Manages durable session turn queue & lifecycle handoffs             │
│  • Resolves session intent and checks location readiness               │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                         SessionContext.select                          │
│                 (packages/core/src/session/context.ts)                 │
│  1. Loads session record and active agent definition                   │
│  2. Merges agent and session permissions: Permission.merge(...)        │
│  3. Flushes MCP tool discovery: yield* mcpTools.flush                  │
│  4. Snapshots tool registry against permissions: registry.snapshot()   │
│  5. Assembles combined instructions (builtins, discovery, skills, MCP) │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                         SessionRunnerModel.resolve                     │
│                 (packages/core/src/session/runner/model.ts)            │
│  • Delegates to ModelResolver.prepare                                  │
│  • JIT loads local model into LocalInferenceSupervisor (M3 Phase 2)    │
│  • Binds active loopback endpoint (127.0.0.1:<port>) & bearer token    │
│  • Builds LanguageModel instance via @opencode/ai                     │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                          SessionRunnerLLM.turn                         │
│                 (packages/core/src/session/runner/llm.ts)              │
│  • Multi-step agent loop (while needsContinuation && !stepLimitReached)│
│  • Constructs SessionModelRequest.primary(...)                         │
│  • Dispatches each step attempt to SessionStep.attempt(...)            │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│                           SessionStep.attempt                          │
│                 (packages/core/src/session/runner/step.ts)             │
│  1. Captures pre-execution snapshot (Snapshot.capture)                 │
│  2. Calls llm.stream(request, options) via @opencode/ai                │
│  3. Publishes streaming deltas to Bus (createLLMEventPublisher)        │
│  4. Intercepts event.type === "tool-call"                              │
│  5. Forks tool execution fibers: prepared.executeTool(call)            │
│  6. Truncates tool output if oversized: toolOutput.truncate            │
│  7. Publishes tool outcome (publisher.toolExecution / failTool)        │
│  8. Determines needsContinuation:                                      │
│     true if tools were executed -> loops to next step in LLM.turn      │
│     false if final text delivered -> settles session turn              │
└────────────────────────────────────────────────────────────────────────┘
```

### 2.2 Tool Execution & Schema Pipeline

Tooling is managed centrally by `Tool.Service` (`packages/core/src/tool.ts` and `packages/core/src/tool/runtime.ts`):

- **Tool Registration:** Tools register via `ctx.tool.transform(editor => editor.add({ name, input, output, description, execute }))`.
- **Standard Schema Validation:** Inputs are defined using Effect Schema or StandardSchemaV1. Before tool execution, `runtime.ts: decodeInput` validates arguments. Schema mismatches fail gracefully with structured error issues rather than crashing.
- **Available Native Tools:**
  - `read`: Reads files/directories with line numbering, offset, and limit.
  - `write`: Creates new files or replaces file content entirely.
  - `edit`: Precise text substitution (`oldString` -> `newString`).
  - `patch`: Unified diff chunk application.
  - `shell`: Executes shell commands in child processes with exit code and stdout/stderr capture.
  - `glob` & `grep`: Fast filesystem search and content search.
  - `websearch` & `webfetch`: Web querying and page reading.
  - `skill`: Loads specialized domain knowledge, markdown instructions, and scripts into the prompt.
  - `mcp`: Dynamically bridges tools from external Model Context Protocol servers.
  - `question`: Prompts the user interactively.
  - `todo`: Manages task lists and todo state.

### 2.3 Permission & Approval Pipeline

Security in OpenForge is strictly enforced regardless of model provenance:

- `Permission.Service` evaluates permission rulesets (`allow`, `ask`, `deny`).
- Rules apply per action and resource pattern (e.g., `read: src/**`, `shell: git *`).
- When a tool calls `permission.assert(...)`:
  - `allow`: Immediate execution.
  - `ask`: Dispatches an interactive approval request to the user via the OpenForge UI. Execution fiber blocks until user approves or denies.
  - `deny` / user rejection: Raises `Permission.DeclinedError` as a defect, preventing tool code from catching it and converting a rejection into model text.
- **Absolute Rule:** Local models are subject to identical permission checks. No bypasses exist for local execution.

---

## 3. LOCAL MODEL INTEGRATION POINTS (M1–M3 FOUNDATION)

Milestones 1 through 3 created specific hooks that M4 builds upon:

1. **Model Catalog Projection (`LocalModelRegistry.projectToModelInfo`):**
   - Projects registered models with `capabilities: { tools: boolean, ... }`.
   - Maps `package: "@opencode/ai/providers/openai-compatible"`.
2. **Runtime Process Supervision (`LocalInferenceSupervisor`):**
   - Launches `llama-server` on loopback `127.0.0.1:<port>` with `--api-key <token>`.
   - Metal GPU offloading enabled.
   - Idempotent fast-path resolves in **1ms** for multi-turn steps.
3. **OpenAI-Compatible Chat Protocol (`packages/ai/src/protocols/openai-chat.ts`):**
   - Formats `tools: [...]` schemas into `/v1/chat/completions`.
   - Parses streaming `delta.tool_calls` chunks, reconstructing name, id, and arguments.
   - Emits unified `tool-call` stream events.
   - Formats `role: "tool"` response messages with `tool_call_id`.

---

## 4. COMPATIBILITY GAPS & CHALLENGES FOR LOCAL MODELS

While cloud models have 128k–2M context windows and massive parameter counts (70B–1T+), local models run on consumer/workstation hardware (typically 7B–14B parameters with 4k–32k context). This creates 5 distinct compatibility challenges:

### Gap 1: Unconditional Tool Schema Advertising

- **Current Behavior:** `packages/core/src/session/runner/llm.ts` passes `tools: loaded.tools` unconditionally, regardless of `loaded.model.capabilities.tools`.
- **Problem:** If a user runs a model where `capabilities.tools === false` (e.g. pure conversational, reasoning-only, or small <7B models lacking function calling), OpenForge still advertises 20+ tool schemas in the request. This can cause `llama-server` template failures or cause the model to hallucinate invalid tool syntax.
- **Solution:** Conditionally omit tools when `!model.capabilities.tools`.

### Gap 2: Context Window Exhaustion from Tool Schemas

- **Current Behavior:** OpenForge advertises all permitted builtin and MCP tools. With 25+ tools, the serialized JSON schemas alone can consume **2,500 to 5,000 tokens**.
- **Problem:** On a model with an 8k or 16k context window, tool schemas eat 30–50% of the entire window before the conversation even begins!
- **Solution:**
  1. Optimize tool description delivery.
  2. Implement strict context headroom budgeting in `outputLimit`.
  3. Ensure `isContextOverflowFailure` triggers automatic compaction when local models exceed their limit.

### Gap 3: Tool-Call Syntax & Formatting Robustness

- **Current Behavior:** `llama-server` natively parses tool calls when models have a Jinja2 template with tool markers.
- **Problem:** If a local model outputs slightly malformed JSON arguments (e.g., trailing comma, unescaped quote, missing closing bracket), standard JSON parsing fails.
- **Solution:** Verify and enhance `decodeInput` in `tool/runtime.ts` with lenient JSON repair for minor syntax flaws before rejecting with `Tool.Error`.

### Gap 4: Parallel Tool Call Confusion

- **Current Behavior:** OpenAI chat protocol defaults to `parallel_tool_calls: true` if tools are present.
- **Problem:** Smaller local models (7B–9B) often hallucinate invalid secondary tool calls or generate conflicting parallel requests.
- **Solution:** For `openforge-local` models, configure `parallel_tool_calls: false` by default, forcing safe, deterministic single-step tool execution.

### Gap 5: Runaway Tool Loops & Malformed Retries

- **Current Behavior:** If a model requests a non-existent tool, `Tool.Error` is returned to the model.
- **Problem:** Weaker local models can get stuck in infinite loops calling the same invalid tool name or malformed arguments.
- **Solution:** Enforce consecutive tool error thresholds and loop detection to break infinite agent loops gracefully with helpful user feedback.

---

## 5. REUSED VS NEW ARCHITECTURAL COMPONENTS

| Component                                       |     Status      | Strategy                                                                      |
| ----------------------------------------------- | :-------------: | ----------------------------------------------------------------------------- |
| **Agent Loop (`SessionRunner`, `SessionStep`)** | **100% REUSED** | Local models run through identical `step.ts` and `llm.ts` pipelines.          |
| **Tool Execution Engine (`Tool.Service`)**      | **100% REUSED** | All tools (`read`, `write`, `edit`, `shell`, etc.) execute via existing code. |
| **Permission System (`Permission.Service`)**    | **100% REUSED** | Identical rulesets, approvals, and defect protections enforced.               |
| **Skills System (`Skill.Service`)**             | **100% REUSED** | Skills load via existing `skill` tool into the model transcript.              |
| **MCP Integration (`Mcp.Service`)**             | **100% REUSED** | MCP servers and tools bridge directly into `Tool.Service`.                    |
| **Model Capability System**                     |  **ENHANCED**   | Stricter gating of tool advertising; parallel tool call control.              |
| **Context Management**                          |  **OPTIMIZED**  | Headroom awareness for local context sizes; automatic compaction.             |
| **Tool Error Recovery**                         |  **ENHANCED**   | Graceful recovery for minor JSON syntax flaws; loop detection.                |

---

## 6. PROPOSED IMPLEMENTATION PHASES (M4 ROADMAP)

### Phase 1: Local Model Tool-Calling Protocol Compatibility

- Verify `llama-server` tool-call streaming through `@opencode/ai/providers/openai-compatible`.
- Confirm argument chunk reconstruction, tool call IDs, and `role: "tool"` continuation.
- Disable `parallel_tool_calls` for local models to ensure single-step determinism.

### Phase 2: Model Capability System & Conditional Tool Gating

- Update `packages/core/src/session/runner/llm.ts` to inspect `model.capabilities.tools`.
- If `capabilities.tools` is false, suppress tool advertising and system prompt tool guidance.
- Distinguish between verified, detected, and unsupported tool-calling capabilities.

### Phase 3: Tool Execution through Existing OpenForge Infrastructure

- Test and verify execution of core tools (`read`, `write`, `edit`, `shell`, `glob`, `grep`) via local model tool requests.
- Confirm full snapshot capture, progress reporting, and output normalization.
- Validate permission enforcement and interactive user approvals.

### Phase 4: Skills and MCP Integration

- Test skill discovery and loading via local model tool calls.
- Verify MCP tool invocation through the local agent loop.
- Confirm context limits don't overflow when multiple MCP tools are attached.

### Phase 5: Context Management & Small Model Safeguards

- Validate context headroom calculation in `model-request.ts`.
- Verify `isContextOverflowFailure` triggers automatic compaction when `llama-server` reports prompt size limits.
- Ensure large tool outputs are safely truncated by `ToolOutput.Service`.

### Phase 6: Error Handling, Recovery & Loop Protection

- Handle model tool hallucinations (non-existent tool names, malformed JSON).
- Prevent infinite retry loops when a model repeatedly emits failing tool calls.
- Support clean cancellation during tool execution and model continuation.

### Phase 7: Real Model Validation

- Run live multi-step agent workflows using `/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf`.
- Verify:
  1. File read tool call -> execution -> continuation.
  2. Multi-step task (e.g. read file -> analyze -> answer).
  3. Permission approval check.
  4. Cancellation during tool run.

---

## 7. FILES EXPECTED TO CHANGE

1. `packages/core/src/session/runner/llm.ts`:
   - Gating `tools` by `loaded.model.capabilities.tools`.
   - Tool loop safety checks.
2. `packages/core/src/session/model-request.ts`:
   - Enforce `parallelToolCalls: false` for local models unless explicitly enabled.
   - Refine output token budgeting for small context windows.
3. `packages/core/src/local-models/registry.ts`:
   - Projection updates for model capabilities and tool calling options.
4. `packages/core/src/tool/runtime.ts`:
   - Lenient JSON repair fallback for malformed local model tool arguments.
5. `packages/core/test/local-models/agent-integration.test.ts`:
   - Comprehensive test suite validating tool calls, multi-step execution, permission checks, and cancellation with local models.

---

## 8. RISKS & MITIGATIONS

| Risk                                  | Impact                                              | Mitigation                                                                                                                                        |
| ------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Small Model Tool Hallucination**    | Model calls fake tools or invalid arguments.        | Catch with `Tool.Error`, provide clear diagnostic feedback, enforce loop termination after 3 consecutive failures.                                |
| **Context Window Exhaustion**         | Tool schemas exceed model context window.           | Omit tools for non-tool models; conservative `outputLimit` headroom; automatic compaction.                                                        |
| **Permission Bypass**                 | Model executes unauthorized tools.                  | Mitigated by architecture: tools execute inside `Tool.Service` where `permission.assert` is mandatory. Local model cannot execute tools directly. |
| **Parallel Tool Failure**             | Model emits conflicting parallel calls.             | Disable `parallel_tool_calls` by default for `openforge-local`.                                                                                   |
| **Process Leaks during Cancellation** | Orphaned `llama-server` or hanging child processes. | Supervised by `LocalInferenceSupervisor` with `AbortController` and process exit hooks.                                                           |

---

## 9. CONCLUSION

This audit confirms that OpenForge's existing agent orchestration architecture is exceptionally well-suited to support local models without creating parallel systems. By addressing tool gating, parallel call suppression, and context budgeting, local models can participate as first-class agents across OpenForge's entire feature set.
