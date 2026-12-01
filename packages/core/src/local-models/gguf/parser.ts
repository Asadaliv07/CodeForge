import { openSync, readSync, closeSync, statSync, existsSync } from "node:fs"
import { createHash } from "node:crypto"
import { type GgufVersion, type ParsedGgufHeader, type GgufTensorInfo, type RawGgufValue } from "./types.js"
import { GGUF_LIMITS, SUPPORTED_GGUF_VERSIONS } from "./constants.js"
import { GgufBinaryReader } from "./binary-reader.js"
import {
  GgufFileNotFoundError,
  GgufPermissionError,
  GgufInvalidMagicError,
  GgufUnsupportedVersionError,
  GgufHeaderTooLargeError,
  GgufResourceLimitError,
  GgufParameterBombError,
  GgufTruncatedFileError,
  GgufTimeoutError,
} from "./errors.js"

export interface ParseGgufOptions {
  /** Whether to parse the tensor info descriptors (name, shape, quant type, offset) */
  readTensorInfo?: boolean
  /** Maximum bytes permitted for the header before throwing GgufHeaderTooLargeError */
  maxHeaderBytes?: number
  /** Parse timeout in milliseconds */
  timeoutMs?: number
  /** Abort signal for cancelling active parse operations */
  signal?: AbortSignal
}

/**
 * Parses GGUF container headers directly from an initialized GgufBinaryReader.
 */
