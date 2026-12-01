import { Agent } from "@opencode/schema/agent"

export type TaskStatus = "pending" | "in_progress" | "completed" | "failed" | "skipped"

export type PlanStatus = "draft" | "approved" | "in_progress" | "completed" | "failed" | "cancelled"

export type ReviewVerdict = "approved" | "changes_requested" | "commented"

export interface PlanTask {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly assignedAgent: Agent.ID
  readonly dependencies: readonly string[]
  readonly affectedFiles: readonly string[]
  readonly reviewRequired?: boolean
  readonly status: TaskStatus
  readonly result?: string
  readonly error?: string
}

export interface PlanReview {
  readonly reviewer: string
  readonly verdict: ReviewVerdict
  readonly notes: string
  readonly timestamp: number
}

export interface Plan {
  readonly id: string
  readonly title: string
  readonly objective: string
  readonly architectureOverview: string
  readonly affectedModules: readonly string[]
  readonly tasks: readonly PlanTask[]
  readonly risks: readonly string[]
  readonly reviews: readonly PlanReview[]
  readonly status: PlanStatus
  readonly createdAt: number
  readonly updatedAt: number
}

export interface CreatePlanInput {
  readonly id?: string
  readonly title: string
  readonly objective: string
  readonly architectureOverview?: string
  readonly affectedModules?: readonly string[]
  readonly tasks: readonly Omit<PlanTask, "status" | "result" | "error">[]
  readonly risks?: readonly string[]
}

/**
 * Creates a new structured Plan with default draft status.
 */
