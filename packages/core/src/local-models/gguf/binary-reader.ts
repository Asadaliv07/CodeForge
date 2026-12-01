import { GgufValueType, type GgufVersion, type RawGgufValue } from "./types.js"
import { GGUF_LIMITS } from "./constants.js"
import { GgufTruncatedFileError, GgufResourceLimitError, GgufMalformedMetadataError } from "./errors.js"

export interface SliceReaderSource {
  readonly filePath: string
  readonly buffer: Uint8Array
  readonly view: DataView
  offset: number
  ensureAvailable: (bytesNeeded: number) => void
}

export class GgufBinaryReader {
  private buffer: Uint8Array
  private view: DataView
  private cursor: number = 0
  private readonly filePath: string
  private readonly onNeedBytes?: (bytesNeeded: number) => void

  constructor(buffer: Uint8Array, filePath: string = "in-memory.gguf", onNeedBytes?: (bytesNeeded: number) => void) {
    this.buffer = buffer
    this.view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    this.filePath = filePath
    this.onNeedBytes = onNeedBytes
  }

  get offset(): number {
    return this.cursor
  }

  set offset(val: number) {
    this.cursor = val
  }

  get remainingBytes(): number {
    return this.buffer.byteLength - this.cursor
  }

  get totalBytes(): number {
    return this.buffer.byteLength
  }

  get rawBuffer(): Uint8Array {
    return this.buffer
  }

  /**
   * Updates buffer references when the underlying memory grows (chunked slice reads).
   */
  public updateBuffer(newBuffer: Uint8Array): void {
    this.buffer = newBuffer
    this.view = new DataView(newBuffer.buffer, newBuffer.byteOffset, newBuffer.byteLength)
  }

  /**
   * Asserts that `bytesNeeded` bytes are available from current cursor position.
   */
  private ensure(bytesNeeded: number): void {
    if (this.cursor + bytesNeeded > this.buffer.byteLength) {
      if (this.onNeedBytes) {
        this.onNeedBytes(this.cursor + bytesNeeded)
      }
      if (this.cursor + bytesNeeded > this.buffer.byteLength) {
        throw new GgufTruncatedFileError({
          filePath: this.filePath,
          expectedBytes: this.cursor + bytesNeeded,
          actualBytes: this.buffer.byteLength,
          message: `Unexpected end of file while reading ${bytesNeeded} bytes at offset ${this.cursor}`,
        })
      }
    }
  }

  public readUint8(): number {
    this.ensure(1)
    const val = this.view.getUint8(this.cursor)
    this.cursor += 1
    return val
  }

  public readInt8(): number {
    this.ensure(1)
    const val = this.view.getInt8(this.cursor)
    this.cursor += 1
    return val
  }

  public readUint16(): number {
    this.ensure(2)
    const val = this.view.getUint16(this.cursor, true)
    this.cursor += 2
    return val
  }

  public readInt16(): number {
    this.ensure(2)
    const val = this.view.getInt16(this.cursor, true)
    this.cursor += 2
    return val
  }

  public readUint32(): number {
    this.ensure(4)
    const val = this.view.getUint32(this.cursor, true)
    this.cursor += 4
    return val
  }

  public readInt32(): number {
    this.ensure(4)
    const val = this.view.getInt32(this.cursor, true)
    this.cursor += 4
    return val
  }

  public readUint64(): bigint {
    this.ensure(8)
    const val = this.view.getBigUint64(this.cursor, true)
    this.cursor += 8
    return val
  }

  public readInt64(): bigint {
    this.ensure(8)
    const val = this.view.getBigInt64(this.cursor, true)
    this.cursor += 8
    return val
  }

  public readFloat32(): number {
    this.ensure(4)
    const val = this.view.getFloat32(this.cursor, true)
    this.cursor += 4
    return val
  }

  public readFloat64(): number {
    this.ensure(8)
    const val = this.view.getFloat64(this.cursor, true)
    this.cursor += 8
    return val
  }

  public readBool(): boolean {
    return this.readUint8() !== 0
  }

  /**
   * Reads a length field which is 32-bit uint32 in GGUF v1 and 64-bit uint64 in GGUF v2/v3.
   */
  public readVersionedSize(version: GgufVersion): bigint {
    if (version === 1) {
      return BigInt(this.readUint32())
    }
    return this.readUint64()
  }

