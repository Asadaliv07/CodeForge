# FEAT-DSH-002: OpenForge Programmatic Tool Calling (PTC)
## Implementation Roadmap & Benchmark Specifications

**Feature Identifier:** `FEAT-DSH-002`  
**Date:** 2026-11-24  
**Product:** OpenForge AI Coding Harness  
**Branch:** `product/main`  
**Status:** Implementation Roadmap (Pending Approval)  
**Companion Artifacts:**  
- `FEAT_DSH_002_PTC_DEEPSEEK_ARCHITECTURE_RESEARCH.md`
- `FEAT_DSH_002_PTC_OPENFORGE_GAP_ANALYSIS.md`
- `FEAT_DSH_002_PTC_OPENFORGE_ARCHITECTURE_PROPOSAL.md`

---

## 1. Roadmap Overview & Phased Execution

To ensure rock-solid stability and zero disruption to OpenForge's core coding workflows, the adoption of Programmatic Tool Calling is partitioned into six discrete, verifiable phases.

```mermaid
flowchart LR
    P1[Phase 1: Sub-Dispatch & Events] --> P2[Phase 2: Tool Exposure & Security]
    P2 --> P3[Phase 3: TS SDK & Prompting]
    P3 --> P4[Phase 4: Runtime & Curation]
    P4 --> P5[Phase 5: Lifecycle & Budgeting]
    P5 --> P6[Phase 6: Benchmarks & Acceptance]
```

---

## 2. Detailed Phase Breakdown

### Phase 1: Sub-Dispatch Pipeline & Event Schema
- **Objective:** Establish the low-level infrastructure to route programmatic function calls to OpenForge tools while logging durable audit events.
- **Tasks:**
  1. Define `SessionEvent.Tool.PtcDispatch` in `packages/core/src/session/session-event.ts`:
     - Payload: `sessionID`, `executionID`, `turnID`, `stepID`, `parentToolCallID`, `subCallID`, `toolName`, `args`, `durationMs`, `status`, `error`.
  2. Implement `PtcSubdispatchService` in `packages/core/src/intelligence/ptc/ptc-subdispatch.ts`.
  3. Wire event publishing through `SessionBus`.
  4. Ensure sub-dispatch execution passes through `Permission.assert` without modification.
- **Verification Gate:** Unit tests in `packages/core/test/intelligence/ptc-subdispatch.test.ts` verifying event firing, subCallID generation, and permission denial trapping.

### Phase 2: Core Tool Safe Exposure & Permission Gateway
- **Objective:** Unlock core coding tools (`read`, `write`, `edit`, `patch`, `shell`, `glob`, `grep`, `webfetch`, `websearch`, `todo`) for programmatic invocation while establishing immutable security boundaries.
- **Tasks:**
  1. Audit all 11 core tool definitions in `packages/core/src/tool/`.
  2. Transition `options: { codemode: false }` to `options: { codemode: true }` for vetted tools.
  3. Create explicit input sanitization and monotonic permission guards for batch executions.
  4. Implement rate limits and concurrency locks for write/edit operations invoked inside loops.
- **Verification Gate:** Integration tests verifying that a script calling `tools.edit` or `tools.shell` triggers the exact same permission gates as direct model function calls.

### Phase 3: TypeScript SDK Generation & Prompt Projection
- **Objective:** Generate real-time ambient TypeScript declarations (`declare const tools: { ... }`) and project them into the model's context.
- **Tasks:**
  1. Implement `generatePtcTypeDefinitions()` in `packages/core/src/intelligence/ptc/ptc-types-generator.ts`.
  2. Convert JSON Schema parameters into accurate TypeScript interfaces (handling optional fields, unions, and nested objects).
  3. Expose the `inspect(...values: any[]): void` ambient declaration.
  4. Integrate declaration injection into system prompts via `session/lifecycle/waterfall-pipeline.ts` under the `step:model` hook.
- **Verification Gate:** Golden schema tests comparing tool definitions to generated `.d.ts` strings, ensuring 100% syntactically valid TypeScript.

### Phase 4: PTC Runtime Refinement & Result Curation
- **Objective:** Refine the `@opencode/codemode` VM execution loop to support async tool resolution, execution timeouts, instruction budgeting, and result curation.
- **Tasks:**
  1. Extend the bytecode VM runtime in `packages/core/src/codemode/` to support async/await host bindings cleanly.
  2. Implement `ptc-curation.ts` to capture and format `inspect()` outputs.
  3. Implement hard execution timeouts (default: 30,000 ms) and maximum bytecode instruction limits to prevent infinite loops (`while(true) {}`).
  4. Format script exceptions, syntax errors, and runtime stack traces into clean model-readable error responses.
