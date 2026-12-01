import type { Plan, TaskStatus } from "./planning.js"
import type { WorkflowRecord, WorkflowStatus, WorkflowTask } from "./workflow-types.js"

// Valid state transitions graph
const VALID_TRANSITIONS: Readonly<Record<WorkflowStatus, readonly WorkflowStatus[]>> = {
  pending: ["analyzing", "cancelled"],
  analyzing: ["awaiting_approval", "failed", "cancelled"],
  awaiting_approval: ["approved", "analyzing", "cancelled"],
  approved: ["in_progress", "cancelled"],
  in_progress: ["testing", "failed", "cancelled"],
  testing: ["reviewing", "in_progress", "failed", "cancelled"],
  reviewing: ["completed", "in_progress", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
}

/**
 * Checks whether a state transition is valid according to the workflow lifecycle rules.
 */
export function canTransition(from: WorkflowStatus, to: WorkflowStatus): boolean {
  if (from === to) return true
  const allowed = VALID_TRANSITIONS[from]
  return allowed ? allowed.includes(to) : false
}

/**
 * Asserts that a state transition is permitted; throws an Error if invalid.
 */
export function assertTransition(from: WorkflowStatus, to: WorkflowStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid workflow transition from "${from}" to "${to}"`)
  }
}

/**
 * Initializes a new WorkflowRecord in "pending" status.
 */
export function createWorkflowRecord(input: {
  readonly id?: string
  readonly userRequest: string
  readonly rootPath: string
}): WorkflowRecord {
  const now = Date.now()
  const id = input.id ?? `wf_${now}_${Math.random().toString(36).slice(2, 8)}`

  return {
    id,
    userRequest: input.userRequest,
    rootPath: input.rootPath,
    status: "pending",
    tasks: [],
    testResults: [],
    reviews: [],
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Transitions the workflow record to a new status with validation.
 */
export function transitionWorkflow(
  record: WorkflowRecord,
  nextStatus: WorkflowStatus,
  reason?: string,
): WorkflowRecord {
  assertTransition(record.status, nextStatus)

  return {
    ...record,
    status: nextStatus,
    cancellationReason: nextStatus === "cancelled" ? (reason ?? record.cancellationReason) : record.cancellationReason,
    updatedAt: Date.now(),
  }
}

/**
 * Synchronizes a validated implementation Plan into the workflow tasks.
 */
export function syncPlanToWorkflowTasks(record: WorkflowRecord, plan: Plan): WorkflowRecord {
  const workflowTasks: WorkflowTask[] = plan.tasks.map((pt) => ({
    id: pt.id,
    title: pt.title,
    description: pt.description,
    assignedAgent: pt.assignedAgent,
    dependencies: pt.dependencies,
    affectedFiles: pt.affectedFiles,
    status: pt.status,
    retryCount: 0,
    result: pt.result,
    error: pt.error,
  }))

  return {
    ...record,
    plan,
    tasks: workflowTasks,
    updatedAt: Date.now(),
  }
}

/**
 * Updates a specific task's status and records execution results, errors, or modified files.
 */
export function updateWorkflowTaskStatus(
  record: WorkflowRecord,
  taskId: string,
  newStatus: TaskStatus,
  details?: {
    readonly result?: string
    readonly error?: string
    readonly modifiedFiles?: readonly string[]
    readonly incrementRetry?: boolean
  },
): WorkflowRecord {
  let found = false
  const now = Date.now()

  const updatedTasks = record.tasks.map((task) => {
    if (task.id !== taskId) return task
    found = true

    return {
      ...task,
      status: newStatus,
      result: details?.result ?? task.result,
      error: details?.error ?? task.error,
      modifiedFiles: details?.modifiedFiles ?? task.modifiedFiles,
      retryCount: details?.incrementRetry ? task.retryCount + 1 : task.retryCount,
      startedAt: newStatus === "in_progress" && !task.startedAt ? now : task.startedAt,
      completedAt: newStatus === "completed" || newStatus === "failed" ? now : task.completedAt,
    }
  })

  if (!found) {
    throw new Error(`Task "${taskId}" not found in workflow "${record.id}"`)
  }

  return {
    ...record,
    tasks: updatedTasks,
    updatedAt: now,
  }
}

/**
 * Returns tasks that are unblocked and ready for immediate execution:
 * 1. Status is "pending".
 * 2. All dependency tasks are in "completed" or "skipped" status.
 * 3. Does not conflict on overlapping affectedFiles with currently running tasks.
 * 4. Respects the concurrency ceiling.
 */
export function getReadyWorkflowTasks(record: WorkflowRecord, maxConcurrency: number = 2): readonly WorkflowTask[] {
  // If the workflow is not in_progress or has been cancelled, do not schedule any tasks
  if (record.status !== "in_progress" && record.status !== "approved") {
    return []
  }

  const completedIds = new Set(
    record.tasks.filter((t) => t.status === "completed" || t.status === "skipped").map((t) => t.id),
  )

  const activeTasks = record.tasks.filter((t) => t.status === "in_progress")
  const availableSlots = Math.max(0, maxConcurrency - activeTasks.length)
  if (availableSlots <= 0) {
    return []
  }

  // Active files being modified by currently running tasks
  const activeFiles = new Set(activeTasks.flatMap((t) => t.affectedFiles))

  const ready: WorkflowTask[] = []
  const stagedFiles = new Set<string>()

  for (const task of record.tasks) {
    if (ready.length >= availableSlots) break
    if (task.status !== "pending") continue

    // Dependency check
    const depsSatisfied = task.dependencies.every((dep) => completedIds.has(dep))
    if (!depsSatisfied) continue

    // Check file overlap with running tasks or earlier staged tasks
    const hasOverlap = task.affectedFiles.some((f) => activeFiles.has(f) || stagedFiles.has(f))
    if (hasOverlap && task.affectedFiles.length > 0) continue

    ready.push(task)
    for (const f of task.affectedFiles) {
      stagedFiles.add(f)
    }
  }

  return ready
}

/**
 * Cancels a workflow and guarantees that all pending tasks are marked skipped.
 */
export function cancelWorkflow(record: WorkflowRecord, reason: string): WorkflowRecord {
  if (record.status === "completed" || record.status === "cancelled") {
    return record
  }

  const updatedTasks = record.tasks.map((t) => {
    if (t.status === "pending" || t.status === "in_progress") {
      return { ...t, status: "skipped" as TaskStatus, error: `Skipped due to workflow cancellation: ${reason}` }
    }
    return t
  })

  return {
    ...record,
    status: "cancelled",
    cancellationReason: reason,
    tasks: updatedTasks,
    updatedAt: Date.now(),
  }
}