  /**
   * Reads a length-prefixed UTF-8 string with strict bounds checking (CWE-770).
   */
  public readString(version: GgufVersion, maxAllowedBytes: number = GGUF_LIMITS.MAX_STRING_BYTES): string {
    const rawLen = this.readVersionedSize(version)

    if (rawLen < 0n) {
      throw new GgufMalformedMetadataError({
        filePath: this.filePath,
        offset: this.cursor,
        reason: "Negative string length",
        message: `Corrupted string length ${rawLen} at offset ${this.cursor}`,
      })
    }

    if (rawLen > BigInt(maxAllowedBytes)) {
      throw new GgufResourceLimitError({
        filePath: this.filePath,
        resource: "string_length",
        declaredCount: Number(rawLen),
        maxAllowed: maxAllowedBytes,
        message: `String length ${rawLen} exceeds maximum permitted ${maxAllowedBytes} bytes (CWE-770)`,
      })
    }

    const numBytes = Number(rawLen)
    if (numBytes === 0) {
      return ""
    }

    this.ensure(numBytes)

    const slice = this.buffer.subarray(this.cursor, this.cursor + numBytes)
    this.cursor += numBytes

    try {
      const decoder = new TextDecoder("utf-8", { fatal: true })
      return decoder.decode(slice)
    } catch (e) {
      throw new GgufMalformedMetadataError({
        filePath: this.filePath,
        offset: this.cursor - numBytes,
        reason: "Invalid UTF-8 byte sequence",
        message: `String at offset ${this.cursor - numBytes} contains invalid UTF-8 bytes: ${
          e instanceof Error ? e.message : String(e)
        }`,
      })
    }
  }

  /**
   * Reads a typed metadata value based on GGUF value type tag.
   */
  public readMetadataValue(typeId: number, version: GgufVersion, currentKey?: string, depth: number = 0): RawGgufValue {
    if (depth > GGUF_LIMITS.MAX_ARRAY_RECURSION_DEPTH) {
      throw new GgufResourceLimitError({
        filePath: this.filePath,
        resource: "array_recursion_depth",
        declaredCount: depth,
        maxAllowed: GGUF_LIMITS.MAX_ARRAY_RECURSION_DEPTH,
        message: `Array nesting depth ${depth} exceeds maximum limit ${GGUF_LIMITS.MAX_ARRAY_RECURSION_DEPTH} (CWE-674)`,
      })
    }

    switch (typeId) {
      case GgufValueType.UINT8:
        return this.readUint8()
      case GgufValueType.INT8:
        return this.readInt8()
      case GgufValueType.UINT16:
        return this.readUint16()
      case GgufValueType.INT16:
        return this.readInt16()
      case GgufValueType.UINT32:
        return this.readUint32()
      case GgufValueType.INT32:
        return this.readInt32()
      case GgufValueType.FLOAT32:
        return this.readFloat32()
      case GgufValueType.BOOL:
        return this.readBool()
      case GgufValueType.STRING:
        return this.readString(version)
      case GgufValueType.UINT64:
        return this.readUint64()
      case GgufValueType.INT64:
        return this.readInt64()
      case GgufValueType.FLOAT64:
        return this.readFloat64()
      case GgufValueType.ARRAY: {
        const itemTypeId = this.readUint32()
        if (GgufValueType[itemTypeId] === undefined) {
          throw new GgufMalformedMetadataError({
            filePath: this.filePath,
            key: currentKey,
            offset: this.cursor - 4,
            reason: `Unknown array element type ID: ${itemTypeId}`,
            message: `Unsupported array item type ID ${itemTypeId} for key '${currentKey}'`,
          })
        }

        const rawCount = this.readVersionedSize(version)
        if (rawCount < 0n) {
          throw new GgufMalformedMetadataError({
            filePath: this.filePath,
            key: currentKey,
            offset: this.cursor,
            reason: "Negative array length",
            message: `Corrupted array length ${rawCount} for key '${currentKey}'`,
          })
        }

        if (rawCount > BigInt(GGUF_LIMITS.MAX_ARRAY_ELEMENTS)) {
          throw new GgufResourceLimitError({
            filePath: this.filePath,
            resource: "array_element_count",
            declaredCount: Number(rawCount),
            maxAllowed: GGUF_LIMITS.MAX_ARRAY_ELEMENTS,
            message: `Array length ${rawCount} for key '${currentKey}' exceeds limit ${GGUF_LIMITS.MAX_ARRAY_ELEMENTS} (CWE-770)`,
          })
        }

        const count = Number(rawCount)
        const items: RawGgufValue[] = []
        for (let i = 0; i < count; i++) {
          items.push(this.readMetadataValue(itemTypeId, version, currentKey, depth + 1))
        }
        return items
      }
      default:
        throw new GgufMalformedMetadataError({
          filePath: this.filePath,
          key: currentKey,
          offset: this.cursor,
          reason: `Invalid GGUF value type tag: ${typeId}`,
          message: `Unknown metadata value type ID ${typeId} for key '${currentKey}' at offset ${this.cursor}`,
        })
    }
  }

  /**
   * Skips padding bytes up to alignment boundary.
   */
  public skipAlignment(alignment: number = 32): void {
    if (alignment <= 0) return
    const remainder = this.cursor % alignment
    if (remainder !== 0) {
      const skip = alignment - remainder
      this.ensure(skip)
      this.cursor += skip
    }
  }
}
