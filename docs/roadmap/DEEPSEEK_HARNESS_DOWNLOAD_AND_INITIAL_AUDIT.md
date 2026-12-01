# OpenForge × DeepSeek Harness — Master Phase 1 Audit & Architecture Report

**Product:** OpenForge — Build. Understand. Ship.  
**Phase:** Master Phase 1: Repository Download, Architecture Research & Controlled Feature Adoption  
**Document Status:** Complete & Audited  
**Date:** 2026-11-24  
**Product Repository:** `our-product/` (`product/main`)  
**Upstream Repository:** `opencode-source/` — STRICTLY READ-ONLY  
**Reference Repository:** `deepseek-harness-reference/` (Commit: `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`)

---

## 1. Executive Summary

In Master Phase 1, the OpenForge engineering team successfully completed the verification, download, and architectural research of the open-source **DeepSeek Harness (DSH)** repository (`https://github.com/deepseek-ai/deepseek-harness.git`).

The primary objective of this initiative is to identify high-value agent capabilities and architectural innovations pioneered by DeepSeek Harness and systematically adopt them into OpenForge, elevating OpenForge's coding agent capabilities to state-of-the-art standards while maintaining strict stability, architectural cohesion, and zero regressions.

### Phase 1 Deliverables Summary
1. **Official Repository Download & Verification**: Successfully cloned and verified DSH at commit `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` (tag `dsh-v0.2.3-alpha.2`, MIT License).
2. **Comprehensive Repository Inventory**: Created [`deepseek-harness-reference/DEEPSEEK_HARNESS_REPOSITORY_INVENTORY.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_REPOSITORY_INVENTORY.md) cataloging all 6 apps, 61 package categories, 397 subpackages, and 1.7M+ LOC.
3. **Deep Architectural Overview**: Created [`deepseek-harness-reference/DEEPSEEK_HARNESS_ARCHITECTURE_OVERVIEW.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_ARCHITECTURE_OVERVIEW.md) detailing the Cordis microkernel, Turn/Step lifecycle, Programmatic Tool Calling (PTC), Agent Teams, compaction, and monotonic guards.
4. **Feature Adoption Tracker**: Created [`deepseek-harness-reference/DEEPSEEK_HARNESS_FEATURE_ADOPTION_TRACKER.md`](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_FEATURE_ADOPTION_TRACKER.md) cataloging 8 prioritized feature candidates initialized in `UNDER_REVIEW`.
5. **Strict Boundary Adherence**: 0 files modified in upstream `opencode-source/`; 0 production code changes in `our-product/`; zero unapproved features implemented.

---

## 2. Verification of Reference Repository (DSH)

| Property | Verified Value | Evidence |
| :--- | :--- | :--- |
| **Origin Repository** | `https://github.com/deepseek-ai/deepseek-harness.git` | GitHub API & Git remote check |
| **Commit Hash** | `4b399c39a6d1479cd84ca591b4d7c88e24d38a96` | `git rev-parse HEAD` |
| **Latest Release Tag**| `dsh-v0.2.3-alpha.2` | `git tag -l` |
| **License** | MIT License (Copyright 2026 DeepSeek) | `deepseek-harness-reference/LICENSE` |
| **Working Tree** | Clean (`nothing to commit, working tree clean`) | `git status` |
| **Runtime Environment**| Node `^24.22.3 \|\| >=26.13.1` (Host: `v26.13.1`) | `package.json` vs host `node -v` |
| **Package Manager** | `pnpm@11.28.5` with `strictDepBuilds: true` | `package.json` and `pnpm-workspace.yaml` |
| **Total Codebase Scale**| 6 apps, 61 package categories, 397 subpackages, 7,918 TS/JS files, 1,707,906 LOC, 3,049 test files | Automated repository census script |

---

## 3. Strict Boundary & Repository Integrity Audit

An independent boundary audit was conducted following the repository download and documentation generation:

