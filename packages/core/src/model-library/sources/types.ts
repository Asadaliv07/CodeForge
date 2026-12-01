import type {
  DiscoveredModelDetail,
  DiscoverySearchQuery,
  DiscoverySearchResult,
  ModelSource,
} from "@opencode/schema/model-library"

export interface ModelDiscoverySource {
  readonly id: ModelSource
  readonly name: string
  readonly description: string

  search(query: DiscoverySearchQuery, signal?: AbortSignal): Promise<DiscoverySearchResult>
  getModel(id: string, signal?: AbortSignal): Promise<DiscoveredModelDetail | null>
}
