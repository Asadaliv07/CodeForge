import type {
  DiscoveredModelDetail,
  DiscoveredModelSummary,
  DiscoverySearchQuery,
  DiscoverySearchResult,
  ModelSource,
} from "@opencode/schema/model-library"
import { HuggingFaceAdapter } from "./sources/huggingface.js"
import { OllamaLibraryAdapter } from "./sources/ollama.js"
import type { ModelDiscoverySource } from "./sources/types.js"

export class ModelDiscoveryService {
  private sources = new Map<ModelSource, ModelDiscoverySource>()

  constructor() {
    this.registerSource(new HuggingFaceAdapter())
    this.registerSource(new OllamaLibraryAdapter())
  }

  registerSource(source: ModelDiscoverySource) {
    this.sources.set(source.id, source)
  }

  getSource(id: ModelSource): ModelDiscoverySource | undefined {
    return this.sources.get(id)
  }

  listSources(): Array<{ id: ModelSource; name: string; description: string }> {
    return Array.from(this.sources.values()).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
    }))
  }

  async search(query: DiscoverySearchQuery, signal?: AbortSignal): Promise<DiscoverySearchResult> {
    const targetSource = query.source ?? "all"

    if (targetSource !== "all" && this.sources.has(targetSource as ModelSource)) {
      const source = this.sources.get(targetSource as ModelSource)!
      const raw = await source.search(query, signal)
      return this.applyPostFilters(raw, query)
    }

    // Query all sources in parallel
    const promises = Array.from(this.sources.values()).map((s) =>
      s.search({ ...query, limit: 50, offset: 0 }, signal).catch(() => ({
        models: [],
        total: 0,
        offset: 0,
        limit: 50,
        source: s.id,
      })),
    )

    const results = await Promise.all(promises)
    const combinedModels: DiscoveredModelSummary[] = []
    for (const res of results) {
      combinedModels.push(...res.models)
    }

    const filteredResult: DiscoverySearchResult = {
      models: combinedModels,
      total: combinedModels.length,
      offset: 0,
      limit: combinedModels.length,
      source: "all",
    }

    return this.applyPostFilters(filteredResult, query)
  }

  async getModel(sourceId: ModelSource, modelId: string, signal?: AbortSignal): Promise<DiscoveredModelDetail | null> {
    const source = this.sources.get(sourceId)
    if (!source) {
      // Fallback search across all sources
      for (const s of this.sources.values()) {
        const detail = await s.getModel(modelId, signal).catch(() => null)
        if (detail) return detail
      }
      return null
    }

    return source.getModel(modelId, signal)
  }

  private applyPostFilters(result: DiscoverySearchResult, query: DiscoverySearchQuery): DiscoverySearchResult {
    let models = [...result.models]

    // Parameter size filter
    if (query.parameterSize && query.parameterSize !== "all") {
      models = models.filter((m) => {
        const num = parseFloat(m.parameterCount.replace(/[^0-9.]/g, ""))
        if (isNaN(num)) return true
        if (query.parameterSize === "small") return num < 4
        if (query.parameterSize === "medium") return num >= 4 && num <= 9
        if (query.parameterSize === "large") return num > 9 && num <= 34
        if (query.parameterSize === "xlarge") return num > 34
        return true
      })
    }

    // Capability filters
    if (query.toolCalling) {
      models = models.filter((m) => m.capabilities.tools)
    }
    if (query.vision) {
      models = models.filter((m) => m.capabilities.vision)
    }
    if (query.reasoning) {
      models = models.filter((m) => m.capabilities.reasoning)
    }

    // License filter
    if (query.license) {
      const lic = query.license.toLowerCase()
      models = models.filter((m) => m.license.toLowerCase().includes(lic))
    }

    // Sorting (default to descending popularity/downloads if not specified)
    if (query.sort === "popularity" || query.sort === "downloads" || !query.sort) {
      models.sort((a, b) => (query.order === "asc" ? a.downloads - b.downloads : b.downloads - a.downloads))
    } else if (query.sort === "recently_updated") {
      models.sort((a, b) => (query.order === "asc" ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt))
    }

    const limit = query.limit ?? 20
    const offset = query.offset ?? 0
    const paginated = models.slice(offset, offset + limit)

    return {
      models: paginated,
      total: models.length,
      offset,
      limit,
      source: result.source,
    }
  }
}
