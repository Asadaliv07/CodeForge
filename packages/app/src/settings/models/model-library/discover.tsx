import {
  type Component,
  createSignal,
  For,
  onMount,
  Show,
} from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Button } from "@opencode/ui/button"
import { EmptyState } from "@opencode/ui/illustration"
import { BrandLoader } from "@opencode/ui/logo"
import { useServerSDK } from "@/runtime/server/client"
import { ModelCard } from "./model-card"
import { ModelDetailModal } from "./model-detail-modal"
import type {
  DiscoveredModelSummary,
  DiscoverySearchQuery,
  ModelSource,
} from "@opencode/schema/model-library"

export interface DiscoverProps {
  onDownloadStarted?: () => void
}

export const DiscoverView: Component<DiscoverProps> = (props) => {
  const serverSdk = useServerSDK()

  const [models, setModels] = createSignal<DiscoveredModelSummary[]>([])
  const [loading, setLoading] = createSignal(true)
  const [error, setError] = createSignal<string | null>(null)

  // Filters & State
  const [searchQuery, setSearchQuery] = createSignal("")
  const [selectedSource, setSelectedSource] = createSignal<ModelSource | "all">("all")
  const [parameterSize, setParameterSize] = createSignal<"all" | "small" | "medium" | "large" | "xlarge">("all")
  const [toolCallingOnly, setToolCallingOnly] = createSignal(false)
  const [visionOnly, setVisionOnly] = createSignal(false)
  const [reasoningOnly, setReasoningOnly] = createSignal(false)
  const [sortField, setSortField] = createSignal<"popularity" | "downloads" | "recently_updated">("popularity")

  // Modal State
  const [activeModel, setActiveModel] = createSignal<DiscoveredModelSummary | null>(null)

  let searchTimeout: any

  const fetchModels = async () => {
    setLoading(true)
    setError(null)

    const queryInput: DiscoverySearchQuery = {
      query: searchQuery().trim() || undefined,
      source: selectedSource(),
      parameterSize: parameterSize(),
      toolCalling: toolCallingOnly() || undefined,
      vision: visionOnly() || undefined,
      reasoning: reasoningOnly() || undefined,
      sort: sortField(),
      order: "desc",
      limit: 30,
      offset: 0,
    }

    try {
      const result = await serverSdk.api.modelLibrary.search(queryInput)
      setModels([...result.models])
    } catch (err: any) {
      setError(err?.message ?? "Failed to search model registry.")
    } finally {
      setLoading(false)
    }
  }

  onMount(() => {
    void fetchModels()
  })

  const handleSearchInput = (val: string) => {
    setSearchQuery(val)
    clearTimeout(searchTimeout)
    searchTimeout = setTimeout(() => {
      void fetchModels()
    }, 350)
  }

  return (
    <div class="space-y-4">
      {/* Search Bar & Source Selector */}
      <div class="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div class="relative flex-1">
          <Icon
            name="magnifying-glass"
            class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-v2-text-text-muted"
          />
          <input
            type="text"
            aria-label="Search models"
            value={searchQuery()}
            onInput={(e) => handleSearchInput(e.currentTarget.value)}
            placeholder="Search models by name, publisher, or architecture (e.g. Qwen, Llama, R1)..."
            class="w-full pl-9 pr-4 py-2 text-[13px] rounded-lg bg-v2-background-bg-layer-01 border border-v2-border-border-base focus:border-v2-border-border-accent focus:outline-none text-v2-text-text-base placeholder:text-v2-text-text-muted transition-colors"
          />
        </div>

        {/* Source Switcher */}
        <div class="flex items-center p-1 rounded-lg bg-v2-background-bg-layer-01 border border-v2-border-border-base shrink-0">
          <button
            type="button"
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              selectedSource() === "all"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setSelectedSource("all")
              void fetchModels()
            }}
          >
            All Registries
          </button>
          <button
            type="button"
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              selectedSource() === "huggingface"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setSelectedSource("huggingface")
              void fetchModels()
            }}
          >
            Hugging Face
          </button>
          <button
            type="button"
            class={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
              selectedSource() === "ollama"
                ? "bg-v2-background-bg-layer-02 text-v2-text-text-base shadow-sm font-semibold"
                : "text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setSelectedSource("ollama")
              void fetchModels()
            }}
          >
            Ollama Library
          </button>
        </div>
      </div>

      {/* Filter Chips Bar */}
      <div class="flex flex-wrap items-center justify-between gap-2 pt-1 pb-2 border-b border-v2-border-border-muted text-[11px]">
        {/* Parameter Size Chips */}
        <div class="flex items-center gap-1.5 overflow-x-auto py-1">
          <span class="text-v2-text-text-muted mr-1 font-medium">Size:</span>
          <For each={["all", "small", "medium", "large"] as const}>
            {(size) => (
              <button
                type="button"
                class={`px-2 py-0.5 rounded border transition-colors ${
                  parameterSize() === size
                    ? "bg-v2-background-bg-layer-02 border-v2-border-border-base text-v2-text-text-base font-semibold"
                    : "border-v2-border-border-muted text-v2-text-text-muted hover:text-v2-text-text-base hover:border-v2-border-border-base"
                }`}
                onClick={() => {
                  setParameterSize(size)
                  void fetchModels()
                }}
              >
                {size === "all" ? "All Sizes" : size === "small" ? "<4B" : size === "medium" ? "4B–9B" : "14B+"}
              </button>
            )}
          </For>
        </div>

        {/* Capability Toggles & Sort */}
        <div class="flex items-center gap-2">
          <button
            type="button"
            class={`px-2 py-0.5 rounded border transition-colors flex items-center gap-1 ${
              toolCallingOnly()
                ? "bg-v2-state-bg-info border-v2-state-border-info text-v2-state-fg-info font-semibold"
                : "border-v2-border-border-muted text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setToolCallingOnly(!toolCallingOnly())
              void fetchModels()
            }}
          >
            <Icon name="wrench" class="w-2.5 h-2.5" />
            Tools
          </button>

          <button
            type="button"
            class={`px-2 py-0.5 rounded border transition-colors flex items-center gap-1 ${
              visionOnly()
                ? "bg-v2-background-bg-accent-subtle border-v2-border-border-accent text-v2-text-text-accent font-semibold"
                : "border-v2-border-border-muted text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setVisionOnly(!visionOnly())
              void fetchModels()
            }}
          >
            <Icon name="eye" class="w-2.5 h-2.5" />
            Vision
          </button>

          <button
            type="button"
            class={`px-2 py-0.5 rounded border transition-colors flex items-center gap-1 ${
              reasoningOnly()
                ? "bg-v2-state-bg-warning border-v2-state-border-warning text-v2-state-fg-warning font-semibold"
                : "border-v2-border-border-muted text-v2-text-text-muted hover:text-v2-text-text-base"
            }`}
            onClick={() => {
              setReasoningOnly(!reasoningOnly())
              void fetchModels()
            }}
          >
            <Icon name="brain" class="w-2.5 h-2.5" />
            Reasoning
          </button>

          <select
            aria-label="Sort models by"
            value={sortField()}
            onChange={(e) => {
              setSortField(e.currentTarget.value as any)
              void fetchModels()
            }}
            class="px-2 py-0.5 rounded bg-v2-background-bg-layer-01 border border-v2-border-border-base text-[11px] text-v2-text-text-base focus:outline-none focus:border-v2-border-border-accent"
          >
            <option value="popularity">Most Popular</option>
            <option value="downloads">Most Downloads</option>
            <option value="recently_updated">Recently Updated</option>
          </select>
        </div>
      </div>

      {/* Models Grid View */}
      <Show when={loading()}>
        <div class="flex flex-col items-center justify-center py-16 gap-3 text-v2-text-text-muted">
          <BrandLoader size="large" label="Searching public model libraries" />
          <span class="text-[13px]">Searching public model libraries...</span>
        </div>
      </Show>

      <Show when={!loading() && error()}>
        <div class="p-6 text-center rounded-lg border border-v2-state-border-error bg-v2-state-bg-error text-v2-state-fg-error space-y-3">
          <p class="text-[13px]">{error()}</p>
          <Button variant="outline" class="text-[12px]" onClick={fetchModels}>
            Retry Search
          </Button>
        </div>
      </Show>

      <Show when={!loading() && !error()}>
        <Show
          when={models().length > 0}
          fallback={
            <div class="rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01">
              <EmptyState
                kind="search"
                title="No models found"
                description="No models matched your query and filters. Try clearing some filters or searching for standard families like Qwen, Llama, or Mistral."
              />
            </div>
          }
        >
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            <For each={models()}>
              {(model) => (
                <ModelCard
                  model={model}
                  onSelect={(m) => setActiveModel(m)}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>

      {/* Model Detail Modal */}
      <Show when={activeModel()}>
        <ModelDetailModal
          modelSummary={activeModel()!}
          onClose={() => setActiveModel(null)}
          onDownloadStarted={() => {
            props.onDownloadStarted?.()
          }}
        />
      </Show>
    </div>
  )
}
