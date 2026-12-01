import { describe, expect, test } from "bun:test"
import { parseGgufBuffer } from "../../../src/local-models/gguf/parser.js"
import { normalizeGgufMetadata } from "../../../src/local-models/gguf/normalizer.js"
import { GgufValueType } from "../../../src/local-models/gguf/types.js"
import { createSyntheticGgufBuffer } from "./fixture-generator.js"

describe("GGUF Metadata Normalizer", () => {
  test("normalizes standard Qwen 2.5 model metadata", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.name": { type: GgufValueType.STRING, value: "Qwen2.5-Coder-7B" },
        "general.file_type": { type: GgufValueType.UINT32, value: 15 }, // Q4_K_M
        "general.parameter_count": { type: GgufValueType.UINT64, value: 7615616512n },
        "qwen2.context_length": { type: GgufValueType.UINT32, value: 32768 },
        "qwen2.block_count": { type: GgufValueType.UINT32, value: 28 },
        "qwen2.embedding_length": { type: GgufValueType.UINT32, value: 3584 },
        "qwen2.attention.head_count": { type: GgufValueType.UINT32, value: 28 },
        "qwen2.attention.head_count_kv": { type: GgufValueType.UINT32, value: 4 },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "<tool_call>call</tool_call>",
        },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed, {
      fileName: "Qwen2.5-Coder-7B-Instruct-Q4_K_M.gguf",
      fileSizeBytes: 4_800_000_000,
    })

    expect(normalized.architecture.raw).toBe("qwen2")
    expect(normalized.architecture.display).toBe("Qwen 2 / 2.5")
    expect(normalized.architecture.source).toBe("exact")

    expect(normalized.name.value).toBe("Qwen2.5-Coder-7B")
    expect(normalized.name.source).toBe("exact")

    expect(normalized.parameterCount.formatted).toBe("7.6B")
    expect(normalized.parameterCount.source).toBe("exact_metadata")

    expect(normalized.quantization.tag).toBe("Q4_K_M")
    expect(normalized.quantization.source).toBe("exact")

    expect(normalized.contextLength.native).toBe(32768)
    expect(normalized.contextLength.recommendedLimit).toBe(32768)

    expect(normalized.architectureDetails.blockCount).toBe(28)
    expect(normalized.architectureDetails.embeddingLength).toBe(3584)
    expect(normalized.architectureDetails.headCount).toBe(28)
    expect(normalized.architectureDetails.headCountKv).toBe(4)

    expect(normalized.tokenizer.hasChatTemplate).toBe(true)
    expect(normalized.general.fileSizeBytesFormatted).toBe("4.47 GB")
  })

  test("calculates parameter count from tensor dimensions when parameter_count is missing", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "llama" },
        "general.name": { type: GgufValueType.STRING, value: "Custom-Llama-3" },
        "general.file_type": { type: GgufValueType.UINT32, value: 8 }, // Q8_0
      },
      tensors: [
        {
          name: "layer1.weight",
          dimensions: [4096n, 4096n], // 16,777,216 params
          type: 8,
          offset: 0n,
        },
      ],
    })

    const parsed = parseGgufBuffer(buffer, {}, "llama.gguf", 100 * 1024 * 1024)
    const normalized = normalizeGgufMetadata(parsed, {
      fileName: "custom-llama.gguf",
      fileSizeBytes: 100 * 1024 * 1024,
    })

    expect(normalized.parameterCount.source).toBe("tensor_shape_calculated")
    expect(normalized.parameterCount.approximateNumber).toBe(16777216)
    expect(normalized.parameterCount.formatted).toBe("16.8M")
  })

  test("estimates parameter count from filename heuristic as fallback", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "llama" },
      },
    })

    const parsed = parseGgufBuffer(buffer, { readTensorInfo: false })
    const normalized = normalizeGgufMetadata(parsed, {
      fileName: "Meta-Llama-3.1-70B-Instruct-Q4_K_M.gguf",
    })

    expect(normalized.parameterCount.source).toBe("filename_heuristic")
    expect(normalized.parameterCount.formatted).toBe("70.0B")
    expect(normalized.quantization.tag).toBe("Q4_K_M")
    expect(normalized.quantization.source).toBe("derived")
  })

  test("handles unknown architecture with graceful fallback and warning", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "novel_custom_net" },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.architecture.display).toBe("NOVEL_CUSTOM_NET")
    expect(normalized.contextLength.native).toBe(4096)
    expect(normalized.contextLength.source).toBe("estimated")
    expect(normalized.warnings.length).toBeGreaterThan(0)
  })
})