- **Verification Gate:** VM isolation tests testing infinite loops, async promise rejections, memory spikes, and `inspect()` aggregation.

### Phase 5: Turn/Step Lifecycle & Context Budget Integration
- **Objective:** Integrate PTC execution seamlessly with `FEAT-DSH-003` (Turn/Step lifecycle) and `FEAT-DSH-001` (Deterministic Result Pruner).
- **Tasks:**
  1. Connect `run_code` execution to the primary `ExecutionStep` in `session/runner/step.ts`.
  2. Validate curated PTC tool output against `ContextBudgetManager`.
  3. If output exceeds safe token thresholds, pipe the curated output directly through `ToolResultPruner`.
  4. Implement dual-mode model capability fallback: if a model fails script compilation twice, degrade gracefully to standard individual tool definitions for the turn.
- **Verification Gate:** End-to-end lifecycle tests verifying that a PTC step conforms strictly to session turn boundaries, budget checks, and result compaction.

### Phase 6: Test Suite, Benchmarks & Acceptance
- **Objective:** Conduct end-to-end verification, performance benchmarks, and regression tests across both local and cloud model providers.
- **Tasks:**
  1. Run complete OpenForge test suite (ensuring 0 regressions across all 59 existing session tests).
  2. Benchmark token consumption and turn count across standard coding tasks (e.g. multi-file search and replace, codebase auditing).
  3. Verify clean monorepo typecheck (`bun run check`).
  4. Publish final acceptance report.

---

## 3. Measurable Performance Benchmarks

To justify the architectural enhancement, the PTC implementation will be evaluated against the following quantitative target benchmarks:

| Benchmark Metric | Baseline (Standard Tool Calling) | PTC Target (Hybrid Engine) | Expected Improvement |
| :--- | :--- | :--- | :--- |
| **Turns for 10-File Audit** | 10–12 Turns | **1 Turn** | **90% reduction** in LLM round-trips |
| **Token Usage (Multi-File Refactor)** | ~45,000 tokens | **~8,500 tokens** | **~81% token reduction** |
| **Latency on Local Model (Qwen 2.5 32B)** | ~180 seconds | **~25 seconds** | **7.2x speedup** |
| **Memory Overhead per Execution** | N/A | **< 15 MB** (Bytecode VM) | Near-zero footprint |
| **Audit Completeness** | 100% logged | **100% logged** | Full sub-dispatch audit trail |

---

## 4. MVP Definition vs Full Feature

### Minimum Viable Product (MVP) — Milestone 1
- Exposure of read-only coding tools (`read`, `glob`, `grep`, `todo`) via `@opencode/codemode`.
- Basic `SessionEvent.Tool.PtcDispatch` event emission for auditability.
- Static ambient TypeScript declarations for exposed read-only tools.
- `inspect()` result curation with a hard 30s timeout.
- Unit test suite verifying security and execution safety.

### Full Feature — Milestone 2
- Full exposure of mutating tools (`edit`, `write`, `patch`, `shell`) with interactive user permission gates.
- Dynamic TypeScript SDK codegen reflecting active plugins and MCP servers.
- Full integration with `ContextBudgetManager` and `FEAT-DSH-001 Pruner`.
- Dual-mode automatic fallback for models lacking strong code-generation capabilities.
- Live session UI progress visualization for sub-dispatched tool calls.

---

## 5. Risk Assessment & Mitigation Matrix

| Risk | Likelihood | Impact | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Infinite Loops in Generated Code** | Medium | High | Bytecode VM instruction counter + hard wall-clock timeout (30s). The VM automatically aborts when the instruction budget is exhausted. |
| **Privilege Escalation via Scripting** | Low | Critical | All sub-dispatches route through `Permission.assert`. The script has zero native OS or Node API access; it can only invoke registered OpenForge tools. |
| **Context Window Overflow from Script Output** | Medium | High | Integrated with `FEAT-DSH-001 Tool Result Pruner` and `ContextBudgetManager`. Curated output is truncated/pruned before LLM submission. |
| **Model Incompatibility (Syntax Errors)** | Medium | Low | Dual-mode fallback automatically reverts to standard discrete function calling if the model fails script compilation twice. |
| **Monorepo Regressions** | Low | High | Strict pre-commit testing across all existing `session-lifecycle` and `local-model` test suites. Zero changes to read-only reference repositories. |

---

## 6. Recommendation

Proceed with **Phase 1 Implementation** upon explicit user authorization. The Hybrid Effect-Native architecture provides the highest possible security (via OpenForge's custom unescapable VM) while delivering the proven efficiency and token-saving benefits of DeepSeek Harness's Programmatic Tool Calling.