export function createPlan(input: CreatePlanInput): Plan {
  const now = Date.now()
  const id = input.id ?? `plan_${now}_${Math.random().toString(36).slice(2, 8)}`

  const tasks: PlanTask[] = input.tasks.map((task) => ({
    ...task,
    status: "pending",
  }))

  return {
    id,
    title: input.title,
    objective: input.objective,
    architectureOverview: input.architectureOverview ?? "",
    affectedModules: input.affectedModules ?? [],
    tasks,
    risks: input.risks ?? [],
    reviews: [],
    status: "draft",
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Validates plan integrity: checks for missing dependencies, duplicate IDs, and circular dependencies.
 */
export function validatePlan(plan: Plan): { readonly valid: boolean; readonly errors: readonly string[] } {
  const errors: string[] = []
  const taskIds = new Set<string>()

  // Duplicate task ID check
  for (const task of plan.tasks) {
    if (taskIds.has(task.id)) {
      errors.push(`Duplicate task ID: "${task.id}"`)
    }
    taskIds.add(task.id)
  }

  // Missing dependency check
  for (const task of plan.tasks) {
    for (const dep of task.dependencies) {
      if (!taskIds.has(dep)) {
        errors.push(`Task "${task.id}" depends on non-existent task "${dep}"`)
      }
      if (dep === task.id) {
        errors.push(`Task "${task.id}" cannot depend on itself`)
      }
    }
  }

  // Cycle detection via DFS
  const visited = new Map<string, "visiting" | "visited">()
  const adj = new Map<string, string[]>()
  for (const task of plan.tasks) {
    adj.set(task.id, [...task.dependencies])
  }

  function hasCycle(node: string): boolean {
    visited.set(node, "visiting")
    const neighbors = adj.get(node) ?? []
    for (const neighbor of neighbors) {
      const state = visited.get(neighbor)
      if (state === "visiting") return true
      if (!state && hasCycle(neighbor)) return true
    }
    visited.set(node, "visited")
    return false
  }

  for (const task of plan.tasks) {
    if (!visited.has(task.id)) {
      if (hasCycle(task.id)) {
        errors.push("Circular dependency detected among tasks")
        break
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

/**
 * Returns tasks ready for execution (all dependencies completed, current status is "pending").
 */
export function getNextAvailableTasks(plan: Plan): readonly PlanTask[] {
  const completedIds = new Set(
    plan.tasks.filter((t) => t.status === "completed" || t.status === "skipped").map((t) => t.id),
  )

  return plan.tasks.filter(
    (task) => task.status === "pending" && task.dependencies.every((dep) => completedIds.has(dep)),
  )
}

/**
 * Updates a specific task's status and automatically calculates the overall plan status.
 */
export function updateTaskStatus(
  plan: Plan,
  taskId: string,
  newStatus: TaskStatus,
  resultOrDetails?: string | { readonly result?: string; readonly error?: string },
  errorString?: string,
): Plan {
  const now = Date.now()
  let found = false

  const result = typeof resultOrDetails === "string" ? resultOrDetails : resultOrDetails?.result
  const error = typeof resultOrDetails === "object" ? resultOrDetails?.error : errorString

  const updatedTasks = plan.tasks.map((task) => {
    if (task.id !== taskId) return task
    found = true
    return {
      ...task,
      status: newStatus,
      result: result ?? task.result,
      error: error ?? task.error,
    }
  })

  if (!found) {
    throw new Error(`Task "${taskId}" not found in plan "${plan.id}"`)
  }

  // Calculate new overall plan status
  let overallStatus: PlanStatus = plan.status
  const allCompleted = updatedTasks.every((t) => t.status === "completed" || t.status === "skipped")
  const anyFailed = updatedTasks.some((t) => t.status === "failed")
  const anyActive = updatedTasks.some((t) => t.status === "in_progress")

  if (anyFailed) {
    overallStatus = "failed"
  } else if (allCompleted && updatedTasks.length > 0) {
    overallStatus = "completed"
  } else if (anyActive || updatedTasks.some((t) => t.status === "completed")) {
    overallStatus = "in_progress"
  }

  return {
    ...plan,
    tasks: updatedTasks,
    status: overallStatus,
    updatedAt: now,
  }
}

/**
 * Records a code review verdict on the plan.
 */
export function addPlanReview(
  plan: Plan,
  review: Omit<PlanReview, "timestamp"> & { readonly timestamp?: number },
): Plan {
  const now = Date.now()
  const reviewRecord: PlanReview = {
    ...review,
    timestamp: review.timestamp ?? now,
  }
  const reviews = [...plan.reviews, reviewRecord]
  let status = plan.status

  if (review.verdict === "approved" && plan.status === "draft") {
    status = "approved"
  } else if (review.verdict === "changes_requested") {
    status = "draft"
  }

  return {
    ...plan,
    reviews,
    status,
    updatedAt: now,
  }
}

/**
 * Formats a plan into structured GitHub-flavored Markdown for display or export.
 */
export function formatPlanSummary(plan: Plan): string {
  const statusEmoji: Record<PlanStatus, string> = {
    draft: "📝 Draft",
    approved: "✅ Approved",
    in_progress: "⏳ In Progress",
    completed: "🎉 Completed",
    failed: "❌ Failed",
    cancelled: "🚫 Cancelled",
  }

  const taskStatusBadge: Record<TaskStatus, string> = {
    pending: "[PENDING]",
    in_progress: "[IN PROGRESS]",
    completed: "[COMPLETED]",
    failed: "[FAILED]",
    skipped: "[SKIPPED]",
  }

  const lines: string[] = [
    `# Implementation Plan: ${plan.title}`,
    "",
    `**Plan ID:** \`${plan.id}\`  `,
    `**Status:** ${statusEmoji[plan.status]}  `,
    `**Created:** ${new Date(plan.createdAt).toISOString()}  `,
    `**Last Updated:** ${new Date(plan.updatedAt).toISOString()}`,
    "",
    "## Objective",
    plan.objective,
    "",
  ]

  if (plan.architectureOverview) {
    lines.push("## Architecture Overview", plan.architectureOverview, "")
  }

  if (plan.affectedModules.length > 0) {
    lines.push("## Affected Modules", ...plan.affectedModules.map((m) => `- \`${m}\``), "")
  }

  if (plan.risks.length > 0) {
    lines.push("## Risks & Considerations", ...plan.risks.map((r) => `- ⚠️ ${r}`), "")
  }

  lines.push("## Tasks", "")
  lines.push("| # | Task | Assigned Agent | Status | Dependencies | Affected Files |")
  lines.push("|---|---|---|---|---|---|")

  plan.tasks.forEach((t, index) => {
    const deps = t.dependencies.length > 0 ? t.dependencies.join(", ") : "-"
    const files = t.affectedFiles.length > 0 ? t.affectedFiles.map((f) => `\`${f}\``).join(", ") : "-"
    lines.push(
      `| ${index + 1} | **${t.title}** | \`${t.assignedAgent}\` | ${taskStatusBadge[t.status]} | ${deps} | ${files} |`,
    )
  })

  if (plan.reviews.length > 0) {
    lines.push("", "## Review History", "")
    plan.reviews.forEach((r) => {
      lines.push(
        `- **${r.reviewer}** (${new Date(r.timestamp).toISOString()}): **${r.verdict.toUpperCase()}** — ${r.notes}`,
      )
    })
  }

  return lines.join("\n")
}