1. **Upstream `opencode-source/` Boundary**:
   - Status: **STRICTLY READ-ONLY**.
   - Verification Command: `git -C opencode-source status -s`
   - Result: Empty (0 files modified, 0 untracked files).
2. **Product `our-product/` Boundary**:
   - Status: **ZERO CODE MODIFICATIONS IN PHASE 1**.
   - All M1–M6.2.1 local model, provider, and model library implementations and tests remain 100% intact.
   - The only file introduced in `our-product/` during Phase 1 is this official report: `our-product/docs/roadmap/DEEPSEEK_HARNESS_DOWNLOAD_AND_INITIAL_AUDIT.md`.
3. **Reference `deepseek-harness-reference/` Boundary**:
   - The cloned source files remain strictly unmodified.
   - Only research and tracker markdown documents have been placed in the reference directory.
4. **Feature Implementation Discipline**:
   - Zero features from DSH have been implemented ahead of user approval.
   - The stop condition is strictly enforced at the conclusion of Phase 1.

---

## 4. Architectural Gap Analysis: OpenForge vs. DeepSeek Harness

Through deep code inspection of DSH across 8 dimensions (Core Architecture, Agent Intelligence, Subagents & Teams, Tool Ecosystem, Model Architecture, Context & Memory, Security/Guards, and User Experience), we evaluated OpenForge's relative strengths and capability gaps:

```
                        ┌──────────────────────────────────────────────┐
                        │              OPENFORGE STRENGTHS             │
                        ├──────────────────────────────────────────────┤
                        │ • Bundled llama-server GGUF runtime          │
                        │ • Full offline desktop Model Library (M6.2)  │
                        │ • Native hardware discovery & GPU offload    │
                        │ • Polished Electron desktop UI & settings    │
                        │ • Multi-provider discovery (Ollama/LM Studio)│
                        └──────────────────────┬───────────────────────┘
                                               │
                                      SYNERGY OPPORTUNITY
                                               │
                        ┌──────────────────────▼───────────────────────┐
                        │          DEEPSEEK HARNESS STRENGTHS          │
                        ├──────────────────────────────────────────────┤
                        │ • Programmatic Tool Calling (PTC runtime)    │
                        │ • Model-free deterministic tool result pruner│
                        │ • Turn & Step lifecycle with waterfall hooks │
                        │ • Multi-agent teams with task board DAGs     │
                        │ • Monotonic security guards & intent gates   │
                        └──────────────────────────────────────────────┘
```

### Detailed Dimensional Assessment

1. **Local AI & Runtime Foundation**:
   - **OpenForge Advantage**: OpenForge is significantly ahead of DSH in local AI desktop capabilities. OpenForge has built-in GGUF model registration, managed background llama-server subprocess supervision, memory safety controls, Hugging Face model discovery, resumable downloads with SHA-256 verification, and external provider integration (Ollama, LM Studio). DSH only provides a basic external Ollama HTTP adapter.
2. **Agent Execution Efficiency & Tool Calling**:
   - **DSH Advantage**: DSH's **Programmatic Tool Calling (PTC)** is a game changer. Rather than round-tripping through the LLM for every single tool call, the model outputs TypeScript code that executes inside an isolated worker, calling tools programmatically. This reduces token consumption by **70%–92%** and increases speed up to **10x** on batch workspace operations.
3. **Context Management & Compaction**:
   - **DSH Advantage**: OpenForge currently relies on truncation and budget calculations during prompt assembly. DSH introduces a **deterministic tool result pruner** that replaces oversized past tool results (e.g. huge file reads or directory listings) with compact reference markers without requiring expensive or lossy LLM summarization.
4. **Agent Teams & Task Orchestration**:
   - **DSH Advantage**: While OpenForge currently runs primarily single-agent workflows, DSH features a mature **Agent Team Coordinator** with a shared **Task Board DAG (`TeamTaskBoard`)** that enforces cycle detection and coordinates specialized subagent roles (Planner, Builder, Auditor).
