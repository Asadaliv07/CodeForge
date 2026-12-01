export enum GgufValueType {
  UINT8 = 0,
  INT8 = 1,
  UINT16 = 2,
  INT16 = 3,
  UINT32 = 4,
  INT32 = 5,
  FLOAT32 = 6,
  BOOL = 7,
  STRING = 8,
  ARRAY = 9,
  UINT64 = 10,
  INT64 = 11,
  FLOAT64 = 12,
}

export type GgufVersion = 1 | 2 | 3

export enum GgufQuantizationType {
  F32 = 0,
  F16 = 1,
  Q4_0 = 2,
  Q4_1 = 3,
  Q5_0 = 6,
  Q5_1 = 7,
  Q8_0 = 8,
  Q8_1 = 9,
  Q2_K = 10,
  Q3_K = 11,
  Q4_K = 12,
  Q5_K = 13,
  Q6_K = 14,
  Q8_K = 15,
  IQ2_XXS = 16,
  IQ2_XS = 17,
  IQ3_XXS = 18,
  IQ1_S = 19,
  IQ4_NL = 20,
  IQ3_S = 21,
  IQ2_S = 22,
  IQ4_XS = 23,
  I8 = 24,
  I16 = 25,
  I32 = 26,
  I64 = 27,
  F64 = 28,
  IQ1_M = 29,
  BF16 = 30,
  Q4_0_4_4 = 31,
  Q4_0_4_8 = 32,
  Q4_0_8_8 = 33,
  TQ1_0 = 34,
  TQ2_0 = 35,
}

export type RawPrimitiveValue = string | number | bigint | boolean

export type RawGgufValue = RawPrimitiveValue | RawGgufValue[]

export interface GgufTensorInfo {
  name: string
  nDimensions: number
  dimensions: bigint[]
  type: number
  offset: bigint
}

export interface ParsedGgufHeader {
  version: GgufVersion
  tensorCount: bigint
  metadataKvCount: bigint
  metadata: Map<string, RawGgufValue>
  tensors?: GgufTensorInfo[]
  headerSizeBytes: number
  headerSha256: string
}

export type ValueSource = "exact" | "derived" | "estimated" | "unknown"

export type ParameterCountSource = "exact_metadata" | "tensor_shape_calculated" | "filename_heuristic" | "unknown"

export type CapabilityStatus = "detected" | "likely" | "unknown" | "unsupported"

export interface CapabilityExplanation {
  status: CapabilityStatus
  reason: string
}

export interface ModelCapabilities {
  textGeneration: CapabilityExplanation
  toolCalling: CapabilityExplanation
  vision: CapabilityExplanation
  reasoning: CapabilityExplanation
  audio: CapabilityExplanation
  embeddings: CapabilityExplanation
}

export interface NormalizedGgufMetadata {
  architecture: {
    raw: string
    display: string
    source: ValueSource
  }
  name: {
    value: string
    source: ValueSource
  }
  parameterCount: {
    approximateNumber: number
    formatted: string
    source: ParameterCountSource
  }
  quantization: {
    tag: string
    typeId?: number
    source: ValueSource
  }
  contextLength: {
    native: number
    recommendedLimit: number
    source: ValueSource
  }
  architectureDetails: {
    blockCount?: number
    embeddingLength?: number
    feedForwardLength?: number
    headCount?: number
    headCountKv?: number
    ropeFreqBase?: number
  }
  tokenizer: {
    model?: string
    chatTemplate?: string
    bosTokenId?: number
    eosTokenId?: number
    hasChatTemplate: boolean
  }
  general: {
    fileSizeBytes: number
    fileSizeBytesFormatted: string
    author?: string
    description?: string
    license?: string
    tensorCount: number
    kvEntriesCount: number
    headerSizeBytes: number
    headerSha256: string
  }
  capabilities: ModelCapabilities
  warnings: string[]
}

export interface ImportPreview {
  canonicalPath: string
  fileName: string
  fileSizeBytes: number
  fileSizeBytesFormatted: string
  headerSha256: string
  format: "gguf"
  version: GgufVersion
  suggestedName: string
  metadata: NormalizedGgufMetadata
  recommendedRuntimeSettings: {
    gpuLayers: number | "auto"
    customContextLimit: number
    temperature: number
    threads: number
  }
  isDuplicate: boolean
  existingModelId?: string
}
