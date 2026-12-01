import path from "node:path"
import {
  type ParsedGgufHeader,
  type NormalizedGgufMetadata,
  type ValueSource,
  type ParameterCountSource,
} from "./types.js"
import { ARCHITECTURE_DISPLAY_NAMES, FILE_QUANTIZATION_NAME_MAP } from "./constants.js"
import { detectCapabilities } from "./capabilities.js"

export interface NormalizeOptions {
  fileName?: string
  canonicalPath?: string
  fileSizeBytes?: number
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const val = bytes / Math.pow(1024, i)
  return `${val.toFixed(i === 0 ? 0 : 2)} ${units[i]}`
}

function formatParameterCount(params: number): string {
  if (params <= 0) return "Unknown"
  if (params >= 1e9) {
    const b = params / 1e9
    return b >= 10 ? `${b.toFixed(1)}B` : `${b.toFixed(1)}B`
  }
  if (params >= 1e6) {
    return `${(params / 1e6).toFixed(1)}M`
  }
  return `${params.toLocaleString()}`
}

export function normalizeGgufMetadata(
  parsed: ParsedGgufHeader,
  options: NormalizeOptions = {},
): NormalizedGgufMetadata {
  const metadata = parsed.metadata
  const warnings: string[] = []

  const getString = (key: string): string | undefined => {
    const val = metadata.get(key)
    return typeof val === "string" ? val : undefined
  }

  const getNumber = (key: string): number | undefined => {
    const val = metadata.get(key)
    if (typeof val === "number") return val
    if (typeof val === "bigint") return Number(val)
    return undefined
  }

  const getBigInt = (key: string): bigint | undefined => {
    const val = metadata.get(key)
    if (typeof val === "bigint") return val
    if (typeof val === "number") return BigInt(val)
    return undefined
  }

  // 1. Architecture
  let rawArch = getString("general.architecture")
  let archSource: ValueSource = "exact"
  const fileName = options.fileName ?? (options.canonicalPath ? path.basename(options.canonicalPath) : "")

  if (!rawArch) {
    // Attempt filename heuristic fallback
    const lowerName = fileName.toLowerCase()
    if (lowerName.includes("qwen")) rawArch = "qwen2"
    else if (lowerName.includes("llama")) rawArch = "llama"
    else if (lowerName.includes("deepseek")) rawArch = "deepseek2"
    else if (lowerName.includes("mistral") || lowerName.includes("mixtral")) rawArch = "mistral"
    else if (lowerName.includes("gemma")) rawArch = "gemma2"
    else if (lowerName.includes("phi")) rawArch = "phi3"
    else if (lowerName.includes("starcoder")) rawArch = "starcoder2"

    if (rawArch) {
      archSource = "derived"
      warnings.push(`Architecture metadata missing; inferred '${rawArch}' from filename`)
    } else {
      rawArch = "unknown"
      archSource = "unknown"
      warnings.push("Architecture metadata missing and could not be inferred")
    }
  }

  const archKey = rawArch.toLowerCase()
  const displayArch = ARCHITECTURE_DISPLAY_NAMES[archKey] ?? rawArch.toUpperCase()

  // 2. Model Name
  let modelName = getString("general.name")
  let nameSource: ValueSource = "exact"
  if (!modelName) {
    if (fileName) {
      modelName = fileName.replace(/\.gguf$/i, "").replace(/[._-](q[0-9]_[a-z0-9_]+|f16|f32|bf16)/i, "")
      nameSource = "derived"
    } else {
      modelName = displayArch
      nameSource = "unknown"
    }
  }

  // 3. Parameter Count
  let paramNumber = 0
  let paramSource: ParameterCountSource = "unknown"

  const explicitParamCount = getBigInt("general.parameter_count")
  if (explicitParamCount && explicitParamCount > 0n) {
    paramNumber = Number(explicitParamCount)
    paramSource = "exact_metadata"
  } else if (parsed.tensors && parsed.tensors.length > 0) {
    // Calculate from tensor dimensions
    let calculated = 0
    for (const tensor of parsed.tensors) {
      let tensorParams = 1
      for (const d of tensor.dimensions) {
        tensorParams *= Number(d)
      }
      calculated += tensorParams
    }
    if (calculated > 0) {
      paramNumber = calculated
      paramSource = "tensor_shape_calculated"
    }
  }

  if (paramNumber === 0 && fileName) {
    // Filename heuristic (e.g. 7B, 14B, 70B, 1.5B, 350M)
    const match = fileName.match(/[._-]([0-9]+(?:\.[0-9]+)?)[bB](?:[._-]|$)/)
    if (match && match[1]) {
      paramNumber = parseFloat(match[1]) * 1e9
      paramSource = "filename_heuristic"
      warnings.push(`Parameter count estimated from filename (${match[1].toUpperCase()}B)`)
    } else {
      const matchM = fileName.match(/[._-]([0-9]+(?:\.[0-9]+)?)[mM](?:[._-]|$)/)
      if (matchM && matchM[1]) {
        paramNumber = parseFloat(matchM[1]) * 1e6
        paramSource = "filename_heuristic"
        warnings.push(`Parameter count estimated from filename (${matchM[1].toUpperCase()}M)`)
      }
    }
  }

  const formattedParams = formatParameterCount(paramNumber)

  // 4. Quantization
  let quantTag = "Unknown"
  let quantTypeId: number | undefined
  let quantSource: ValueSource = "unknown"

  const fileType = getNumber("general.file_type")
  if (fileType !== undefined && FILE_QUANTIZATION_NAME_MAP[fileType]) {
    quantTag = FILE_QUANTIZATION_NAME_MAP[fileType]
    quantTypeId = fileType
    quantSource = "exact"
  } else if (fileName) {
    const quantMatch = fileName.match(/[._-](Q[0-9]_[A-Z0-9_]+|IQ[0-9]_[A-Z0-9_]+|F16|F32|BF16)/i)
    if (quantMatch && quantMatch[1]) {
      quantTag = quantMatch[1].toUpperCase()
      quantSource = "derived"
    }
  }

  // 5. Context Window
  let nativeContext =
    getNumber(`${rawArch}.context_length`) ??
    getNumber("general.context_length") ??
    getNumber("llama.context_length") ??
    getNumber("qwen2.context_length")

  let contextSource: ValueSource = "exact"
  if (!nativeContext || nativeContext <= 0) {
    nativeContext = 4096
    contextSource = "estimated"
    warnings.push("Context length metadata missing; default of 4,096 tokens assumed")
  }

  const recommendedLimit = Math.min(nativeContext, 32768)

  // 6. Architecture details
  const blockCount = getNumber(`${rawArch}.block_count`) ?? getNumber("llama.block_count")
  const embeddingLength = getNumber(`${rawArch}.embedding_length`) ?? getNumber("llama.embedding_length")
  const feedForwardLength = getNumber(`${rawArch}.feed_forward_length`)
  const headCount = getNumber(`${rawArch}.attention.head_count`)
  const headCountKv = getNumber(`${rawArch}.attention.head_count_kv`)
  const ropeFreqBase = getNumber(`${rawArch}.rope.freq_base`)

  // 7. Tokenizer details
  const tokenizerModel = getString("tokenizer.ggml.model")
  const chatTemplate = getString("tokenizer.chat_template")
  const bosTokenId = getNumber("tokenizer.ggml.bos_token_id")
  const eosTokenId = getNumber("tokenizer.ggml.eos_token_id")
  const hasChatTemplate = Boolean(chatTemplate && chatTemplate.trim().length > 0)

  // 8. General file metadata
  const fileSizeBytes = options.fileSizeBytes ?? 0
  const author = getString("general.author")
  const description = getString("general.description")
  const license = getString("general.license")

  const partialNormalized: Omit<NormalizedGgufMetadata, "capabilities"> = {
    architecture: {
      raw: rawArch,
      display: displayArch,
      source: archSource,
    },
    name: {
      value: modelName,
      source: nameSource,
    },
    parameterCount: {
      approximateNumber: paramNumber,
      formatted: formattedParams,
      source: paramSource,
    },
    quantization: {
      tag: quantTag,
      typeId: quantTypeId,
      source: quantSource,
    },
    contextLength: {
      native: nativeContext,
      recommendedLimit,
      source: contextSource,
    },
    architectureDetails: {
      blockCount,
      embeddingLength,
      feedForwardLength,
      headCount,
      headCountKv,
      ropeFreqBase,
    },
    tokenizer: {
      model: tokenizerModel,
      chatTemplate,
      bosTokenId,
      eosTokenId,
      hasChatTemplate,
    },
    general: {
      fileSizeBytes,
      fileSizeBytesFormatted: formatBytes(fileSizeBytes),
      author,
      description,
      license,
      tensorCount: Number(parsed.tensorCount),
      kvEntriesCount: Number(parsed.metadataKvCount),
      headerSizeBytes: parsed.headerSizeBytes,
      headerSha256: parsed.headerSha256,
    },
    warnings,
  }

  // 9. Detect Capabilities
  const capabilities = detectCapabilities(
    partialNormalized,
    metadata,
    options.canonicalPath ? path.dirname(options.canonicalPath) : "",
    parsed.tensors,
  )

  return {
    ...partialNormalized,
    capabilities,
  }
}
