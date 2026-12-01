import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import path from "node:path"
import os from "node:os"
import { parseGgufBuffer, parseGgufFile } from "../../../src/local-models/gguf/parser.js"
import { GgufValueType } from "../../../src/local-models/gguf/types.js"
import { createSyntheticGgufBuffer } from "./fixture-generator.js"

describe("GGUF Binary Parser", () => {
  test("successfully parses valid GGUF v3 file with diverse value types", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
        "general.name": { type: GgufValueType.STRING, value: "Qwen2.5-Coder-7B-Instruct" },
        "general.file_type": { type: GgufValueType.UINT32, value: 15 }, // Q4_K_M
        "general.parameter_count": { type: GgufValueType.UINT64, value: 7615616512n },
        "qwen2.context_length": { type: GgufValueType.UINT32, value: 32768 },
        "qwen2.block_count": { type: GgufValueType.UINT32, value: 28 },
        "qwen2.embedding_length": { type: GgufValueType.UINT32, value: 3584 },
        "general.is_fine_tuned": { type: GgufValueType.BOOL, value: true },
        "general.rating": { type: GgufValueType.FLOAT32, value: 4.5 },
        "tokenizer.chat_template": {
          type: GgufValueType.STRING,
          value: "{% for message in messages %}<tool_call>{{ message.content }}</tool_call>{% endfor %}",
        },
        "tokenizer.ggml.tokens": {
          type: GgufValueType.ARRAY,
          value: {
            itemType: GgufValueType.STRING,
            items: ["<unk>", "<s>", "</s>", "hello", "world", "こんにちは世界"],
          },
        },
      },
      tensors: [
        {
          name: "token_embd.weight",
          dimensions: [3584n, 151936n],
          type: 15,
          offset: 0n,
        },
        {
          name: "blk.0.attn_q.weight",
          dimensions: [3584n, 3584n],
          type: 15,
          offset: 1048576n,
        },
      ],
    })

    const parsed = parseGgufBuffer(buffer, {}, "test-qwen.gguf", 5 * 1024 * 1024 * 1024)

    expect(parsed.version).toBe(3)
    expect(parsed.tensorCount).toBe(2n)
    expect(parsed.metadataKvCount).toBe(11n)
    expect(parsed.metadata.get("general.architecture")).toBe("qwen2")
    expect(parsed.metadata.get("general.name")).toBe("Qwen2.5-Coder-7B-Instruct")
    expect(parsed.metadata.get("general.file_type")).toBe(15)
    expect(parsed.metadata.get("general.parameter_count")).toBe(7615616512n)
    expect(parsed.metadata.get("qwen2.context_length")).toBe(32768)
    expect(parsed.metadata.get("general.is_fine_tuned")).toBe(true)
    expect(parsed.metadata.get("tokenizer.ggml.tokens")).toEqual([
      "<unk>",
      "<s>",
      "</s>",
      "hello",
      "world",
      "こんにちは世界",
    ])

    expect(parsed.tensors).toBeDefined()
    expect(parsed.tensors!.length).toBe(2)
    expect(parsed.tensors![0].name).toBe("token_embd.weight")
    expect(parsed.tensors![0].dimensions).toEqual([3584n, 151936n])
    expect(parsed.headerSha256).toBeDefined()
    expect(parsed.headerSha256.length).toBe(64)
  })

  test("successfully parses GGUF v2 with 32-bit string lengths and 64-bit counts", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 2,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "llama" },
        "llama.context_length": { type: GgufValueType.UINT32, value: 8192 },
      },
    })

    const parsed = parseGgufBuffer(buffer, {}, "test-llama-v2.gguf")

    expect(parsed.version).toBe(2)
    expect(parsed.metadata.get("general.architecture")).toBe("llama")
    expect(parsed.metadata.get("llama.context_length")).toBe(8192)
  })

  test("successfully parses GGUF v1 with 32-bit sizes and counts", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 1,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "mistral" },
        "mistral.context_length": { type: GgufValueType.UINT32, value: 32768 },
      },
    })

    const parsed = parseGgufBuffer(buffer, {}, "test-mistral-v1.gguf")

    expect(parsed.version).toBe(1)
    expect(parsed.metadata.get("general.architecture")).toBe("mistral")
    expect(parsed.metadata.get("mistral.context_length")).toBe(32768)
  })

  test("skips tensor descriptors when readTensorInfo is false", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
      },
      tensors: [
        {
          name: "token_embd.weight",
          dimensions: [1024n, 1024n],
          type: 0,
          offset: 0n,
        },
      ],
    })

    const parsed = parseGgufBuffer(buffer, { readTensorInfo: false })

    expect(parsed.metadata.get("general.architecture")).toBe("qwen2")
    expect(parsed.tensors).toBeUndefined()
  })

  test("parseGgufFile parses file from disk and handles chunked buffer read", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "openforge-parsefile-"))
    const filePath = path.join(tmpDir, "disk-test.gguf")

    try {
      const buffer = createSyntheticGgufBuffer({
        version: 3,
        metadata: {
          "general.architecture": { type: GgufValueType.STRING, value: "llama" },
          "llama.context_length": { type: GgufValueType.UINT32, value: 4096 },
        },
      })
      writeFileSync(filePath, buffer)

      const parsed = parseGgufFile(filePath)
      expect(parsed.version).toBe(3)
      expect(parsed.metadata.get("general.architecture")).toBe("llama")
      expect(parsed.metadata.get("llama.context_length")).toBe(4096)
      expect(parsed.headerSha256).toBeDefined()
    } finally {
      try {
        rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // Ignored
      }
    }
  })
})
