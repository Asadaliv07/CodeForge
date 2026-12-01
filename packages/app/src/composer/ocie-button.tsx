import { createMemo, Show } from "solid-js"
import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Tooltip } from "@opencode/ui/tooltip"
import { ContextInspectorDialog, formatTokenCount } from "@opencode/session-ui/context"

export interface OcieStatusButtonProps {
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
  readonly onAfterClose?: () => void
}

/**
 * Top-right workstation button displaying CodeForge Context Intelligence Engine (OCIE) status
 * and opening the Context Inspector dialog.
 */
export function OcieStatusButton(props: OcieStatusButtonProps) {
  const dialog = useDialog()

  const inputTokens = () => props.tokens?.input ?? 0
  const contextLimit = () => props.contextLimit ?? 128_000
  const utilizationPercent = createMemo(() => {
    if (!props.tokens || contextLimit() <= 0) return 0
    return Math.min(100, Math.round((inputTokens() / contextLimit()) * 100))
  })
  const isConstrained = createMemo(() => utilizationPercent() >= 85)

  const label = createMemo(() => {
    if (!props.tokens || inputTokens() === 0) return "OCIE Ready"
    return `OCIE ${formatTokenCount(inputTokens())} (${utilizationPercent()}%)`
  })

  const accessibleLabel = createMemo(() => {
    if (!props.tokens || inputTokens() === 0) {
      return "CodeForge Context Intelligence Engine: Ready"
    }
    return `Context Intelligence Engine: ${inputTokens().toLocaleString()} of ${contextLimit().toLocaleString()} tokens used (${utilizationPercent()}%)`
  })

  const tooltipContent = () => (
    <div class="flex flex-col gap-1 text-[11px] min-w-[160px]">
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
      <div class="flex justify-between text-v2-text-text-muted border-t border-v2-border-border-base pt-1 mt-0.5">
        <span>Context Limit:</span>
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
    <Tooltip value={tooltipContent()} placement="bottom" gutter={6}>
      <Button
        variant="outline"
        size="normal"
        icon="outline-brain"
        aria-label={accessibleLabel()}
        data-component="ocie-header-button"
        data-constrained={isConstrained() ? "true" : undefined}
        class={`gap-1.5 text-[12px] ${props.class ?? ""}`}
        onMouseDown={(event: MouseEvent) => event.preventDefault()}
        onClick={() => {
          void dialog.show(
            () => (
              <ContextInspectorDialog
                tokens={props.tokens}
                contextLimit={props.contextLimit}
                agentRole={props.agentRole}
                sourceCount={props.sourceCount}
                onClose={() => dialog.close()}
              />
            ),
            props.onAfterClose,
          )
        }}
      >
        <span class="whitespace-nowrap">{label()}</span>
        <span
          aria-hidden="true"
          class={`size-1.5 rounded-full shrink-0 ${
            isConstrained() ? "bg-v2-state-fg-danger" : "bg-v2-state-fg-success"
          }`}
        />
      </Button>
    </Tooltip>
  )
}
