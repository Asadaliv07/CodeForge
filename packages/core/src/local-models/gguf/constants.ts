import { type GgufVersion } from "./types.js"

export const GGUF_MAGIC_BYTES = new Uint8Array([0x47, 0x47, 0x55, 0x46])
export const GGUF_MAGIC_STRING = "GGUF"

export const SUPPORTED_GGUF_VERSIONS: readonly GgufVersion[] = [1, 2, 3]

/**
 * Defensive resource boundaries designed to prevent Denial of Service (CWE-770),
 * stack overflows (CWE-674), and parameter bombs (CWE-1284).
 */
export const GGUF_LIMITS = {
  /** Maximum bytes to read for GGUF metadata & tensor headers (64 MB) */
  MAX_HEADER_BYTES: 64 * 1024 * 1024,
  /** Maximum metadata key/value pairs to parse (10,000) */
  MAX_METADATA_ENTRIES: 10_000,
  /** Maximum byte length for a single string (10 MB, allows huge Jinja2 chat templates) */
  MAX_STRING_BYTES: 10 * 1024 * 1024,
  /** Maximum elements in any single metadata array (1,000,000, e.g. tokenizer vocabularies) */
  MAX_ARRAY_ELEMENTS: 1_000_000,
  /** Maximum number of tensor headers to parse (10,000,000) */
  MAX_TENSOR_COUNT: 10_000_000,
  /** Maximum recursion depth for nested arrays (4 levels) */
  MAX_ARRAY_RECURSION_DEPTH: 4,
  /** Maximum number of tensor dimensions (8) */
  MAX_TENSOR_NDIMS: 8,
  /** Maximum parse timeout in milliseconds (5,000 ms) */
  MAX_PARSE_TIMEOUT_MS: 5_000,
  /** Minimum file size for a valid GGUF container (16 bytes for v1, 24 bytes for v2/v3) */
  MIN_FILE_SIZE_BYTES: 16,
  /**
   * Smallest theoretical bits per parameter any quantization achieves.
   * Used to check declared parameter counts against physical file size (CWE-1284).
   */
  MIN_BITS_PER_PARAM: 1.0,
  /** Standard chunk size for reading file slices (2 MB) */
  CHUNK_READ_SIZE: 2 * 1024 * 1024,
} as const

/**
 * Mapping of GGUF `general.file_type` integer enum to standardized quantization tags.
 * Corresponds to GGMLFileQuantizationType from llama.cpp / gguf specification.
 */
export const FILE_QUANTIZATION_NAME_MAP: Readonly<Record<number, string>> = {
  0: "F32",
  1: "F16",
  2: "Q4_0",
  3: "Q4_1",
  4: "Q4_1_SOME_F16",
  5: "Q4_2",
  6: "Q4_3",
  7: "Q8_0",
  8: "Q5_0",
  9: "Q5_1",
  10: "Q2_K",
  11: "Q3_K_S",
  12: "Q3_K_M",
  13: "Q3_K_L",
  14: "Q4_K_S",
  15: "Q4_K_M",
  16: "Q5_K_S",
  17: "Q5_K_M",
  18: "Q6_K",
  19: "IQ2_XXS",
  20: "IQ2_XS",
  21: "Q2_K_S",
  22: "IQ3_XS",
  23: "IQ3_XXS",
  24: "IQ1_S",
  25: "IQ4_NL",
  26: "IQ3_S",
  27: "IQ3_M",
  28: "IQ2_S",
  29: "IQ2_M",
  30: "IQ4_XS",
  31: "IQ1_M",
  32: "BF16",
  33: "Q4_0_4_4",
  34: "Q4_0_4_8",
  35: "Q4_0_8_8",
  36: "TQ1_0",
  37: "TQ2_0",
}

export const ARCHITECTURE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  qwen2: "Qwen 2 / 2.5",
  "qwen2.5": "Qwen 2.5",
  llama: "Llama 3 / 3.1 / 3.2",
  deepseek2: "DeepSeek V2 / R1",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  mixtral: "Mixtral (MoE)",
  gemma: "Gemma",
  gemma2: "Gemma 2",
  phi3: "Phi-3 / Phi-3.5",
  phi2: "Phi-2",
  starcoder2: "StarCoder 2",
  "command-r": "Command-R",
  cohere: "Cohere",
  granite: "IBM Granite",
  internlm2: "InternLM 2",
  stablelm: "StableLM",
  dbrx: "DBRX",
  bert: "BERT (Embeddings)",
  nomic_bert: "Nomic BERT (Embeddings)",
  whisper: "Whisper (Audio)",
}
