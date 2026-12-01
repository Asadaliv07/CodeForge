/**
 * OpenForge Context Intelligence Engine (OCIE) — Context Pill
 * Compact context indicator communicating token budget utilization and context availability.
 */

import { createMemo, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { Tooltip } from "@opencode/ui/tooltip"
import "./context-pill.css"

export interface OcieContextPillProps {
  readonly tokens?: {
    readonly input: number
    readonly output: number
    readonly reasoning?: number
    readonly cache?: { readonly read: number; readonly write: number }
  }
  readonly contextLimit?: number
  readonly agentRole?: string
  readonly sourceCount?: number
  readonly class?: string
  readonly tabIndex?: number
  readonly onClick?: () => void
}

export function formatTokenCount(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`
  return String(count)
}

export function OcieContextPill(props: OcieContextPillProps) {
  const inputTokens = () => props.tokens?.input ?? 0
  const contextLimit = () => props.contextLimit ?? 128_000
  const utilizationPercent = createMemo(() => {
    if (!props.tokens || contextLimit() <= 0) return 0
    return Math.min(100, Math.round((inputTokens() / contextLimit()) * 100))
  })

  const isConstrained = createMemo(() => utilizationPercent() >= 85)

  const label = createMemo(() => {
    if (!props.tokens || inputTokens() === 0) {
      return "OCIE Ready"
    }
    return `Context ${formatTokenCount(inputTokens())} / ${formatTokenCount(contextLimit())} (${utilizationPercent()}%)`
  })

  const accessibleLabel = createMemo(() => {
    if (!props.tokens || inputTokens() === 0) {
      return "CodeForge Context Intelligence Engine: Ready"
    }
    return `Context usage: ${inputTokens().toLocaleString()} of ${contextLimit().toLocaleString()} tokens used (${utilizationPercent()} percent)`
  })

  const tooltipContent = () => (
    <div class="flex flex-col gap-1 text-[11px] min-w-[140px]">
      <span class="font-semibold text-v2-text-text-base">Context Intelligence (OCIE)</span>
      <div class="flex justify-between text-v2-text-text-muted">
        <span>Prompt Tokens:</span>
        <span class="font-medium text-v2-text-text-base">{inputTokens().toLocaleString()}</span>
      </div>
      <Show when={props.tokens?.output}>
        {(output) => (
          <div class="flex justify-between text-v2-text-text-muted">
            <span>Generated:</span>
            <span class="font-medium text-v2-text-text-base">{output().toLocaleString()}</span>
          </div>
        )}
      </Show>
      <Show when={props.tokens?.cache?.read}>
        {(read) => (
          <div class="flex justify-between text-v2-text-text-muted">
            <span>Cache Read:</span>
            <span class="font-medium text-v2-text-text-base">{read().toLocaleString()}</span>
          </div>
        )}
      </Show>
      <div class="flex justify-between text-v2-text-text-muted border-t border-v2-border-border-base pt-1 mt-0.5">
        <span>Limit:</span>
        <span class="font-medium text-v2-text-text-base">{contextLimit().toLocaleString()}</span>
      </div>
      <Show when={props.sourceCount !== undefined && props.sourceCount > 0}>
        <div class="flex justify-between text-v2-text-text-muted">
          <span>Sources:</span>
          <span class="font-medium text-v2-text-text-base">{props.sourceCount} files</span>
        </div>
      </Show>
    </div>
  )

  return (
    <Tooltip value={tooltipContent()} placement="top" gutter={6}>
      <button
        type="button"
        tabindex={props.tabIndex ?? -1}
        aria-label={accessibleLabel()}
        data-component="openforge-context-pill"
        data-constrained={isConstrained() ? "true" : undefined}
        class={`openforge-context-pill ${props.class ?? ""}`}
        onClick={props.onClick}
      >
        <span class="openforge-context-pill-icon" aria-hidden="true">
          <Icon name="outline-brain" size="small" />
        </span>
        <span class="truncate">{label()}</span>
        <Show when={props.tokens && inputTokens() > 0}>
          <span class="openforge-context-meter-track" aria-hidden="true">
            <span class="openforge-context-meter-fill" style={{ width: `${Math.max(4, utilizationPercent())}%` }} />
          </span>
        </Show>
      </button>
    </Tooltip>
  )
}
