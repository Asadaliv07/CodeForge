# Architecture & Specification Analysis: GGUF Format

**Specification Host:** `ggml-org/llama.cpp/gguf-py`  
**TypeScript Reference:** `huggingface/huggingface.js/packages/gguf`  
**License:** MIT  
**Category:** Binary Model Container & Header Specification  

---

## 1. Format Specification Overview
GGUF (GGML Universal Format) is a binary file format designed by Georgi Gerganov and the `llama.cpp` team to replace older GGML/GGJT formats. It is a single-file container that bundles:
1. **Magic Header & Version:** Identifies the file (`GGUF` in ASCII, version 2 or 3).
2. **Metadata Key-Value Pairs:** Arbitrary structured key-value store containing architecture specifications, tokenization vocabularies, context ceilings, and training hyper-parameters.
3. **Tensor Info Index:** Array of tensor names, shapes, quantization types, and byte offsets.
4. **Binary Tensor Data:** Raw weight tensors aligned to 32-byte boundaries (enabling instant zero-copy `mmap()`).

---

## 2. Binary Header Layout
A GGUF file begins with:
```text
+-------------------+-------------------+-------------------+-------------------+
|  Magic: "GGUF"    |  Version: uint32  | Tensor Count: u64 | Metadata Count: u64|
|    (4 bytes)      |    (4 bytes)      |    (8 bytes)      |    (8 bytes)      |
+-------------------+-------------------+-------------------+-------------------+
```
Following the header, `metadata_count` key-value pairs are stored sequentially:
- Key string: `length: uint64` + UTF-8 string bytes.
- Value type: `uint32` enum (`UINT8`, `INT8`, `UINT16`, `INT16`, `UINT32`, `INT32`, `FLOAT32`, `BOOL`, `STRING`, `ARRAY`, `UINT64`, `INT64`, `FLOAT64`).
- Value payload: Sized according to the value type.

---

## 3. Essential GGUF Metadata Keys for OpenForge
| Metadata Key | Value Type | Purpose in OpenForge |
|---|---|---|
| `general.architecture` | `string` | Model family (e.g., `llama`, `qwen2`, `mistral`, `phi3`). Used to configure prompt templates and token estimators. |
| `general.name` | `string` | Display name of the model. |
| `general.parameter_count` | `uint64` | Total parameters. Used to label model size (e.g. `7.2B`, `14B`). |
| `general.quantization_version` | `uint32` | Version of GGML quantization. |
| `general.file_type` | `uint32` | Quantization type (e.g. 2 = Q4_0, 7 = Q8_0, 15 = Q4_K_M). |
| `<arch>.context_length` | `uint32` | Native context window ceiling (e.g. `32768`, `131072`). Used to set `limit.context` in OpenForge's token budgeter. |
| `<arch>.block_count` | `uint32` | Number of transformer layers. Used to calculate `-ngl` GPU layer offloading. |
| `tokenizer.chat_template` | `string` | Jinja2 template formatting system, user, and tool messages. |

---

## 4. Parser Implementation & Security (CWE-770 Bounds Checking)
From `@huggingface/gguf/src/gguf.ts`:
- **Fast Slice Parsing:** Because metadata is located at the beginning of the file, OpenForge only needs to read the first **16 MB** of the `.gguf` file to extract 100% of the metadata without reading multi-gigabyte tensor weights.
- **Security Hardening:** To prevent denial-of-service via malformed files, the parser must enforce strict bounds:
  - Max string length: $64\text{ KB}$
  - Max metadata count: $10,000$ keys
  - Max array length: $500,000$ elements (allows large tokenizer vocabularies, but prevents integer-overflow allocations).

---

## 5. Conclusion for OpenForge
GGUF is the ideal format for OpenForge local model imports. Its self-contained metadata enables instant (<15 ms) validation, auto-detection of model parameters, and accurate hardware sizing advisory.

