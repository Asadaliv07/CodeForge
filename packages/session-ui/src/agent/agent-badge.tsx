/**
 * OpenForge Specialized Agent Role Badge
 * Standardized component for displaying agent persona identity, role, and execution status.
 */

import { Show, Switch, Match } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { SessionProgressIndicatorV2 } from "../v2/components/session-progress-indicator-v2"
import { getAgentIdentity } from "./agent-identity"
import "./agent-badge.css"

export type AgentExecutionStatus = "idle" | "running" | "completed" | "failed" | "pending"

export interface AgentRoleBadgeProps {
  readonly agent: string | undefined
  readonly status?: AgentExecutionStatus
  readonly showIcon?: boolean
  readonly showRole?: boolean
  readonly size?: "compact" | "normal" | "large"
  readonly class?: string
  readonly onClick?: (event: MouseEvent) => void
}

export function AgentRoleBadge(props: AgentRoleBadgeProps) {
  const identity = () => getAgentIdentity(props.agent)
  const size = () => props.size ?? "compact"
  const showIcon = () => props.showIcon ?? true
  const showRole = () => props.showRole ?? false

  const statusLabel = () => {
    switch (props.status) {
      case "running":
        return "Executing"
      case "completed":
        return "Completed"
      case "failed":
        return "Failed"
      case "pending":
        return "Pending"
      default:
        return undefined
    }
  }

  const accessibleName = () => {
    const statusPart = statusLabel() ? ` (${statusLabel()})` : ""
    const rolePart = showRole() ? ` - ${identity().roleTitle}` : ""
    return `${identity().name} Agent${rolePart}${statusPart}`
  }

  return (
    <span
      role={props.status ? "status" : undefined}
      aria-label={accessibleName()}
      data-component="openforge-agent-badge"
      data-role={identity().id}
      data-size={size()}
      data-status={props.status}
      class={`openforge-agent-badge ${props.class ?? ""}`}
      onClick={props.onClick}
    >
      <Show when={showIcon()}>
        <span class="openforge-agent-badge-icon" aria-hidden="true">
          <Icon name={identity().icon} size="small" />
        </span>
      </Show>
      <span class="openforge-agent-badge-name">{identity().name}</span>
      <Show when={showRole()}>
        <span class="openforge-agent-badge-role" aria-hidden="true">
          · {identity().roleTitle}
        </span>
      </Show>
      <Show when={props.status && props.status !== "idle"}>
        <span class="openforge-agent-badge-status" aria-hidden="true">
          <Switch>
            <Match when={props.status === "running"}>
              <SessionProgressIndicatorV2 class="size-3" />
            </Match>
            <Match when={props.status === "completed"}>
              <Icon name="check" size="small" />
            </Match>
            <Match when={props.status === "failed"}>
              <Icon name="circle-xmark" size="small" />
            </Match>
            <Match when={props.status === "pending"}>
              <span class="text-[9px] opacity-70">···</span>
            </Match>
          </Switch>
        </span>
      </Show>
    </span>
  )
}
