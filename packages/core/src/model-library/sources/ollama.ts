import type {
  DiscoveredModelDetail,
  DiscoveredModelSummary,
  DiscoverySearchQuery,
  DiscoverySearchResult,
} from "@opencode/schema/model-library"
import type { ModelDiscoverySource } from "./types.js"

export class OllamaLibraryAdapter implements ModelDiscoverySource {
  readonly id = "ollama" as const
  readonly name = "Ollama Library"
  readonly description = "Curated and popular models from the official Ollama Library"

  private models: DiscoveredModelSummary[] = [
    {
      id: "qwen2.5-coder",
      name: "Qwen 2.5 Coder",
      source: "ollama",
      publisher: "Alibaba / Qwen",
      description: "State-of-the-art open code model with exceptional code generation, reasoning, and tool use.",
      architecture: "qwen2",
      parameterCount: "7B",
      downloads: 450000,
      likes: 3800,
      variants: [
        {
          filename: "qwen2.5-coder:1.5b",
          quantization: "Q4_0",
          sizeBytes: 986_000_000,
          downloadUrl: "ollama:qwen2.5-coder:1.5b",
        },
        {
          filename: "qwen2.5-coder:7b",
          quantization: "Q4_K_M",
          sizeBytes: 4_700_000_000,
          downloadUrl: "ollama:qwen2.5-coder:7b",
        },
        {
          filename: "qwen2.5-coder:14b",
          quantization: "Q4_K_M",
          sizeBytes: 9_000_000_000,
          downloadUrl: "ollama:qwen2.5-coder:14b",
        },
        {
          filename: "qwen2.5-coder:32b",
          quantization: "Q4_K_M",
          sizeBytes: 20_000_000_000,
          downloadUrl: "ollama:qwen2.5-coder:32b",
        },
      ],
      tags: ["code", "qwen2", "tools", "reasoning"],
      capabilities: { tools: true, vision: false, reasoning: true },
      capabilityEvidence: {
        tools: "verified",
        vision: "unknown",
        reasoning: "publisher-reported",
      },
      license: "apache-2.0",
      updatedAt: Date.now() - 86400000 * 3,
    },
    {
      id: "llama3.2",
      name: "Llama 3.2",
      source: "ollama",
      publisher: "Meta",
      description: "Meta's lightweight multilingual models optimized for edge devices and fast reasoning.",
      architecture: "llama",
      parameterCount: "3B",
      downloads: 620000,
      likes: 4200,
      variants: [
        {
          filename: "llama3.2:1b",
          quantization: "Q4_K_M",
          sizeBytes: 1_300_000_000,
          downloadUrl: "ollama:llama3.2:1b",
        },
        {
          filename: "llama3.2:3b",
          quantization: "Q4_K_M",
          sizeBytes: 2_000_000_000,
          downloadUrl: "ollama:llama3.2:3b",
        },
      ],
      tags: ["general", "llama", "meta", "fast"],
      capabilities: { tools: true, vision: false, reasoning: false },
      capabilityEvidence: {
        tools: "publisher-reported",
        vision: "unknown",
        reasoning: "inferred",
      },
      license: "llama-3.2",
      updatedAt: Date.now() - 86400000 * 7,
    },
    {
      id: "deepseek-r1",
      name: "DeepSeek R1",
      source: "ollama",
      publisher: "DeepSeek",
      description: "First-generation reasoning model with distilled variants across Qwen and Llama architectures.",
      architecture: "deepseek2",
      parameterCount: "7B",
      downloads: 890000,
      likes: 7100,
      variants: [
        {
          filename: "deepseek-r1:1.5b",
          quantization: "Q4_K_M",
          sizeBytes: 1_100_000_000,
          downloadUrl: "ollama:deepseek-r1:1.5b",
        },
        {
          filename: "deepseek-r1:7b",
          quantization: "Q4_K_M",
          sizeBytes: 4_700_000_000,
          downloadUrl: "ollama:deepseek-r1:7b",
        },
        {
          filename: "deepseek-r1:14b",
          quantization: "Q4_K_M",
          sizeBytes: 9_000_000_000,
          downloadUrl: "ollama:deepseek-r1:14b",
        },
      ],
      tags: ["reasoning", "math", "code", "r1"],
      capabilities: { tools: true, vision: false, reasoning: true },
      capabilityEvidence: {
        tools: "inferred",
        vision: "unknown",
        reasoning: "verified",
      },
      license: "mit",
      updatedAt: Date.now() - 86400000 * 2,
    },
    {
      id: "mistral",
      name: "Mistral",
      source: "ollama",
      publisher: "Mistral AI",
      description: "High performance 7B generalist model built for efficiency and fast completions.",
      architecture: "mistral",
      parameterCount: "7B",
      downloads: 510000,
      likes: 3100,
      variants: [
        {
          filename: "mistral:7b",
          quantization: "Q4_0",
          sizeBytes: 4_100_000_000,
          downloadUrl: "ollama:mistral:7b",
        },
      ],
      tags: ["general", "mistral", "multilingual"],
      capabilities: { tools: true, vision: false, reasoning: false },
      capabilityEvidence: {
        tools: "publisher-reported",
        vision: "unknown",
        reasoning: "inferred",
      },
      license: "apache-2.0",
      updatedAt: Date.now() - 86400000 * 14,
    },
    {
      id: "llava",
      name: "LLaVA",
      source: "ollama",
      publisher: "Community",
      description: "Large Language and Vision Assistant connecting CLIP vision encoder with language models.",
      architecture: "llama",
      parameterCount: "7B",
      downloads: 320000,
      likes: 2100,
      variants: [
        {
          filename: "llava:7b",
          quantization: "Q4_0",
          sizeBytes: 4_500_000_000,
          downloadUrl: "ollama:llava:7b",
        },
      ],
      tags: ["vision", "multimodal", "llama"],
      capabilities: { tools: false, vision: true, reasoning: false },
      capabilityEvidence: {
        tools: "unknown",
        vision: "publisher-reported",
        reasoning: "unknown",
      },
      license: "apache-2.0",
      updatedAt: Date.now() - 86400000 * 30,
    },
  ]