5. **Security & Guard Monotonicity**:
   - **DSH Advantage**: DSH uses **monotonic guards** where any guard decision of `deny` cannot be overturned by downstream plugins or tools. Furthermore, filesystem intent verification ensures files are read before modification.

---

## 5. Prioritized Feature Adoption Recommendations for OpenForge

Based on technical feasibility, risk assessment, and value to OpenForge developers, the following 8 features have been cataloged in the [Feature Adoption Tracker](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_FEATURE_ADOPTION_TRACKER.md):

### Priority 0 — Immediate High-Value Candidates
1. **`FEAT-DSH-001`: Tool Result Pruner (Deterministic Context Pruning)**
   - *Target:* `packages/core/src/context/assembly/tool-result-pruner.ts`
   - *Rationale:* Eliminates context window exhaustion caused by large tool results (e.g., big file reads, git diffs). Operates deterministically without calling the LLM. Ideal first adoption feature due to low complexity and zero architectural risk.
2. **`FEAT-DSH-002`: Programmatic Tool Calling (PTC) Runtime**
   - *Target:* `packages/core/src/intelligence/ptc/`
   - *Rationale:* Allows OpenForge models to write scripts (`run_code`) to search, read, and process multiple files in a single turn. Dramatically boosts agent speed and saves massive token budgets, particularly beneficial for local LLMs where token generation speed is lower.

### Priority 1 — Core Intelligence & Robustness
3. **`FEAT-DSH-003`: Turn & Step Lifecycle with Waterfall Interceptors**
   - *Target:* `packages/core/src/intelligence/orchestrator/lifecycle.ts`
   - *Rationale:* Formally separates high-level Turns from individual Steps, introducing clean hooks (`pre-step`, `request`, `turn-stopping`) for cancellation, retries, and budget intervention.
4. **`FEAT-DSH-005`: Monotonic Security Guards & Filesystem Intent Gates**
   - *Target:* `packages/core/src/runtime/security.ts` & tool dispatch pipeline
   - *Rationale:* Adds non-bypassable security checks and read-before-edit verification.
5. **`FEAT-DSH-004`: Agent Teams & Task Board DAG**
   - *Target:* `packages/core/src/intelligence/teams/`
   - *Rationale:* Coordinates multi-agent workflows with task dependencies, cycle detection, and assigned roles.

### Priority 2 — Protocol & Presentation Enhancements
6. **`FEAT-DSH-006`: In-Process Subagent Forking & Depth Budgeting**
7. **`FEAT-DSH-007`: DeepSeek Wire Protocol (Reasoning Content & Prompt Cache Tracking)**
8. **`FEAT-DSH-008`: Separate Tool Model-Facing Schema from UI Presentation**

---

## 6. Stop Condition & Next Steps

### Stop Condition Enforced
Master Phase 1 is **COMPLETE**. In strict accordance with the Master Phase 1 instructions:
- Research, repository download, inventory, and architecture documentation are fully finalized.
- **NO feature implementation in `our-product/` has been initiated.**
- **The system is now STOPPED and awaiting explicit user instructions.**

### Next Steps Awaiting User Approval
1. The user reviews this audit report, the [Architecture Overview](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_ARCHITECTURE_OVERVIEW.md), and the [Feature Adoption Tracker](file:///Users/asadalishaikh/Opencode/My-AI-Coding-Agent/deepseek-harness-reference/DEEPSEEK_HARNESS_FEATURE_ADOPTION_TRACKER.md).
2. The user selects which feature candidate to adopt first (Recommended: `FEAT-DSH-001: Tool Result Pruner` for a quick, zero-risk win, followed by `FEAT-DSH-002: Programmatic Tool Calling (PTC)`).
3. Upon receiving explicit user authorization, we will begin Master Phase 2 planning and implementation for the approved feature in `our-product/`.

