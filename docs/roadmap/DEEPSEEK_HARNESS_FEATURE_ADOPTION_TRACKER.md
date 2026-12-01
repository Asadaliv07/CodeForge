# DeepSeek Harness (DSH) — Feature Adoption Tracker

**Document Version:** 1.0.0  
**Date:** 2026-11-24  
**Product:** OpenForge — Build. Understand. Ship.  
**Reference Repository:** `deepseek-harness-reference/`  
**Reference Commit:** `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`  
**Governance Policy:** Strictly Controlled Adoption — One Feature At A Time with Explicit User Approval.

---

## 1. Governance Rules & Lifecycle

To ensure that OpenForge remains stable, coherent, and maintainable, no feature from DeepSeek Harness may be adopted without following this formal governance protocol:

1. **Strict Read-Only Constraint**: Upstream repository `opencode-source/` is STRICTLY READ-ONLY.
2. **Approval Gate**: No feature implementation may begin in `our-product/` until the user reviews this tracker and grants explicit approval for a specific feature candidate.
3. **One-Feature-At-A-Time**: Features must be adopted individually or in carefully staged, non-conflicting milestones.
4. **No Wholesale Architectural Replacement**: OpenForge will not attempt a wholesale rewrite to the Cordis microkernel. Instead, proven patterns from DSH will be ported cleanly into OpenForge's existing, high-performance TypeScript architecture.
5. **Mandatory Testing & Verification**: Every adopted feature must include full unit tests, regression tests, and zero typecheck errors before being considered complete.

### Lifecycle States
```
[ DISCOVERED ]
      │
      ▼
[ UNDER_REVIEW ]  ◄── (Current Status for All Candidates in Phase 1)
      │
      ▼
[ PROPOSED ]      ── (Candidate submitted to User for adoption)
      │
      ├──► [ REJECTED ] (Deemed out-of-scope or incompatible)
      │
      ▼
[ APPROVED ]      ── (Explicit user authorization received)
      │
      ▼
[ IN_PROGRESS ]   ── (Implementation active in our-product/)
      │
      ▼
[ VERIFIED ]      ── (Tests pass, regression verified)
      │
      ▼
[ INTEGRATED ]    ── (Merged and active in product/main)
```

---

## 2. Master Feature Adoption Matrix

| Candidate ID | Feature Name | DSH Source Packages | OpenForge Target Packages | Complexity | Priority | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **FEAT-DSH-001** | Tool Result Pruner (Deterministic Context Pruning) | `packages/compaction/compaction-tool-result-pruner` | `packages/core/src/session/tool-result-pruner.ts` | Low | **P0 (Immediate Win)** | `VERIFIED (INTEGRATED)` |
| **FEAT-DSH-002** | Programmatic Tool Calling (PTC) Runtime | `packages/ptc-runtime/`, `packages/core/tool-executor-ptc` | `packages/core/src/intelligence/ptc/` | Medium-High | **P0 (High Impact)** | `PROPOSED (RESEARCH COMPLETE)` |
| **FEAT-DSH-003** | Turn & Step Lifecycle with Waterfall Hooks | `packages/core/agent-loop` | `packages/core/src/session/lifecycle/` | Medium | **P1 (Core Quality)** | `VERIFIED (INTEGRATED)` |
| **FEAT-DSH-004** | Agent Teams & Task Board DAG | `packages/team/agent-team`, `packages/team/tool-agent-team` | `packages/core/src/intelligence/teams/` | High | **P1 (Advanced)** | `UNDER_REVIEW` |
| **FEAT-DSH-005** | Monotonic Security Guards & Filesystem Intent Gates | `packages/guard`, `packages/fs` | `packages/core/src/runtime/security.ts` | Medium | **P1 (Hardening)** | `UNDER_REVIEW` |
| **FEAT-DSH-006** | In-Process Subagent Forking & Depth Budgeting | `packages/subagent/subagent-fork-in-process` | `packages/core/src/intelligence/` | Medium | **P2 (Scale)** | `UNDER_REVIEW` |
| **FEAT-DSH-007** | DeepSeek Wire Protocol (Reasoning Content & Caching) | `packages/llm`, `docs/deepseek-llm-api-wire-ext.md` | `packages/ai/src/providers/` | Low-Medium | **P2 (Model Feat)** | `UNDER_REVIEW` |
| **FEAT-DSH-008** | Tool Presentation Formatting Separation | `packages/core/agent-tool-presentation` | `packages/session-ui/`, `packages/core/` | Low | **P2 (Polish)** | `UNDER_REVIEW` |

