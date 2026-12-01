import { describe, expect, test } from "bun:test"
import { parseGgufBuffer } from "../../../src/local-models/gguf/parser.js"
import { normalizeGgufMetadata } from "../../../src/local-models/gguf/normalizer.js"
import { GgufValueType } from "../../../src/local-models/gguf/types.js"
import { createSyntheticGgufBuffer } from "./fixture-generator.js"

describe("GGUF Capability Detection", () => {
  test("detects tool calling from explicit Jinja2 chat template markers", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.name": { type: GgufValueType.STRING, value: "Qwen2.5-Coder" },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "{% if tools %}<tool_call>{{ tool.name }}</tool_call>{% endif %}",
        },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.capabilities.toolCalling.status).toBe("detected")
    expect(normalized.capabilities.toolCalling.reason).toContain("Explicit function-calling delimiters")
  })

  test("classifies tool calling as likely for known function-calling model with >= 7B params without markers", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.name": { type: GgufValueType.STRING, value: "Qwen2.5-Coder-7B" },
        "general.parameter_count": { type: GgufValueType.UINT64, value: 7615616512n },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "Plain chat template without explicit markers",
        },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.capabilities.toolCalling.status).toBe("likely")
  })

  test("classifies tool calling as unsupported for generic model lacking tool markers", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "llama" },
        "general.name": { type: GgufValueType.STRING, value: "TinyLlama-1.1B" },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "Hello {{ message }}",
        },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.capabilities.toolCalling.status).toBe("unsupported")
  })

  test("detects embedded vision encoder tensors", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2_vl" },
      },
      tensors: [
        {
          name: "v.patch_embd.weight",
          dimensions: [1152n, 14n, 14n],
          type: 1,
          offset: 0n,
        },
      ],
    })

    const parsed = parseGgufBuffer(buffer, {}, "qwen-vl.gguf", 100 * 1024 * 1024)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.capabilities.vision.status).toBe("detected")
    expect(normalized.capabilities.vision.reason).toContain("Embedded vision encoder tensors detected")
  })

  test("detects reasoning capabilities from <think> tags in template", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "deepseek2" },
        "general.name": { type: GgufValueType.STRING, value: "DeepSeek-R1-Distill-Qwen-7B" },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "<think>\n{{ thought }}\n</think>\n{{ response }}",
        },
      },
    })

    const parsed = parseGgufBuffer(buffer)
    const normalized = normalizeGgufMetadata(parsed)

    expect(normalized.capabilities.reasoning.status).toBe("detected")
    expect(normalized.capabilities.reasoning.reason).toContain("<think>")
  })

  test("marks textGeneration as unsupported for audio and embedding models", () => {
    const whisperBuffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "whisper" },
      },
    })
    const whisper = normalizeGgufMetadata(parseGgufBuffer(whisperBuffer))
    expect(whisper.capabilities.textGeneration.status).toBe("unsupported")
    expect(whisper.capabilities.audio.status).toBe("detected")

    const bertBuffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "bert" },
      },
    })
    const bert = normalizeGgufMetadata(parseGgufBuffer(bertBuffer))
    expect(bert.capabilities.textGeneration.status).toBe("unsupported")
    expect(bert.capabilities.embeddings.status).toBe("detected")
  })
})
