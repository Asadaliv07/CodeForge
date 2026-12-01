import { existsSync, readdirSync } from "node:fs"
import {
  type CapabilityExplanation,
  type ModelCapabilities,
  type NormalizedGgufMetadata,
  type GgufTensorInfo,
  type RawGgufValue,
} from "./types.js"

export function detectCapabilities(
  normalized: Omit<NormalizedGgufMetadata, "capabilities">,
  _rawMetadata: Map<string, RawGgufValue>,
  modelDirectory?: string,
  tensors?: GgufTensorInfo[],
): ModelCapabilities {
  const arch = normalized.architecture.raw.toLowerCase()
  const template = normalized.tokenizer.chatTemplate ?? ""
  const modelName = normalized.name.value.toLowerCase()
  const paramNumber = normalized.parameterCount.approximateNumber

  // 1. Text Generation
  const isSpecializedNonText = arch === "whisper" || arch === "bert" || arch === "nomic_bert"

  const textGen = isSpecializedNonText
    ? {
        status: "unsupported" as const,
        reason: `Specialized ${normalized.architecture.display} architecture does not support autoregressive text generation`,
      }
    : {
        status: "detected" as const,
        reason: "Standard autoregressive decoder architecture",
      }

  // 2. Tool Calling (Strict anti-hallucination policy)
  let toolCalling: CapabilityExplanation = {
    status: "unsupported",
    reason: "No tool calling markers or formatting specifications found in chat template",
  }

  const explicitToolMarkers = [
    "<tool_call>",
    "[TOOL_CALLS]",
    "<|tool_calls|>",
    "<|action_start|>",
    "format_tool_calls",
    '"tool_calls":',
    '"name": "tool_call"',
  ]

  const hasExplicitTemplateMarker = explicitToolMarkers.some((marker) => template.includes(marker))

  if (hasExplicitTemplateMarker) {
    toolCalling = {
      status: "detected",
      reason: "Explicit function-calling delimiters and schema formatting rules detected in Jinja2 chat template",
    }
  } else if (
    (modelName.includes("qwen2.5-coder") ||
      modelName.includes("hermes-3") ||
      modelName.includes("command-r") ||
      modelName.includes("functioncall")) &&
    paramNumber >= 6.5e9
  ) {
    toolCalling = {
      status: "likely",
      reason:
        "Model family is trained for tool calling, but template lacks structural markers. Single-turn function execution may work with appropriate prompts.",
    }
  }

  // 3. Vision / Multimodal
  let vision: CapabilityExplanation = {
    status: "unsupported",
    reason: "No vision encoder tensors or companion multimodal projector found",
  }

  let hasEmbeddedVisionTensors = false
  if (tensors && tensors.length > 0) {
    hasEmbeddedVisionTensors = tensors.some(
      (t) =>
        t.name.startsWith("v.patch_embd.") ||
        t.name.startsWith("vision_tower.") ||
        t.name.startsWith("mm.") ||
        t.name.includes("image_newline"),
    )
  }

  let hasCompanionMmproj = false
  if (modelDirectory && existsSync(modelDirectory)) {
    try {
      const files = readdirSync(modelDirectory)
      hasCompanionMmproj = files.some((f) => f.toLowerCase().includes("mmproj") && f.toLowerCase().endsWith(".gguf"))
    } catch {
      // Ignored
    }
  }

  if (hasEmbeddedVisionTensors) {
    vision = {
      status: "detected",
      reason: "Embedded vision encoder tensors detected in model container",
    }
  } else if (hasCompanionMmproj) {
    vision = {
      status: "likely",
      reason:
        "Companion multimodal projector file (mmproj.gguf) located in model directory. Requires projector loading for vision features.",
    }
  }

  // 4. Reasoning / Thinking
  let reasoning: CapabilityExplanation = {
    status: "unsupported",
    reason: "No reasoning delimiters or chain-of-thought prompt markers found",
  }

  const hasReasoningTags =
    template.includes("<think>") ||
    template.includes("</think>") ||
    modelName.includes("deepseek-r1") ||
    modelName.includes("qwq")

  if (hasReasoningTags) {
    reasoning = {
      status: "detected",
      reason: "Chain-of-thought reasoning delimiters (<think>) detected in chat template",
    }
  }

  // 5. Audio
  const isAudio = arch === "whisper" || modelName.includes("whisper")
  const audio = isAudio
    ? {
        status: "detected" as const,
        reason: "Audio transcription and speech model architecture detected",
      }
    : {
        status: "unsupported" as const,
        reason: "No audio processing components detected",
      }

  // 6. Embeddings
  const isEmbedding =
    arch === "bert" || arch === "nomic_bert" || modelName.includes("bge") || modelName.includes("nomic-embed")
  const embeddings = isEmbedding
    ? {
        status: "detected" as const,
        reason: "Specialized embedding architecture detected",
      }
    : {
        status: "unsupported" as const,
        reason: "Autoregressive generation model, not an embedding model",
      }

  return {
    textGeneration: textGen,
    toolCalling,
    vision,
    reasoning,
    audio,
    embeddings,
  }
}