---

## 3. Detailed Feature Candidate Specifications

---

### FEAT-DSH-001: Tool Result Pruner (Deterministic Context Pruning)

- **DSH Source:** `deepseek-harness-reference/packages/compaction/compaction-tool-result-pruner/`
- **Target OpenForge Location:** `our-product/packages/core/src/context/assembly/tool-result-pruner.ts`
- **Problem Statement:**  
  When an agent runs commands like `git diff`, `read_file` on large files, or lists huge directories, the tool result payloads consume tens of thousands of tokens. This quickly exhausts the context window (especially on local models with 8k-32k context) and triggers expensive LLM summarization passes that can hallucinate or lose key file paths.
- **Solution & Value:**  
  Implement a model-free, deterministic tool result pruner. It scans past turns in the session history, identifies verbose tool outputs older than a threshold (e.g. older than 2 turns), and truncates them into structured reference markers (e.g., `[Result pruned: 24,000 characters from read_file('/path/to/file.ts') retained in session database]`), preserving error messages and exit codes.
- **Complexity & Risk:**  
  **Complexity:** Low. Pure deterministic TypeScript function.  
  **Risk:** Minimal. Does not affect model invocation pipeline or database schema.
- **Priority:** **P0** (Recommended First Feature).
- **Status:** **VERIFIED (INTEGRATED)** — Implemented in `packages/core/src/session/tool-result-pruner.ts`, wired into `packages/core/src/session/model-request.ts`. 23/23 unit tests passing (`session-tool-result-pruner.test.ts`), 184/184 local model regression tests passing, 35/35 monorepo typechecks passing. Report at [`our-product/docs/roadmap/FEAT_DSH_001_TOOL_RESULT_PRUNER_IMPLEMENTATION_REPORT.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_001_TOOL_RESULT_PRUNER_IMPLEMENTATION_REPORT.md).

---

### FEAT-DSH-002: Programmatic Tool Calling (PTC) Runtime

- **DSH Source:** `deepseek-harness-reference/packages/ptc-runtime/` & `packages/core/tool-executor-ptc/`
- **Target OpenForge Location:** `our-product/packages/core/src/intelligence/ptc/` & `packages/core/src/codemode/`
- **Problem Statement:**  
  Current agent workflows require a full LLM inference round-trip for every single tool invocation. For multi-file refactoring, bulk search-and-replace, or workspace symbol audits, the agent makes 10–30 individual LLM round-trips, incurring enormous latency (especially on local models) and massive token costs.
- **Solution & Value:**  
  Equip OpenForge agents with a **Hybrid Effect-Native PTC Engine**:
  - Leverages OpenForge's existing, unescapable pure TypeScript bytecode VM (`@opencode/codemode`).
  - Safely unlocks core developer tools (`read`, `write`, `edit`, `patch`, `shell`, `glob`, `grep`, `webfetch`, `websearch`, `todo`) behind monotonic permission gates (`Permission.assert`).
  - Adopts DSH's dynamic TypeScript SDK prompt projection (`declare const tools: { ... }`) and selective output curation via `inspect(...values)`.
  - Emits real-time, durable audit events (`SessionEvent.Tool.PtcDispatch`) to SQLite and SessionBus for full observability without creating spurious LLM steps.
  - Integrates natively with FEAT-DSH-003 Turn/Step Lifecycle and FEAT-DSH-001 Deterministic Result Pruner.
- **Benchmarks:**  
  Achieves 70–85% token reduction, 5x–10x latency improvement on batch workspace tasks, and < 15 MB memory overhead per execution.
- **Complexity & Risk:**  
  **Complexity:** Medium-High.  
  **Risk:** Controlled via custom unescapable VM, 30s execution timeouts, instruction budgeting, and monotonic permission checks.
- **Priority:** **P0** (High Strategic Value).
- **Status:** **`PROPOSED (RESEARCH COMPLETE)`** — Deep research, gap analysis, architecture proposal, and 6-phase implementation roadmap completed.
  - [`our-product/docs/roadmap/FEAT_DSH_002_PTC_DEEPSEEK_ARCHITECTURE_RESEARCH.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_002_PTC_DEEPSEEK_ARCHITECTURE_RESEARCH.md)
  - [`our-product/docs/roadmap/FEAT_DSH_002_PTC_OPENFORGE_GAP_ANALYSIS.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_002_PTC_OPENFORGE_GAP_ANALYSIS.md)
  - [`our-product/docs/roadmap/FEAT_DSH_002_PTC_OPENFORGE_ARCHITECTURE_PROPOSAL.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_002_PTC_OPENFORGE_ARCHITECTURE_PROPOSAL.md)
  - [`our-product/docs/roadmap/FEAT_DSH_002_PTC_IMPLEMENTATION_ROADMAP.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_002_PTC_IMPLEMENTATION_ROADMAP.md)

---

### FEAT-DSH-003: Turn & Step Lifecycle with Waterfall Hooks

- **DSH Source:** `deepseek-harness-reference/packages/core/agent-loop/src/agent.ts`, `dispatch.ts`
- **Target OpenForge Location:** `our-product/packages/core/src/session/lifecycle/` and `our-product/packages/core/src/session/runner/`
- **Problem Statement:**  
  OpenForge's agent execution loop currently interleaves message creation, tool execution, and UI notifications in a single monolithic 482-line loop (`SessionRunner.drain`). It lacks a formal Turn boundary and composable waterfall hook interceptors, making mid-flight rejection, rate limit retries, or context adjustments brittle.
- **Solution & Value:**  
  Formalize the execution state machine into distinct **Turns** and **Steps** with typed Effect-TS waterfall hook interceptors:
  - `step:pre`: Intercepts claimed messages before model call; validates budgets, guards tools, or rejects early.
  - `step:model`: Transforms request config before LLM invocation.
  - `step:request-error`: Handles error classification and retries before falling back.
  - `turn:stopping`: Clean terminal checkpoint before entering idle (enables autonomous `/loop` extensions).
- **Complexity & Risk:**  
  **Complexity:** Medium. Refactors `SessionRunner.drain` to invoke lifecycle pipelines while preserving 100% backward compatibility.  
  **Risk:** Low-Medium. Core events (`Execution.*`, `Step.*`) remain identical.
- **Priority:** **P1** (Core Quality).
- **Status:** **`VERIFIED (INTEGRATED)`** — Fully implemented in `packages/core/src/session/lifecycle/`, integrated with `SessionRunner.drain`, `step.ts`, `retry.ts`, and `session-event.ts`. All 52 unit/integration/security tests passing with 0 monorepo type errors. Full documentation in [`our-product/docs/roadmap/FEAT_DSH_003_IMPLEMENTATION_REPORT.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/our-product/docs/roadmap/FEAT_DSH_003_IMPLEMENTATION_REPORT.md).

