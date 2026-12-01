import { Agent } from "@opencode/schema/agent"
import type { Plan, TaskStatus } from "./planning.js"

export type WorkflowStatus =
  | "pending"
  | "analyzing"
  | "awaiting_approval"
  | "approved"
  | "in_progress"
  | "testing"
  | "reviewing"
  | "completed"
  | "failed"
  | "cancelled"

export interface WorkflowTask {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly assignedAgent: Agent.ID
  readonly dependencies: readonly string[]
  readonly affectedFiles: readonly string[]
  readonly status: TaskStatus
  readonly result?: string
  readonly error?: string
  readonly modifiedFiles?: readonly string[]
  readonly retryCount: number
  readonly startedAt?: number
  readonly completedAt?: number
}

export interface WorkflowTestResult {
  readonly suite: string
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly durationMs: number
  readonly diagnostics?: string
  readonly actualExecutionConfirmed: boolean
}

export type ReviewFindingSeverity = "blocker" | "warning" | "suggestion"

export interface WorkflowReviewFinding {
  readonly severity: ReviewFindingSeverity
  readonly file?: string
  readonly line?: number
  readonly description: string
}

export interface WorkflowReviewResult {
  readonly reviewer: string
  readonly verdict: "approved" | "changes_requested"
  readonly findings: readonly WorkflowReviewFinding[]
  readonly summary: string
  readonly timestamp: number
}

export interface WorkflowFinalReport {
  readonly workflowId: string
  readonly userRequest: string
  readonly architectureFindings: string
  readonly planId?: string
  readonly totalTasks: number
  readonly completedTasks: number
  readonly failedTasks: number
  readonly skippedTasks: number
  readonly modifiedFiles: readonly string[]
  readonly testResults: readonly WorkflowTestResult[]
  readonly reviewResult?: WorkflowReviewResult
  readonly outstandingRisks: readonly string[]
  readonly status: WorkflowStatus
  readonly markdownSummary: string
  readonly startedAt: number
  readonly completedAt: number
}

export interface WorkflowRecord {
  readonly id: string
  readonly userRequest: string
  readonly rootPath: string
  readonly status: WorkflowStatus
  readonly plan?: Plan
  readonly tasks: readonly WorkflowTask[]
  readonly testResults: readonly WorkflowTestResult[]
  readonly reviews: readonly WorkflowReviewResult[]
  readonly finalReport?: WorkflowFinalReport
  readonly cancellationReason?: string
  readonly revisionFeedback?: string
  readonly createdAt: number
  readonly updatedAt: number
}

export interface DelegatedTaskRequest {
  readonly workflowId: string
  readonly taskId: string
  readonly assignedAgent: Agent.ID
  readonly title: string
  readonly description: string
  readonly context: string
  readonly dependencies: readonly string[]
  readonly expectedOutput?: string
  readonly permissionConstraints?: readonly string[]
}

export interface DelegatedTaskResponse {
  readonly workflowId: string
  readonly taskId: string
  readonly assignedAgent: Agent.ID
  readonly status: "completed" | "failed"
  readonly output: string
  readonly error?: string
  readonly modifiedFiles?: readonly string[]
  readonly startedAt: number
  readonly completedAt: number
}

export interface AgentExecutor {
  readonly execute: (request: DelegatedTaskRequest) => Promise<DelegatedTaskResponse>
  readonly cancel?: (taskId: string) => Promise<boolean>
}

export interface WorkflowConfig {
  readonly maxConcurrency: number
  readonly maxRetriesPerTask: number
  readonly autoReviewOnSuccess: boolean
  readonly requireUserApproval: boolean
}

export const DEFAULT_WORKFLOW_CONFIG: WorkflowConfig = {
  maxConcurrency: 2,
  maxRetriesPerTask: 2,
  autoReviewOnSuccess: true,
  requireUserApproval: true,
}

export type WorkflowEventType =
  | "workflow.created"
  | "workflow.analyzing"
  | "workflow.plan_ready"
  | "workflow.approved"
  | "workflow.task_started"
  | "workflow.task_completed"
  | "workflow.task_failed"
  | "workflow.testing_started"
  | "workflow.review_started"
  | "workflow.completed"
  | "workflow.cancelled"

export interface WorkflowEventPayload {
  readonly workflowId: string
  readonly type: WorkflowEventType
  readonly timestamp: number
  readonly details?: Record<string, unknown>
}
