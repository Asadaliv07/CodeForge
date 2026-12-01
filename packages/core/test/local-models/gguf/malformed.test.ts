import { describe, expect, test } from "bun:test"
import { parseGgufBuffer } from "../../../src/local-models/gguf/parser.js"
import { GgufValueType } from "../../../src/local-models/gguf/types.js"
import {
  GgufInvalidMagicError,
  GgufUnsupportedVersionError,
  GgufTruncatedFileError,
  GgufResourceLimitError,
  GgufParameterBombError,
  GgufMalformedMetadataError,
} from "../../../src/local-models/gguf/errors.js"
import { createSyntheticGgufBuffer } from "./fixture-generator.js"

describe("GGUF Binary Safety & Malformed Files", () => {
  test("rejects invalid magic bytes with GgufInvalidMagicError", () => {
    const buffer = createSyntheticGgufBuffer({
      magic: "NOPE",
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufInvalidMagicError)
  })

  test("rejects GGML legacy format with GgufInvalidMagicError", () => {
    const buffer = createSyntheticGgufBuffer({
      magic: "GGML",
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufInvalidMagicError)
  })

  test("rejects unsupported GGUF version with GgufUnsupportedVersionError", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 99 as any,
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufUnsupportedVersionError)
  })

  test("rejects truncated buffer smaller than minimum container size", () => {
    const buffer = new Uint8Array([0x47, 0x47, 0x55, 0x46, 0x03, 0x00])

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufTruncatedFileError)
  })

  test("rejects truncated file cut off during metadata value read", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "general.architecture": { type: GgufValueType.STRING, value: "qwen2" },
      },
      truncateBytes: 25,
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufTruncatedFileError)
  })

  test("rejects metadata count bomb exceeding MAX_METADATA_ENTRIES (CWE-770)", () => {
    const buffer = createSyntheticGgufBuffer({
      metadataCountOverride: 50_000n, // exceeds 10,000 limit
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufResourceLimitError)
  })

  test("rejects tensor count bomb exceeding MAX_TENSOR_COUNT (CWE-770)", () => {
    const buffer = createSyntheticGgufBuffer({
      tensorCountOverride: 50_000_000n, // exceeds 10,000,000 limit
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufResourceLimitError)
  })

  test("rejects string length bomb exceeding MAX_STRING_BYTES (CWE-770)", () => {
    const buffer = createSyntheticGgufBuffer({
      metadata: {
        "test.key": {
          type: GgufValueType.STRING,
          value: "hello",
          overrideLen: 50_000_000n, // Declares 50 MB, exceeds 10 MB limit
        },
      },
    })

    expect(() => parseGgufBuffer(buffer)).toThrow(GgufResourceLimitError)
  })

  test("rejects parameter count bomb exceeding physical file bits (CWE-1284)", () => {
    // A 100 KB file claiming 100 Billion parameters
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      tensors: [
        {
          name: "token_embd.weight",
          dimensions: [100000n, 1000000n], // 100 Billion parameters
          type: 15,
          offset: 0n,
        },
      ],
    })

    // Simulated 100KB file
    expect(() => parseGgufBuffer(buffer, {}, "bomb.gguf", 100 * 1024)).toThrow(GgufParameterBombError)
  })

  test("rejects invalid metadata value type ID", () => {
    const base = createSyntheticGgufBuffer({
      metadata: {
        "test.key": { type: GgufValueType.UINT32, value: 42 },
      },
    })
    // Find where uint32 (type 4) was written and overwrite with invalid type 255
    const hacked = new Uint8Array(base)
    for (let i = 24; i < hacked.length - 4; i++) {
      if (hacked[i] === 4 && hacked[i + 1] === 0 && hacked[i + 2] === 0 && hacked[i + 3] === 0) {
        hacked[i] = 255
        break
      }
    }

    expect(() => parseGgufBuffer(hacked)).toThrow(GgufMalformedMetadataError)
  })

  test("rejects big-endian GGUF files with GgufUnsupportedVersionError", () => {
    // Write version 3 as big-endian uint32: 0x00 0x00 0x00 0x03
    const base = createSyntheticGgufBuffer({ version: 3 })
    const beBuffer = new Uint8Array(base)
    beBuffer[4] = 0x00
    beBuffer[5] = 0x00
    beBuffer[6] = 0x00
    beBuffer[7] = 0x03

    expect(() => parseGgufBuffer(beBuffer)).toThrow(GgufUnsupportedVersionError)
  })

  test("rejects parameter count bomb with dimension product exceeding physical limit", () => {
    const buffer = createSyntheticGgufBuffer({
      version: 3,
      tensors: [
        {
          name: "huge.weight",
          dimensions: [2147483648n, 2147483648n],
          type: 15,
          offset: 0n,
        },
      ],
    })

    expect(() => parseGgufBuffer(buffer, {}, "overflow.gguf", 1024 * 1024)).toThrow(GgufParameterBombError)
  })
})