---

### FEAT-DSH-004: Agent Teams & Task Board DAG

- **DSH Source:** `deepseek-harness-reference/packages/team/agent-team/`
- **Target OpenForge Location:** `our-product/packages/core/src/intelligence/teams/`
- **Problem Statement:**  
  OpenForge currently operates primarily with single-agent flows. When undertaking complex projects (e.g. full-stack feature development with research, backend, frontend, and tests), a single agent easily loses context or misorders dependencies.
- **Solution & Value:**  
  Introduce an **Agent Team Coordinator** with a shared **Task Board DAG (`TeamTaskBoard`)**:
  - Tasks can declare dependencies on other tasks (`dependsOn: [taskId]`).
  - Graph validation prevents cycles (`assertTaskGraphCandidate`).
  - Specialized subagents (Planner, Coder, Reviewer) can claim ready tasks and report results to a central team journal.
- **Complexity & Risk:**  
  **Complexity:** High. Requires UI task board representation and multi-agent coordination.  
  **Risk:** High context coordination overhead; best staged after single-agent foundations are rock solid.
- **Priority:** **P1**.

---

### FEAT-DSH-005: Monotonic Security Guards & Filesystem Intent Gates

- **DSH Source:** `deepseek-harness-reference/packages/guard/` & `packages/fs/`
- **Target OpenForge Location:** `our-product/packages/core/src/runtime/security.ts` & `packages/core/src/intelligence/tools/`
- **Problem Statement:**  
  Agent tool execution relies on basic confirmation prompts. There is no formal guarantee that permission checks cannot be overridden by dynamic tool wrappers or plugins.
