import { GgufValueType, type GgufVersion } from "../../../src/local-models/gguf/types.js"

export interface FixtureTensorSpec {
  name: string
  dimensions: bigint[]
  type: number
  offset: bigint
}

export interface SyntheticGgufOptions {
  magic?: string // default: "GGUF"
  version?: GgufVersion // default: 3
  metadata?: Record<string, { type: GgufValueType; value: any; overrideLen?: bigint }>
  tensors?: FixtureTensorSpec[]
  tensorCountOverride?: bigint
  metadataCountOverride?: bigint
  truncateBytes?: number
}

export function createSyntheticGgufBuffer(options: SyntheticGgufOptions = {}): Uint8Array {
  const magic = options.magic ?? "GGUF"
  const version = options.version ?? 3
  const metadataEntries = Object.entries(options.metadata ?? {})
  const tensors = options.tensors ?? []

  const tensorCount = options.tensorCountOverride ?? BigInt(tensors.length)
  const metadataCount = options.metadataCountOverride ?? BigInt(metadataEntries.length)

  const chunks: Uint8Array[] = []

  // 1. Magic (4 bytes)
  const magicBuf = new Uint8Array(4)
  for (let i = 0; i < 4; i++) {
    magicBuf[i] = magic.charCodeAt(i) || 0
  }
  chunks.push(magicBuf)

  // 2. Version (4 bytes, uint32)
  const versionBuf = new Uint8Array(4)
  new DataView(versionBuf.buffer).setUint32(0, version, true)
  chunks.push(versionBuf)

  // Helper for versioned size (uint32 in v1, uint64 in v2/v3)
  const writeVersionedSize = (val: bigint | number): Uint8Array => {
    if (version === 1) {
      const b = new Uint8Array(4)
      new DataView(b.buffer).setUint32(0, Number(val), true)
      return b
    }
    const b = new Uint8Array(8)
    new DataView(b.buffer).setBigUint64(0, BigInt(val), true)
    return b
  }

  // Helper for UTF-8 string with versioned length prefix
  const writeString = (str: string, overrideLen?: bigint): Uint8Array => {
    const encoded = new TextEncoder().encode(str)
    const lenBuf = writeVersionedSize(overrideLen !== undefined ? overrideLen : BigInt(encoded.length))
    const res = new Uint8Array(lenBuf.length + encoded.length)
    res.set(lenBuf, 0)
    res.set(encoded, lenBuf.length)
    return res
  }

  // 3. Tensor count
  chunks.push(writeVersionedSize(tensorCount))

  // 4. Metadata KV count
  chunks.push(writeVersionedSize(metadataCount))

  // Helper to serialize values
  const writeValue = (type: GgufValueType, value: any, overrideLen?: bigint): Uint8Array => {
    switch (type) {
      case GgufValueType.UINT8: {
        const b = new Uint8Array(1)
        b[0] = Number(value) & 0xff
        return b
      }
      case GgufValueType.INT8: {
        const b = new Uint8Array(1)
        new DataView(b.buffer).setInt8(0, Number(value))
        return b
      }
      case GgufValueType.UINT16: {
        const b = new Uint8Array(2)
        new DataView(b.buffer).setUint16(0, Number(value), true)
        return b
      }
      case GgufValueType.INT16: {
        const b = new Uint8Array(2)
        new DataView(b.buffer).setInt16(0, Number(value), true)
        return b
      }
      case GgufValueType.UINT32: {
        const b = new Uint8Array(4)
        new DataView(b.buffer).setUint32(0, Number(value), true)
        return b
      }
      case GgufValueType.INT32: {
        const b = new Uint8Array(4)
        new DataView(b.buffer).setInt32(0, Number(value), true)
        return b
      }
      case GgufValueType.FLOAT32: {
        const b = new Uint8Array(4)
        new DataView(b.buffer).setFloat32(0, Number(value), true)
        return b
      }
      case GgufValueType.BOOL: {
        const b = new Uint8Array(1)
        b[0] = value ? 1 : 0
        return b
      }
      case GgufValueType.STRING:
        return writeString(String(value), overrideLen)
      case GgufValueType.UINT64: {
        const b = new Uint8Array(8)
        new DataView(b.buffer).setBigUint64(0, BigInt(value), true)
        return b
      }
      case GgufValueType.INT64: {
        const b = new Uint8Array(8)
        new DataView(b.buffer).setBigInt64(0, BigInt(value), true)
        return b
      }
      case GgufValueType.FLOAT64: {
        const b = new Uint8Array(8)
        new DataView(b.buffer).setFloat64(0, Number(value), true)
        return b
      }
      case GgufValueType.ARRAY: {
        const arr = value as { itemType: GgufValueType; items: any[] }
        const itemTypeBuf = new Uint8Array(4)
        new DataView(itemTypeBuf.buffer).setUint32(0, arr.itemType, true)

        const countBuf = writeVersionedSize(BigInt(arr.items.length))
        const itemChunks: Uint8Array[] = [itemTypeBuf, countBuf]

        for (const item of arr.items) {
          itemChunks.push(writeValue(arr.itemType, item))
        }

        const totalArrBytes = itemChunks.reduce((acc, c) => acc + c.length, 0)
        const combinedArr = new Uint8Array(totalArrBytes)
        let off = 0
        for (const c of itemChunks) {
          combinedArr.set(c, off)
          off += c.length
        }
        return combinedArr
      }
      default:
        throw new Error(`Unsupported GgufValueType: ${type}`)
    }
  }

  // 5. Metadata KV entries
  for (const [key, { type, value, overrideLen }] of metadataEntries) {
    chunks.push(writeString(key))

    const typeBuf = new Uint8Array(4)
    new DataView(typeBuf.buffer).setUint32(0, type, true)
    chunks.push(typeBuf)

    chunks.push(writeValue(type, value, overrideLen))
  }

  // 6. Tensor info entries
  for (const tensor of tensors) {
    chunks.push(writeString(tensor.name))

    const dimsCountBuf = new Uint8Array(4)
    new DataView(dimsCountBuf.buffer).setUint32(0, tensor.dimensions.length, true)
    chunks.push(dimsCountBuf)

    for (const dim of tensor.dimensions) {
      chunks.push(writeVersionedSize(dim))
    }

    const typeBuf = new Uint8Array(4)
    new DataView(typeBuf.buffer).setUint32(0, tensor.type, true)
    chunks.push(typeBuf)

    const offsetBuf = new Uint8Array(8)
    new DataView(offsetBuf.buffer).setBigUint64(0, tensor.offset, true)
    chunks.push(offsetBuf)
  }

  // Combine all chunks
  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0)
  const fullBuffer = new Uint8Array(totalLength)
  let offset = 0
  for (const c of chunks) {
    fullBuffer.set(c, offset)
    offset += c.length
  }

  if (options.truncateBytes && options.truncateBytes < fullBuffer.length) {
    return fullBuffer.subarray(0, options.truncateBytes)
  }

  return fullBuffer
}