  async search(query: DiscoverySearchQuery, _signal?: AbortSignal): Promise<DiscoverySearchResult> {
    const limit = query.limit ?? 20
    const offset = query.offset ?? 0
    const searchTerm = (query.query ?? "").trim().toLowerCase()

    let filtered = this.models.filter((m) => {
      if (!searchTerm) return true
      return (
        m.name.toLowerCase().includes(searchTerm) ||
        m.id.toLowerCase().includes(searchTerm) ||
        m.publisher.toLowerCase().includes(searchTerm) ||
        m.description.toLowerCase().includes(searchTerm) ||
        m.tags.some((t) => t.toLowerCase().includes(searchTerm))
      )
    })

    if (query.sort === "downloads") {
      filtered = filtered.sort((a, b) =>
        query.order === "asc" ? a.downloads - b.downloads : b.downloads - a.downloads,
      )
    } else if (query.sort === "popularity") {
      filtered = filtered.sort((a, b) => (query.order === "asc" ? a.likes - b.likes : b.likes - a.likes))
    }

    const paginated = filtered.slice(offset, offset + limit)

    return {
      models: paginated,
      total: filtered.length,
      offset,
      limit,
      source: "ollama",
    }
  }

  async getModel(id: string, _signal?: AbortSignal): Promise<DiscoveredModelDetail | null> {
    const found = this.models.find((m) => m.id === id || id.endsWith(m.id))
    if (!found) return null

    return {
      summary: found,
      repositoryUrl: `https://ollama.com/library/${found.id}`,
      contextLength: 32768,
      fullDescription: `${found.description}\n\nAvailable directly through Ollama CLI and OpenForge's integrated Ollama provider. Run \`ollama pull ${found.id}\` to download into your local Ollama daemon.`,
      readme: undefined,
      compatibility: {
        nativeGguf: false, // Managed by Ollama daemon, not direct GGUF file
        ollama: true,
        lmStudio: false,
        genericOpenAi: false,
      },
      supportedModalities: found.capabilities.vision ? ["text", "vision"] : ["text"],
    }
  }
}
