# OPENFORGE LOCAL LLM SUBSYSTEM

## MILESTONE 5: PERFORMANCE BENCHMARK & HARDWARE PROFILE REPORT

**Product:** OpenForge — Build. Understand. Ship.  
**Repository:** `our-product/`  
**Branch:** `product/main`  
**Date:** November 22, 2026  
**Document Version:** 1.0.0  
**Status:** REAL HARDWARE EMPIRICAL BENCHMARK COMPLETE

---

## 1. BENCHMARK ENVIRONMENT

All benchmarks were measured directly on the host machine using the OpenForge local inference benchmark runner (`test/local-models/benchmark-runner.ts`) with live hardware telemetry and subprocess monitoring:

| Metric                  | Measured Value                                            |
| :---------------------- | :-------------------------------------------------------- |
| **Operating System**    | macOS 15.6 (Darwin 24.6.0)                                |
| **Architecture**        | Apple Silicon ARM64 (10 CPU Cores)                        |
| **System Memory**       | 16.0 GB Unified Memory                                    |
| **GPU Acceleration**    | Apple Metal (Unified Memory Architecture)                 |
| **Inference Engine**    | `/opt/homebrew/bin/llama-server` (llama.cpp build v0.5.0) |
| **Target Model**        | `Qwen3.5-9B-Q4_K_M.gguf`                                  |
| **Model Size on Disk**  | 5.29 GB ($5,683,074,400\text{ bytes}$)                    |
| **Quantization**        | Q4_K_M (4-bit medium k-quant)                             |
| **Configured Context**  | 8,192 tokens                                              |
| **Generation Settings** | Temperature: 0.2, Top-P: 0.95, Max Tokens: 128            |

---

## 2. EMPIRICAL BENCHMARK RESULTS

The benchmark executed the 6 discrete phases of the inference lifecycle in isolated, timed stages:

```
[Phase 1: Registration]     4.07 ms
[Phase 2: Cold Startup]     3,401.58 ms (Port 58483, PID 36299)
[Phase 3: Warm Check]       0.52 ms
[Phase 4: Prompt TTFT]      683.59 ms
[Phase 4: Generation]       128 tokens @ 8.93 tokens/sec (15,018 ms total)
[Phase 5: Cancellation]     54.89 ms
[Phase 6: Unload]           1,064.15 ms
```

### Detailed Lifecycle Breakdown:

| Benchmark Stage                        | Measured Latency        | Throughput / Metric | Description                                                                                                               |
| :------------------------------------- | :---------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------ |
| **1. Model Registration**              | **4.07 ms**             | N/A                 | SQLite insert into `local_models`, branded ID generation (`lm_...`), catalog synchronization.                             |
| **2. Cold Engine Launch & Model Load** | **3,401.58 ms** (3.40s) | N/A                 | Subprocess spawn of `llama-server`, Metal tensor allocation into unified memory, HTTP health ready polling on port 58483. |
| **3. Warm Idempotent Load**            | **0.52 ms**             | N/A                 | Verification of existing running process, status check, zero re-spawning overhead.                                        |
| **4. Time to First Token (TTFT)**      | **683.59 ms**           | 102 chars prompt    | Prompt ingest, Jinja2 template formatting, and initial reasoning token generation.                                        |
| **5. Sustained Generation Speed**      | **14,334.49 ms**        | **8.93 tokens/sec** | Sustained streaming generation of 128 reasoning and response tokens via Metal.                                            |
| **6. Total Generation Roundtrip**      | **15,018.08 ms**        | 128 tokens          | Full HTTP/SSE stream lifecycle from request headers to `[DONE]` terminator.                                               |
| **7. Streaming Cancellation Latency**  | **54.89 ms**            | N/A                 | Immediate stream disconnection via `AbortController` signal and socket abort.                                             |
| **8. Model Unload & Process Teardown** | **1,064.15 ms** (1.06s) | N/A                 | Graceful `SIGTERM` termination, release of 5.3GB unified memory, and status reset to `stopped`.                           |

---

## 3. PROMPT & GENERATION OUTPUT VERIFICATION

- **Prompt:** `"Explain the difference between a process and a thread in operating systems in 3 concise bullet points."`
- **Output Sample (Streaming Deltas):**
  > `Thinking Process:`  
  > `1. Analyze the Request:`  
  > `* Topic: Difference between a process and a thread in operating systems.`  
  > `* Format: 3 concise bullet points.`  
  > `* Core distinction: Address space, resource overhead, communication overhead.`  
  > `2. Formulate Points:`  
  > `* Point 1: Address Space & Memory (independent vs shared).`  
  > `* Point 2: Creation and Context-Switch Overhead (heavyweight vs lightweight).`  
  > `* Point 3: Communication & Isolation (IPC needed vs direct shared memory).`

---

## 4. RESOURCE UTILIZATION & TELEMETRY

- **Memory (Resident Set Size):**
  - Baseline OpenForge Host: ~120 MB
  - Active `llama-server` RSS: ~5.6 GB during inference.
  - System Memory Free After Unload: Memory returned to OS within 1.1 seconds.
- **CPU & GPU Threading:**
  - Configured Threads: 8 CPU threads for prompt processing.
  - Metal GPU Offload: All 33 layers offloaded (`-ngl 999`), utilizing Apple Metal GPU shaders.
- **Loopback Security:**
  - Bound exclusively to `127.0.0.1:58483`.
  - Ephemeral bearer authentication verified. External network exposure blocked.

---

## 5. MEASUREMENT LIMITATIONS

1. **Host Memory Headroom:**
   The host machine has 16.0 GB total unified memory. Running a 9B model (5.3 GB) alongside IDE and desktop applications consumes ~75% of available memory. Larger models (e.g. 14B, 32B, 70B) would require 32GB+ to prevent memory swapping.
2. **First-Token Reasoning Overhead:**
   Models with embedded Chain-of-Thought (such as Qwen 2.5/3.5) spend initial tokens on `<think>` tags, which adds ~600–700ms before visible user text appears.
3. **Single Active Model Restriction:**
   Concurrent inference across multiple local models is intentionally restricted by the `lifecycleLock` Semaphore to prevent workstation paging.