export function parseGgufReader(
  reader: GgufBinaryReader,
  options: ParseGgufOptions = {},
  sourceLabel: string = "gguf-stream",
  fileSizeBytes?: number,
): ParsedGgufHeader {
  const startTime = Date.now()
  const timeoutMs = options.timeoutMs ?? GGUF_LIMITS.MAX_PARSE_TIMEOUT_MS
  const maxHeaderBytes = options.maxHeaderBytes ?? GGUF_LIMITS.MAX_HEADER_BYTES
  const effectiveFileSize = fileSizeBytes ?? reader.totalBytes

  if (reader.totalBytes < 4) {
    throw new GgufTruncatedFileError({
      filePath: sourceLabel,
      expectedBytes: 4,
      actualBytes: reader.totalBytes,
      message: `File is smaller than the minimum GGUF magic header (${reader.totalBytes} < 4 bytes)`,
    })
  }

  // 1. Validate magic bytes (ASCII "GGUF")
  const magic0 = reader.readUint8()
  const magic1 = reader.readUint8()
  const magic2 = reader.readUint8()
  const magic3 = reader.readUint8()
  const actualMagic = String.fromCharCode(magic0, magic1, magic2, magic3)

  if (actualMagic !== "GGUF") {
    throw new GgufInvalidMagicError({
      filePath: sourceLabel,
      actualMagic,
      message: `Invalid GGUF magic bytes: expected 'GGUF', received '${actualMagic}'`,
    })
  }

  // 2. Validate version and endianness
  const rawVersion = reader.readUint32()
  if ((rawVersion & 0x0000ffff) === 0 && rawVersion !== 0) {
    throw new GgufUnsupportedVersionError({
      filePath: sourceLabel,
      version: rawVersion,
      supportedVersions: [...SUPPORTED_GGUF_VERSIONS],
      message: `Big-endian GGUF or byte-order mismatch detected (raw version: 0x${rawVersion.toString(16)}). Only little-endian GGUF files are supported.`,
    })
  }

  if (!SUPPORTED_GGUF_VERSIONS.includes(rawVersion as GgufVersion)) {
    throw new GgufUnsupportedVersionError({
      filePath: sourceLabel,
      version: rawVersion,
      supportedVersions: [...SUPPORTED_GGUF_VERSIONS],
      message: `Unsupported GGUF version: ${rawVersion}. Supported versions: ${SUPPORTED_GGUF_VERSIONS.join(", ")}`,
    })
  }
  const version = rawVersion as GgufVersion

  const minHeaderForVersion = version === 1 ? 16 : 24
  if (effectiveFileSize < minHeaderForVersion) {
    throw new GgufTruncatedFileError({
      filePath: sourceLabel,
      expectedBytes: minHeaderForVersion,
      actualBytes: effectiveFileSize,
      message: `File is smaller than the minimum GGUF v${version} header (${effectiveFileSize} < ${minHeaderForVersion} bytes)`,
    })
  }

  // 3. Tensor count & Metadata KV count
  const tensorCount = reader.readVersionedSize(version)
  if (tensorCount < 0n || tensorCount > BigInt(GGUF_LIMITS.MAX_TENSOR_COUNT)) {
    throw new GgufResourceLimitError({
      filePath: sourceLabel,
      resource: "tensor_count",
      declaredCount: Number(tensorCount),
      maxAllowed: GGUF_LIMITS.MAX_TENSOR_COUNT,
      message: `Declared tensor count ${tensorCount} exceeds limit ${GGUF_LIMITS.MAX_TENSOR_COUNT} (CWE-770)`,
    })
  }

  const metadataKvCount = reader.readVersionedSize(version)
  if (metadataKvCount < 0n || metadataKvCount > BigInt(GGUF_LIMITS.MAX_METADATA_ENTRIES)) {
    throw new GgufResourceLimitError({
      filePath: sourceLabel,
      resource: "metadata_kv_count",
      declaredCount: Number(metadataKvCount),
      maxAllowed: GGUF_LIMITS.MAX_METADATA_ENTRIES,
      message: `Declared metadata KV count ${metadataKvCount} exceeds limit ${GGUF_LIMITS.MAX_METADATA_ENTRIES} (CWE-770)`,
    })
  }

  // 4. Parse Metadata KV pairs
  const metadata = new Map<string, RawGgufValue>()
  const kvCountNum = Number(metadataKvCount)

  for (let i = 0; i < kvCountNum; i++) {
    if (options.signal?.aborted) {
      throw new Error(`Parse operation aborted: ${options.signal.reason}`)
    }
    if (Date.now() - startTime > timeoutMs) {
      throw new GgufTimeoutError({
        filePath: sourceLabel,
        timeoutMs,
        message: `GGUF metadata parsing timed out after ${timeoutMs}ms`,
      })
    }
    if (reader.offset > maxHeaderBytes) {
      throw new GgufHeaderTooLargeError({
        filePath: sourceLabel,
        bytesRead: reader.offset,
        maxAllowedBytes: maxHeaderBytes,
        message: `GGUF header read exceeded limit ${maxHeaderBytes} bytes (CWE-770)`,
      })
    }

    const key = reader.readString(version)
    const valType = reader.readUint32()
    const val = reader.readMetadataValue(valType, version, key)
    metadata.set(key, val)
  }

  // 5. Parse Tensor Info Headers (Optional, for exact parameter calculation)
  let tensors: GgufTensorInfo[] | undefined
  const shouldReadTensors = options.readTensorInfo ?? true

  if (shouldReadTensors && tensorCount > 0n) {
    tensors = []
    const numTensors = Number(tensorCount)

    for (let j = 0; j < numTensors; j++) {
      if (options.signal?.aborted) {
        throw new Error(`Parse operation aborted: ${options.signal.reason}`)
      }
      if (Date.now() - startTime > timeoutMs) {
        throw new GgufTimeoutError({
          filePath: sourceLabel,
          timeoutMs,
          message: `GGUF tensor header parsing timed out after ${timeoutMs}ms`,
        })
      }
      if (reader.offset > maxHeaderBytes) {
        throw new GgufHeaderTooLargeError({
          filePath: sourceLabel,
          bytesRead: reader.offset,
          maxAllowedBytes: maxHeaderBytes,
          message: `GGUF header read exceeded limit ${maxHeaderBytes} bytes during tensor header parsing (CWE-770)`,
        })
      }

      const tensorName = reader.readString(version)
      const nDims = reader.readUint32()

      if (nDims > GGUF_LIMITS.MAX_TENSOR_NDIMS) {
        throw new GgufResourceLimitError({
          filePath: sourceLabel,
          resource: "tensor_dimensions",
          declaredCount: nDims,
          maxAllowed: GGUF_LIMITS.MAX_TENSOR_NDIMS,
          message: `Tensor '${tensorName}' has ${nDims} dimensions, exceeding limit ${GGUF_LIMITS.MAX_TENSOR_NDIMS}`,
        })
      }

      const dimensions: bigint[] = []
      for (let d = 0; d < nDims; d++) {
        dimensions.push(reader.readVersionedSize(version))
      }

      const tensorType = reader.readUint32()
      const offset = reader.readUint64()

      tensors.push({
        name: tensorName,
        nDimensions: nDims,
        dimensions,
        type: tensorType,
        offset,
      })
    }

    // 6. Parameter Count Physical Bomb Check (CWE-1284)
    const maxPhysicalParams = (effectiveFileSize * 8) / GGUF_LIMITS.MIN_BITS_PER_PARAM
    let totalParamCount = 0
    for (const tensor of tensors) {
      let tensorParams = 1
      for (const dim of tensor.dimensions) {
        const d = Number(dim)
        if (!Number.isFinite(d) || d < 0) {
          throw new GgufParameterBombError({
            filePath: sourceLabel,
            declaredParameters: totalParamCount,
            maxPhysicalParameters: maxPhysicalParams,
            message: `Tensor '${tensor.name}' contains invalid or non-finite dimension: ${dim}`,
          })
        }
        tensorParams *= d
        if (!Number.isFinite(tensorParams) || tensorParams > maxPhysicalParams) {
          throw new GgufParameterBombError({
            filePath: sourceLabel,
            declaredParameters: tensorParams,
            maxPhysicalParameters: maxPhysicalParams,
            message: `Tensor '${tensor.name}' parameter count exceeds physical capacity of file (CWE-1284)`,
          })
        }
      }
      totalParamCount += tensorParams
      if (!Number.isFinite(totalParamCount) || totalParamCount > maxPhysicalParams) {
        throw new GgufParameterBombError({
          filePath: sourceLabel,
          declaredParameters: totalParamCount,
          maxPhysicalParameters: maxPhysicalParams,
          message: `Declared tensor shapes indicate ${totalParamCount} parameters, which cannot physically fit in a ${effectiveFileSize}-byte file (max ${maxPhysicalParams} at ${GGUF_LIMITS.MIN_BITS_PER_PARAM} bit/param)`,
        })
      }
    }
  }

  const headerSizeBytes = reader.offset
  const fingerprintSlice = reader.rawBuffer.subarray(0, Math.min(4096, reader.totalBytes))
  const headerSha256 = createHash("sha256").update(fingerprintSlice).digest("hex")

  return {
    version,
    tensorCount,
    metadataKvCount,
    metadata,
    tensors,
    headerSizeBytes,
    headerSha256,
  }
}

