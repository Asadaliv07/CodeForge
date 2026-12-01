/**
 * OpenForge Multi-Agent Orchestration Card
 * Renders structured workflow progress, stage transitions, and task breakdown.
 */

import { For, Show, createMemo } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { AgentRoleBadge } from "../agent/agent-badge"
import "./workflow-card.css"

export type WorkflowStatus = "planning" | "awaiting_approval" | "executing" | "completed" | "failed" | "cancelled"

export interface WorkflowTaskItem {
  readonly id: string
  readonly title: string
  readonly assignedAgent: string
  readonly status: "pending" | "in_progress" | "completed" | "failed"
}

export interface WorkflowCardProps {
  readonly workflowId: string
  readonly status: WorkflowStatus | string
  readonly goal?: string
  readonly tasks?: readonly WorkflowTaskItem[]
  readonly message?: string
  readonly class?: string
}

export function WorkflowCard(props: WorkflowCardProps) {
  const tasks = () => props.tasks ?? []
  const completedTasks = createMemo(() => tasks().filter((t) => t.status === "completed").length)

  const isPlanningDone = createMemo(() => props.status !== "planning")
  const isAwaitingApproval = createMemo(() => props.status === "awaiting_approval")
  const isExecuting = createMemo(() => props.status === "executing")
  const isFinished = createMemo(() => props.status === "completed")

  const statusBadgeClass = () => {
    switch (props.status) {
      case "completed":
        return "text-v2-state-fg-success"
      case "failed":
        return "text-v2-state-fg-danger"
      case "awaiting_approval":
        return "text-v2-text-text-base font-semibold"
      default:
        return "text-v2-text-text-muted"
    }
  }

  const formattedStatus = () => {
    switch (props.status) {
      case "planning":
        return "Planning (Architect)"
      case "awaiting_approval":
        return "Awaiting Approval"
      case "executing":
        return "Executing Tasks"
      case "completed":
        return "Completed"
      case "failed":
        return "Failed"
      case "cancelled":
        return "Cancelled"
      default:
        return String(props.status)
    }
  }

  return (
    <div
      role="region"
      aria-label={`CodeForge Workflow ${props.workflowId}: ${formattedStatus()}`}
      data-component="codeforge-workflow-card"
      class={`openforge-workflow-card ${props.class ?? ""}`}
    >
      <div class="openforge-workflow-header">
        <div class="openforge-workflow-title">
          <Icon name="outline-brain" size="small" />
          <span>CodeForge Orchestration</span>
          <span class="openforge-workflow-id">({props.workflowId})</span>
        </div>
        <span class={`text-[11px] uppercase tracking-wider ${statusBadgeClass()}`}>{formattedStatus()}</span>
      </div>

      <Show when={props.goal}>
        <div class="text-[12px] text-v2-text-text-muted italic">"{props.goal}"</div>
      </Show>

      {/* Orchestration Pipeline Stages */}
      <div class="openforge-workflow-pipeline" aria-label="Workflow Stages">
        <div
          class="openforge-workflow-stage"
          data-active={props.status === "planning"}
          data-completed={isPlanningDone()}
        >
          <Show when={isPlanningDone()} fallback={<Icon name="outline-brain" size="small" />}>
            <Icon name="check" size="small" />
          </Show>
          <span>1. Architecture</span>
        </div>
        <span class="openforge-workflow-stage-separator">→</span>
        <div
          class="openforge-workflow-stage"
          data-active={isAwaitingApproval()}
          data-completed={isExecuting() || isFinished()}
        >
          <Show when={isExecuting() || isFinished()} fallback={<Icon name="outline-eye" size="small" />}>
            <Icon name="check" size="small" />
          </Show>
          <span>2. User Approval</span>
        </div>
        <span class="openforge-workflow-stage-separator">→</span>
        <div class="openforge-workflow-stage" data-active={isExecuting()} data-completed={isFinished()}>
          <Show when={isFinished()} fallback={<Icon name="code-slash" size="small" />}>
            <Icon name="check" size="small" />
          </Show>
          <span>3. Multi-Agent Execution</span>
        </div>
        <span class="openforge-workflow-stage-separator">→</span>
        <div class="openforge-workflow-stage" data-active={isFinished()} data-completed={isFinished()}>
          <span>4. Verification & Review</span>
        </div>
      </div>

      {/* Action Guidance */}
      <Show when={isAwaitingApproval()}>
        <div class="openforge-workflow-callout">
          <div class="font-semibold text-v2-text-text-base mb-0.5">Plan Ready for Approval</div>
          <div>
            The Architect agent has formulated an implementation plan. Review the plan above and type{" "}
            <code class="px-1 py-0.5 rounded bg-v2-background-bg-base font-mono">/orchestrate approve</code> to proceed
            with execution.
          </div>
        </div>
      </Show>

      {/* Task List Breakdown */}
      <Show when={tasks().length > 0}>
        <div class="openforge-workflow-tasks">
          <div class="flex items-center justify-between text-[11px] text-v2-text-text-muted mb-1 font-medium">
            <span>Delegated Tasks</span>
            <span>
              {completedTasks()} of {tasks().length} completed
            </span>
          </div>
          <For each={tasks()}>
            {(task, index) => (
              <div class="openforge-workflow-task-row">
                <div class="openforge-workflow-task-info">
                  <span class="openforge-workflow-task-index">{index() + 1}.</span>
                  <span class="openforge-workflow-task-title">{task.title}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <AgentRoleBadge
                    agent={task.assignedAgent}
                    status={
                      task.status === "in_progress"
                        ? "running"
                        : task.status === "completed"
                          ? "completed"
                          : task.status === "failed"
                            ? "failed"
                            : "pending"
                    }
                    size="compact"
                  />
                </div>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  )
}
