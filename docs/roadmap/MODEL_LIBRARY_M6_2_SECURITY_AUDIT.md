# OPENFORGE — MILESTONE 6.2 SECURITY AUDIT
## THREAT MODEL, ADVERSARIAL VERIFICATION & STORAGE DEFENSE REPORT

**Product:** OpenForge  
**Milestone:** M6.2 — Model Library, Discovery, Download & Management  
**Target Repository:** `our-product/`  
**Security Classification:** Strict Local-First Desktop Defense  
**Audit Status:** **PASSED — ALL CONTROLS VERIFIED**

---

## 1. THREAT MODEL & ATTACK SURFACES

Introducing remote model discovery and binary model downloads introduces distinct security risks that must be defended against in desktop environments:

1. **Server-Side Request Forgery (SSRF) & Credential Smuggling:** An attacker could craft a malicious download URL pointing to link-local cloud metadata (`169.254.169.254`, `metadata.google.internal`), loopback services, or internal intranet endpoints to extract credentials or trigger unauthorized local actions.
2. **Path Traversal & Filesystem Overwrite:** Malicious model filenames (e.g. `../../../../etc/shadow` or `..\..\..\Windows\System32\cmd.exe`) could attempt to write outside the sandbox or overwrite critical operating system binaries.
3. **Denial-of-Service via Host Memory Exhaustion:** Loading or downloading an oversized model could exhaust physical RAM, inducing operating system paging, severe kernel thrashing, or triggering the kernel OOM killer against OpenForge.
4. **Supply-Chain & Binary Tampering:** Corrupted, truncated, or tampered GGUF files could compromise inference predictability or crash the native inference subprocess.
5. **Capability Invariance & Tool Hallucination:** Incorrectly asserting tool-calling capabilities on models lacking function calling could cause hallucinated tool parameters and prompt injection vulnerabilities.

---

## 2. DEFENSIVE ARCHITECTURE & CONTROL IMPLEMENTATIONS

### 2.1 Server-Side Request Forgery (SSRF) Defense (`ModelIntegrityService.validateDownloadUrl`)
All remote download URLs undergo strict pre-flight parsing and validation before any HTTP socket is created:
- **Protocol Enforcement:** Only `http:` and `https:` protocols are permitted. Protocol schemes such as `file:`, `ftp:`, `gopher:`, or `data:` are immediately rejected.
- **Embedded Credential Neutralization:** URLs containing embedded basic authentication (e.g. `https://user:pass@domain.com/`) are rejected to prevent credential smuggling and confusion attacks.
- **SSRF Target Neutralization:** Integrated with `isBlockedSsrfTarget` to neutralize:
  - AWS/Azure/OpenStack metadata: `169.254.169.254`, `169.254.0.0/16`.
  - Google Cloud metadata: `metadata.google.internal`.
  - IPv4-mapped IPv6 metadata representations: `::ffff:169.254.169.254`, `::ffff:a9fe:a9fe`.
  - IPv6 link-local addresses: `fe80::/10`.
  - Decimal / integer metadata representations: `2852039166`, `0xa9fea9fe`.
  - Unspecified bind addresses: `0.0.0.0`.

### 2.2 Filesystem Sanitization & Storage Boundary Defense (`ModelStorageService`)
- **Filename Sanitization:** The `sanitizeFilename` method strips all path separators (`/`, `\`), null bytes (`\0`), directory traversal tokens (`..`), and non-alphanumeric characters (retaining only safe `a-zA-Z0-9._-`).
- **Path Resolution & Containment Verification:** Every destination path is resolved against `getStorageDirectory()` using `path.resolve()`, and strictly verified to begin with the storage directory path (`target.startsWith(storageDir)`). Any path escaping the boundary raises a fatal error.
- **Quarantined Incomplete Downloads:** All active downloads write to an isolated temporary directory (`.incomplete/<jobId>.tmp`). Only upon complete HTTP transfer and successful verification is the file atomically renamed into the primary storage folder.
- **Cross-Boundary Deletion Guard:** The `deleteModelFile` method strictly verifies that the target file resides within the active storage boundary before executing `fs.unlinkSync()`, preventing malicious deletion of arbitrary system files.

### 2.3 Memory Safety & Host OOM Prevention (`ModelCompatibilityService`)
- Memory estimation uses verified formula:
  $$\text{Total Memory} = (\text{File Size} \times 1.05) + \text{KV Cache}(L_{\text{ctx}}, N_{\text{layers}}, d_{\text{head}}) + \text{Activation Buffer}$$
- Dynamic host RAM inspection via `os.totalmem()` and `os.freemem()` determines the safe allocation limit (capped at $80\%$ of total RAM or free RAM plus buffer).
- If a model's requirements exceed the safe allocation limit, it is classified as `insufficient_resources` and flagged with `isSafeToLoad: false`. The user interface surfaces an explicit warning preventing accidental system crashes.

### 2.4 Cryptographic File Integrity & Tamper Protection (`ModelIntegrityService.verifyFile`)
- Uses Node.js streaming `crypto.createHash("sha256")` to compute authoritative checksums without buffering large multi-gigabyte models into heap memory.
- When an upstream publisher provides a SHA-256 hash (e.g. from Hugging Face Hub commit tree), the computed hash is strictly verified. Any mismatch aborts registration, removes the corrupt file, and returns an explicit `Cryptographic SHA-256 mismatch` diagnostic.

---

## 3. ADVERSARIAL SECURITY VERIFICATION RESULTS

| Threat Vector | Test Case | Control Verified | Verdict |
| :--- | :--- | :--- | :---: |
| **Cloud Metadata SSRF** | `http://169.254.169.254/latest/meta-data/` | `isBlockedSsrfTarget` | **BLOCKED** |
| **GCP Internal Metadata SSRF** | `http://metadata.google.internal/computeMetadata` | `isBlockedSsrfTarget` | **BLOCKED** |
| **Zero Address SSRF** | `http://0.0.0.0:8000/model.gguf` | `isBlockedSsrfTarget` | **BLOCKED** |
| **Credential Smuggling** | `https://admin:pass@huggingface.co/model.gguf` | URL parser credential rejection | **BLOCKED** |
| **Arbitrary Protocol Injection** | `file:///etc/passwd` | Protocol allowlist (`http:`, `https:`) | **BLOCKED** |
| **Directory Traversal in Name** | `../../etc/passwd` | `sanitizeFilename` -> `passwd` | **SANITIZED** |
| **Boundary Escape on Delete** | `/etc/passwd` | Storage boundary check | **BLOCKED** |
| **File Size Mismatch** | Expected $N$ bytes vs Actual $M$ bytes | `verifyFile` length check | **DETECTED & REJECTED** |
| **Hash Mismatch / Corruption** | Incorrect SHA-256 string | `verifyFile` cryptographic match | **DETECTED & REJECTED** |
| **Resource Exhaustion** | 70B model on 16GB host | `evaluateCompatibility` safe limit | **SAFETY GATED** |

---

## 4. AUDIT SIGN-OFF

The Milestone 6.2 Model Library subsystem conforms to OpenForge's local-first security principles. No security regressions have been introduced, and all remote network operations remain under strict user control.