/**
 * Parses GGUF container headers directly from an in-memory Uint8Array buffer.
 */
export function parseGgufBuffer(
  buffer: Uint8Array,
  options: ParseGgufOptions = {},
  sourceLabel: string = "in-memory.gguf",
  fileSizeBytes?: number,
): ParsedGgufHeader {
  const reader = new GgufBinaryReader(buffer, sourceLabel)
  return parseGgufReader(reader, options, sourceLabel, fileSizeBytes ?? buffer.byteLength)
}

/**
 * Parses GGUF container headers directly from a local filesystem path
 * using bounded chunked slice reads without loading model weights into memory.
 */
export function parseGgufFile(filePath: string, options: ParseGgufOptions = {}): ParsedGgufHeader {
  if (!existsSync(filePath)) {
    throw new GgufFileNotFoundError({
      filePath,
      message: `Model file not found on disk: ${filePath}`,
    })
  }

  let stats
  try {
    stats = statSync(filePath)
  } catch (e) {
    throw new GgufPermissionError({
      filePath,
      message: `Failed to inspect file permissions or stats: ${e instanceof Error ? e.message : String(e)}`,
    })
  }

  if (!stats.isFile()) {
    throw new GgufFileNotFoundError({
      filePath,
      message: `Path is not a regular file: ${filePath}`,
    })
  }

  const fileSizeBytes = stats.size
  if (fileSizeBytes < GGUF_LIMITS.MIN_FILE_SIZE_BYTES) {
    throw new GgufTruncatedFileError({
      filePath,
      expectedBytes: GGUF_LIMITS.MIN_FILE_SIZE_BYTES,
      actualBytes: fileSizeBytes,
      message: `File is smaller than the minimum GGUF header (${fileSizeBytes} < ${GGUF_LIMITS.MIN_FILE_SIZE_BYTES} bytes)`,
    })
  }

  const maxHeaderBytes = options.maxHeaderBytes ?? GGUF_LIMITS.MAX_HEADER_BYTES
  const initialChunkSize = Math.min(GGUF_LIMITS.CHUNK_READ_SIZE, fileSizeBytes)

  let fd: number
  try {
    fd = openSync(filePath, "r")
  } catch (e) {
    throw new GgufPermissionError({
      filePath,
      message: `Failed to open file for reading: ${e instanceof Error ? e.message : String(e)}`,
    })
  }

  let buffer = new Uint8Array(initialChunkSize)
  let bytesRead = 0

  try {
    bytesRead = readSync(fd, buffer, 0, initialChunkSize, 0)
    if (bytesRead < initialChunkSize) {
      buffer = buffer.subarray(0, bytesRead)
    }

    const reader = new GgufBinaryReader(buffer, filePath, (neededBytes: number) => {
      if (neededBytes > maxHeaderBytes) {
        throw new GgufHeaderTooLargeError({
          filePath,
          bytesRead: neededBytes,
          maxAllowedBytes: maxHeaderBytes,
          message: `GGUF header exceeds maximum allowed limit ${maxHeaderBytes} bytes (CWE-770)`,
        })
      }

      const currentLength = buffer.byteLength
      const targetLength = Math.min(Math.max(neededBytes, currentLength + GGUF_LIMITS.CHUNK_READ_SIZE), fileSizeBytes)
      const readLength = targetLength - currentLength

      if (readLength <= 0) return

      const expandedBuffer = new Uint8Array(targetLength)
      expandedBuffer.set(buffer)

      const newlyRead = readSync(fd, expandedBuffer, currentLength, readLength, currentLength)
      if (newlyRead < readLength) {
        buffer = expandedBuffer.subarray(0, currentLength + newlyRead)
      } else {
        buffer = expandedBuffer
      }
      reader.updateBuffer(buffer)
    })

    return parseGgufReader(reader, options, filePath, fileSizeBytes)
  } finally {
    try {
      closeSync(fd)
    } catch {
      // Ignored
    }
  }
}
