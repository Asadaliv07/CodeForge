import { type Component, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"

export interface CapabilityBadgeProps {
  type: "tools" | "vision" | "reasoning" | "audio" | "embeddings"
  status: "detected" | "likely" | "unknown" | "unsupported"
  reason?: string
}

export const CapabilityBadge: Component<CapabilityBadgeProps> = (props) => {
  const isDetected = () => props.status === "detected"
  const isLikely = () => props.status === "likely"
  const isSupported = () => isDetected() || isLikely()

  const labels = {
    tools: "Tools",
    vision: "Vision",
    reasoning: "Reasoning",
    audio: "Audio",
    embeddings: "Embeddings",
  }

  const colorClasses = () => {
    if (!isSupported()) {
      return "bg-v2-background-bg-layer-01 text-v2-text-text-muted opacity-65 border border-v2-border-border-muted"
    }
    switch (props.type) {
      case "tools":
        return "bg-v2-state-bg-info text-v2-state-fg-info border border-v2-state-border-info"
      case "vision":
        return "bg-v2-background-bg-accent-subtle text-v2-text-text-accent border border-v2-border-border-accent"
      case "reasoning":
        return "bg-v2-state-bg-warning text-v2-state-fg-warning border border-v2-state-border-warning"
      default:
        return "bg-v2-state-bg-success text-v2-state-fg-success border border-v2-state-border-success"
    }
  }

  return (
    <span
      class={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${colorClasses()}`}
      title={props.reason ?? `${labels[props.type]} capability: ${props.status}`}
    >
      <Show when={isDetected()}>
        <Icon name="check-small" class="w-3 h-3" />
      </Show>
      <Show when={isLikely()}>
        <span class="w-1.5 h-1.5 rounded-full bg-current opacity-70" />
      </Show>
      <span>{labels[props.type]}</span>
      <Show when={isLikely()}>
        <span class="text-[9px] opacity-75 font-normal">(likely)</span>
      </Show>
      <Show when={!isSupported()}>
        <span class="text-[9px] opacity-50 font-normal">(unsupported)</span>
      </Show>
    </span>
  )
}
