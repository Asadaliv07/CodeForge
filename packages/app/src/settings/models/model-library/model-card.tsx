import { type Component, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Button } from "@opencode/ui/button"
import type { DiscoveredModelSummary } from "@opencode/schema/model-library"

export interface ModelCardProps {
  model: DiscoveredModelSummary
  onSelect: (model: DiscoveredModelSummary) => void
  onQuickDownload?: (model: DiscoveredModelSummary) => void
}

export const ModelCard: Component<ModelCardProps> = (props) => {
  const formatDownloads = (num: number) => {
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`
    if (num >= 1_000) return `${(num / 1_000).toFixed(0)}k`
    return String(num)
  }

  const isOllama = () => props.model.source === "ollama"

  return (
    <div
      class="flex flex-col justify-between p-4 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 hover:border-v2-border-border-active transition-all cursor-pointer group shadow-sm hover:shadow"
      onClick={() => props.onSelect(props.model)}
    >
      <div>
        {/* Top Header: Source badge, Publisher, Likes / Downloads */}
        <div class="flex items-center justify-between mb-2">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded border ${
                isOllama()
                  ? "bg-v2-state-bg-warning text-v2-state-fg-warning border-v2-state-border-warning"
                  : "bg-v2-state-bg-info text-v2-state-fg-info border-v2-state-border-info"
              }`}
            >
              {isOllama() ? "Ollama" : "Hugging Face"}
            </span>
            <span class="text-[11px] text-v2-text-text-muted truncate">
              {props.model.publisher}
            </span>
          </div>

          <div class="flex items-center gap-2 text-[11px] text-v2-text-text-muted shrink-0">
            <Show when={props.model.downloads > 0}>
              <span class="flex items-center gap-0.5" title="Downloads">
                <Icon name="chevron-down" class="w-3 h-3 rotate-180 opacity-70" />
                {formatDownloads(props.model.downloads)}
              </span>
            </Show>
            <Show when={props.model.likes > 0}>
              <span class="flex items-center gap-0.5" title="Likes">
                <Icon name="star" class="w-3 h-3 text-v2-state-fg-warning opacity-80" />
                {props.model.likes}
              </span>
            </Show>
          </div>
        </div>

        {/* Model Title */}
        <h4 class="text-[14px] font-semibold text-v2-text-text-base line-clamp-1 group-hover:text-v2-text-text-accent transition-colors mb-1">
          {props.model.name}
        </h4>

        {/* Description */}
        <p class="text-[12px] text-v2-text-text-muted line-clamp-2 mb-3 leading-relaxed">
          {props.model.description}
        </p>

        {/* Architecture & Parameter badges */}
        <div class="flex flex-wrap items-center gap-1.5 mb-3">
          <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 text-[10px] text-v2-text-text-base border border-v2-border-border-muted font-mono">
            {props.model.parameterCount}
          </span>
          <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 text-[10px] text-v2-text-text-muted border border-v2-border-border-muted uppercase">
            {props.model.architecture}
          </span>
          <span class="px-1.5 py-0.5 rounded bg-v2-background-bg-layer-02 text-[10px] text-v2-text-text-muted border border-v2-border-border-muted">
            {props.model.license}
          </span>
        </div>
      </div>

      {/* Footer: Capabilities & Action Button */}
      <div class="pt-3 border-t border-v2-border-border-muted flex items-center justify-between mt-auto">
        <div class="flex items-center gap-1.5">
          <Show when={props.model.capabilities.tools}>
            <span
              class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-v2-state-bg-info text-v2-state-fg-info border border-v2-state-border-info"
              title={`Tool Calling: ${props.model.capabilityEvidence.tools}`}
            >
              <Icon name="wrench" class="w-2.5 h-2.5" />
              Tools
            </span>
          </Show>
          <Show when={props.model.capabilities.vision}>
            <span
              class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-v2-background-bg-accent-subtle text-v2-text-text-accent border border-v2-border-border-accent"
              title={`Vision: ${props.model.capabilityEvidence.vision}`}
            >
              <Icon name="eye" class="w-2.5 h-2.5" />
              Vision
            </span>
          </Show>
          <Show when={props.model.capabilities.reasoning}>
            <span
              class="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-v2-state-bg-warning text-v2-state-fg-warning border border-v2-state-border-warning"
              title={`Reasoning: ${props.model.capabilityEvidence.reasoning}`}
            >
              <Icon name="brain" class="w-2.5 h-2.5" />
              Reasoning
            </span>
          </Show>
        </div>

        <Button
          variant="outline"
          class="text-[11px] h-7 px-2.5"
          onClick={(e: MouseEvent) => {
            e.stopPropagation()
            props.onSelect(props.model)
          }}
        >
          {isOllama() ? "Pull Model" : "View Variants"}
        </Button>
      </div>
    </div>
  )
}
