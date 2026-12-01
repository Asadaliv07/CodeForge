# Architecture Analysis: Hardware Detection & `systeminformation`

**Repository:** `https://github.com/sebhildebrandt/systeminformation`  
**Commit:** `8bc4b76747` (Branch: `master`)  
**License:** MIT  
**Category:** Hardware & Platform Telemetry  
**Analyzed Source Directory:** `our-product/research/local-llm-references/hardware-detection/systeminformation`  

---

## 1. Actual Architecture
`systeminformation` is a lightweight, zero-native-compilation Node.js library for querying system hardware, CPU architectures, memory, and graphics devices across macOS, Windows, Linux, and FreeBSD.

It avoids native C++ addons entirely by executing low-overhead OS-native utilities and querying system APIs (`system_profiler` / `sysctl` on macOS, `WMI` / `PowerShell` on Windows, and `/proc/meminfo` / `lspci` / `nvidia-smi` on Linux).

---

## 2. Key Modules & Source Files
- **GPU & VRAM Detection:** `lib/graphics.js` (1,318 lines) — Dispatches platform-specific commands to detect display controllers, GPU vendors (Apple, NVIDIA, AMD, Intel), dedicated VRAM, and dynamic VRAM status.
- **CPU Telemetry:** `lib/cpu.js` (2,292 lines) — Inspects CPU architecture (`arm64`, `x64`), core count, thread count, and instruction set flags (`avx2`, `avx512`).
- **Memory Telemetry:** `lib/memory.js` (622 lines) — Returns total system RAM, free RAM, available RAM, and swap memory.

---

## 3. Platform Detection Details for Local LLM Offload

### 3.1 macOS (Apple Silicon & Intel)
- In `lib/graphics.js`, runs `system_profiler -xml -detailLevel full SPDisplaysDataType`.
- **Apple Silicon (M1/M2/M3/M4):** Identifies Apple GPU cores and reports unified system memory. Under unified memory architecture (UMA), the GPU shares system RAM directly with the CPU.
- **Sizing Heuristic:** OpenForge can allocate up to **70–75% of total system RAM** to Metal inference buffers without paging.

### 3.2 Windows
- In `lib/graphics.js`, inspects WMI `Win32_VideoController` and searches for `nvidia-smi.exe` in `System32` or default driver paths.
- Accurately reports dedicated video memory (`adapterRAM` in MB).
- **Sizing Heuristic:** Models exceeding reported dedicated VRAM should default to partial CPU offloading (`-ngl <calculated_layers>`).

### 3.3 Linux
- Queries `lspci -vmm`, `lshw`, and executes `nvidia-smi` if available.
- For AMD GPUs, inspects sysfs `/sys/class/drm/card*/device/mem_info_vram_total`.

---

## 4. Assessment for OpenForge Local Model Advisor
`systeminformation` is completely sufficient and battle-tested for OpenForge's Phase 1 hardware advisor:
1. **Zero Native Build Overhead:** Does not require compiling C++ addons in Electron.
2. **Accurate Memory Reporting:** Provides exact total and available RAM in megabytes.
3. **Non-Blocking API:** All queries return standard JavaScript Promises.
4. **Already Integrated:** OpenForge's desktop diagnostics already utilize `systeminformation`.