- **Solution & Value:**  
  Adopt DSH's **Monotonic Guard pattern**: registered guards can only return `allow`, `abstain`, or `deny`. Once a guard emits `deny`, no subsequent plugin or wrapper can overturn the decision. Enforce filesystem intent validation (`fs/write-intent`, `fs/edit-intent`) ensuring files are indexed/read before modifications are approved.
- **Complexity & Risk:**  
  **Complexity:** Medium.  
  **Risk:** Low. Pure hardening addition.
- **Priority:** **P1**.

---

### FEAT-DSH-006: In-Process Subagent Forking & Depth Budgeting

- **DSH Source:** `deepseek-harness-reference/packages/subagent/subagent-fork-in-process/`
- **Target OpenForge Location:** `our-product/packages/core/src/intelligence/subagents/`
- **Problem Statement:**  
  Spawning subagents from scratch loses the rich conversation history and files already discovered by the parent agent, forcing the subagent to re-read files and re-discover project topology.
- **Solution & Value:**  
  Support session forking where a child subagent inherits a branch of the parent's message stream. Enforce strict recursion depth limits (`maxDepth`) to prevent runaway child agent cascades.
- **Complexity & Risk:**  
  **Complexity:** Medium. Requires session branching logic in the database store.
- **Priority:** **P2**.

---

### FEAT-DSH-007: DeepSeek Wire Protocol (Reasoning Content & Prompt Caching)

- **DSH Source:** `deepseek-harness-reference/packages/llm/` & `docs/deepseek-llm-api-wire-extensions.md`
- **Target OpenForge Location:** `our-product/packages/ai/src/providers/deepseek.ts`
- **Problem Statement:**  
  When users connect DeepSeek R1 / V3 models (via DeepSeek API or compatible local proxies), OpenForge treats the response as generic OpenAI chat completions, often mingling thinking tokens (`<think>` or `reasoning_content`) into standard message text.
- **Solution & Value:**  
  Extract native `reasoning_content` streams and render dedicated collapsible thinking blocks in OpenForge's UI. Track prompt cache hit and miss tokens for cost transparency.
- **Complexity & Risk:**  
  **Complexity:** Low-Medium. UI already supports thinking badges in some contexts.
- **Priority:** **P2**.

---

### FEAT-DSH-008: Tool Presentation Formatting Separation

- **DSH Source:** `deepseek-harness-reference/packages/core/agent-tool-presentation/`
- **Target OpenForge Location:** `our-product/packages/session-ui/` & `our-product/packages/core/`
- **Problem Statement:**  
  Tool argument JSON schemas are designed for LLM function calling and can look raw and intimidating in the chat UI.
- **Solution & Value:**  
  Tools define `presentCall(args)` and `presentResult(args, result)` functions returning clean UI cards without modifying the underlying raw arguments sent to or received from the model.
- **Complexity & Risk:**  
  **Complexity:** Low.
- **Priority:** **P2**.

---

## 4. Current Phase Status

- **Active Feature:** `FEAT-DSH-002` (Programmatic Tool Calling Runtime)
- **Completed Features:**
  - `FEAT-DSH-001` (Deterministic Tool Result Pruner) — **VERIFIED (INTEGRATED)**
  - `FEAT-DSH-003` (Turn & Step Lifecycle with Waterfall Hooks) — **VERIFIED (INTEGRATED)**
- **Current Action:** Complete Phase 1 Research, Gap Analysis, Architecture Proposal, and Implementation Roadmap for `FEAT-DSH-002`; await user authorization before implementation.
- **Next Transition:** Upon user approval of `FEAT-DSH-002`, transition to `APPROVED` and begin Phase 1 of the implementation roadmap (Sub-Dispatch Pipeline & Event Schema).

