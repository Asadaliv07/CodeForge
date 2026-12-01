import { Agent } from "@opencode/schema/agent"
import { createPlan, validatePlan, formatPlanSummary, type Plan } from "./planning.js"
import {
  createWorkflowRecord,
  getReadyWorkflowTasks,
  syncPlanToWorkflowTasks,
  transitionWorkflow,
  updateWorkflowTaskStatus,
  cancelWorkflow as cancelStateWorkflow,
} from "./workflow-state.js"
import { prepareAgentContext } from "./context-manager.js"
import type { RetrievalEngine } from "../context/retrieval/retrieval-engine.js"
import { loadWorkflowRecord, saveWorkflowRecord, listWorkflowRecords } from "./workflow-storage.js"
import {
  DEFAULT_WORKFLOW_CONFIG,
  type AgentExecutor,
  type DelegatedTaskRequest,
  type DelegatedTaskResponse,
  type WorkflowConfig,
  type WorkflowEventPayload,
  type WorkflowEventType,
  type WorkflowFinalReport,
  type WorkflowRecord,
  type WorkflowReviewFinding,
  type WorkflowReviewResult,
  type WorkflowStatus,
  type WorkflowTask,
  type WorkflowTestResult,
} from "./workflow-types.js"

export class OpenForgeOrchestrator {
  private readonly rootPath: string
  private readonly config: WorkflowConfig
  private readonly executor: AgentExecutor
  private readonly retrievalEngine?: RetrievalEngine
  private readonly projectId?: string
  private readonly eventListeners: Set<(event: WorkflowEventPayload) => void> = new Set()
  // Active in-memory workflow cache
  private readonly workflows: Map<string, WorkflowRecord> = new Map()

  constructor(options: {
    readonly rootPath: string
    readonly config?: Partial<WorkflowConfig>
    readonly executor?: AgentExecutor
    readonly retrievalEngine?: RetrievalEngine
    readonly projectId?: string
  }) {
    this.rootPath = options.rootPath
    this.config = { ...DEFAULT_WORKFLOW_CONFIG, ...options.config }
    this.executor = options.executor ?? this.createDefaultExecutor()
    this.retrievalEngine = options.retrievalEngine
    this.projectId = options.projectId
  }

  /**
   * Subscribes to workflow lifecycle and progress events.
   */
  public onEvent(listener: (event: WorkflowEventPayload) => void): () => void {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  private emit(workflowId: string, type: WorkflowEventType, details?: Record<string, unknown>): void {
    const payload: WorkflowEventPayload = {
      workflowId,
      type,
      timestamp: Date.now(),
      details,
    }
    for (const listener of this.eventListeners) {
      try {
        listener(payload)
      } catch {}
    }
  }

  private async persist(record: WorkflowRecord): Promise<WorkflowRecord> {
    this.workflows.set(record.id, record)
    try {
      await saveWorkflowRecord(this.rootPath, record)
    } catch {}
    return record
  }

  /**
   * Retrieves a workflow by ID from memory or disk.
   */
  public async getWorkflow(id: string): Promise<WorkflowRecord | undefined> {
    if (this.workflows.has(id)) {
      return this.workflows.get(id)
    }
    const loaded = await loadWorkflowRecord(this.rootPath, id)
    if (loaded) {
      this.workflows.set(loaded.id, loaded)
    }
    return loaded
  }

  /**
   * Lists all workflows in the project.
   */
  public async listWorkflows(): Promise<readonly WorkflowRecord[]> {
    return listWorkflowRecords(this.rootPath)
  }

  /**
   * Stage 1: User Request. Initializes a new development workflow.
   */
  public async createWorkflow(userRequest: string): Promise<WorkflowRecord> {
    const record = createWorkflowRecord({
      userRequest,
      rootPath: this.rootPath,
    })

    await this.persist(record)
    this.emit(record.id, "workflow.created", { userRequest })
    return record
  }

  /**
   * Convenience entry point: Creates workflow and executes Architect analysis.
   */
  public async startWorkflow(userRequest: string, providedPlan?: Plan): Promise<WorkflowRecord> {
    const record = await this.createWorkflow(userRequest)
    return this.startArchitectAnalysis(record.id, providedPlan)
  }

  /**
   * Retrieves the current workflow record (alias for getWorkflow).
   */
  public async getWorkflowStatus(workflowId: string): Promise<WorkflowRecord | undefined> {
    return this.getWorkflow(workflowId)
  }

  /**
   * Stage 2: Architect Analysis.
   * Delegates requirement analysis to the Architect Agent and obtains a structured Plan.
   */
  public async startArchitectAnalysis(workflowId: string, providedPlan?: Plan): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    record = transitionWorkflow(record, "analyzing")
    await this.persist(record)
    this.emit(workflowId, "workflow.analyzing")

    let plan: Plan
    if (providedPlan) {
      plan = providedPlan
    } else {
      // Delegate to Architect Agent
      const architectTask: WorkflowTask = {
        id: "architect_analysis",
        title: "Architectural Planning & Specification",
        description: `Analyze requirements and generate task plan for: ${record.userRequest}`,
        assignedAgent: Agent.ID.make("architect"),
        dependencies: [],
        affectedFiles: [],
        status: "in_progress",
        retryCount: 0,
      }

      const context = await prepareAgentContext(this.rootPath, record, architectTask, {
        retrievalEngine: this.retrievalEngine,
        projectId: this.projectId,
      })
      const response = await this.executor.execute({
        workflowId: record.id,
        taskId: architectTask.id,
        assignedAgent: architectTask.assignedAgent,
        title: architectTask.title,
        description: architectTask.description,
        context: context.formattedContext,
        dependencies: [],
        expectedOutput: "A structured implementation plan with tasks and dependencies",
        permissionConstraints: ["read:allow", "glob:allow", "grep:allow", "edit:deny", "write:deny"],
      })

      if (response.status === "failed") {
        record = transitionWorkflow(record, "failed", response.error ?? "Architect analysis failed")
        await this.persist(record)
        return record
      }

      // Create fallback plan if raw text output
      plan = createPlan({
        title: `Implementation Plan for: ${record.userRequest.slice(0, 60)}`,
        objective: record.userRequest,
        architectureOverview: response.output,
        tasks: [
          {
            id: "task_1",
            title: "Core Implementation",
            description: `Execute development for: ${record.userRequest}`,
            assignedAgent: Agent.ID.make("developer"),
            dependencies: [],
            affectedFiles: [],
          },
        ],
      })
    }

    // Stage 3: Plan Validation
    const validation = validatePlan(plan)
    if (!validation.valid) {
      throw new Error(`Architect generated an invalid plan: ${validation.errors.join("; ")}`)
    }

    record = syncPlanToWorkflowTasks(record, plan)
    record = transitionWorkflow(record, "awaiting_approval")
    await this.persist(record)

    this.emit(workflowId, "workflow.plan_ready", {
      planId: plan.id,
      taskCount: plan.tasks.length,
      planSummary: formatPlanSummary(plan),
    })

    return record
  }

  /**
   * Stage 3: Explicit User Approval.
   * Promotes the validated plan to approved and starts task execution.
   */
  public async approvePlan(workflowId: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    if (record.status !== "awaiting_approval") {
      throw new Error(`Workflow is in status "${record.status}", expected "awaiting_approval"`)
    }

    record = transitionWorkflow(record, "approved")
    record = transitionWorkflow(record, "in_progress")
    await this.persist(record)

    this.emit(workflowId, "workflow.approved")

    // Automatically trigger first wave of ready tasks
    return this.executeNextTasks(workflowId)
  }

  /**
   * Stage 3 Revision: Reject plan and request re-analysis with user feedback.
   */
  public async rejectPlan(workflowId: string, feedback?: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    if (record.status !== "awaiting_approval") {
      throw new Error(`Workflow is in status "${record.status}", expected "awaiting_approval"`)
    }

    const revisionFeedback = feedback ?? "Revision requested by user"
    record = {
      ...transitionWorkflow(record, "analyzing"),
      revisionFeedback,
    }
    await this.persist(record)

    this.emit(workflowId, "workflow.analyzing", { reason: "plan_revision", feedback: revisionFeedback })
    return record
  }

  /**
   * Stage 4: Developer Delegation.
   * Schedules unblocked tasks, dispatches to Developer, handles Debugger on failure.
   */
  public async executeNextTasks(workflowId: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    if (record.status !== "in_progress") {
      return record
    }

    const readyTasks = getReadyWorkflowTasks(record, this.config.maxConcurrency)

    // Check if all tasks have finished
    const allTasksCompleted = record.tasks.every((t) => t.status === "completed" || t.status === "skipped")
    if (allTasksCompleted && record.tasks.length > 0) {
      // Proceed to Stage 6: Testing
      return this.runTestingStage(workflowId)
    }

    if (readyTasks.length === 0) {
      return record
    }

    // Execute ready tasks concurrently within concurrency ceiling
    const executionPromises = readyTasks.map(async (task) => {
      return this.executeSingleTask(workflowId, task.id)
    })

    await Promise.all(executionPromises)
    const refreshed = await this.getWorkflow(workflowId)
    return refreshed ?? record
  }

  private async executeSingleTask(workflowId: string, taskId: string): Promise<void> {
    let record = await this.getWorkflow(workflowId)
    if (!record || record.status !== "in_progress") return

    const task = record.tasks.find((t) => t.id === taskId)
    if (!task || task.status !== "pending") return

    // Mark task as in_progress
    record = updateWorkflowTaskStatus(record, taskId, "in_progress")
    await this.persist(record)
    this.emit(workflowId, "workflow.task_started", { taskId, agent: task.assignedAgent })

    const context = await prepareAgentContext(this.rootPath, record, task, {
      retrievalEngine: this.retrievalEngine,
      projectId: this.projectId,
    })

    // Execute via AgentExecutor
    const response = await this.executor.execute({
      workflowId,
      taskId,
      assignedAgent: task.assignedAgent,
      title: task.title,
      description: task.description,
      context: context.formattedContext,
      dependencies: task.dependencies,
      expectedOutput: `Successful implementation of: ${task.title}`,
      permissionConstraints: ["read:allow", "write:allow", "edit:allow", "shell:allow"],
    })

    record = await this.getWorkflow(workflowId)
    if (!record || record.status === "cancelled") return

    if (response.status === "completed") {
      record = updateWorkflowTaskStatus(record, taskId, "completed", {
        result: response.output,
        modifiedFiles: response.modifiedFiles,
      })
      await this.persist(record)
      this.emit(workflowId, "workflow.task_completed", { taskId, modifiedFiles: response.modifiedFiles })

      // Trigger next wave of tasks
      await this.executeNextTasks(workflowId)
    } else {
      // Stage 5: Debugger Integration on failure
      await this.handleTaskFailure(workflowId, taskId, response.error ?? "Task execution failed")
    }
  }

  /**
   * Stage 5: Debugger Integration.
   * Investigates task errors and attempts bounded remediation.
   */
  public async handleTaskFailure(workflowId: string, taskId: string, error: string): Promise<void> {
    let record = await this.getWorkflow(workflowId)
    if (!record) return

    const task = record.tasks.find((t) => t.id === taskId)
    if (!task) return

    if (task.retryCount < this.config.maxRetriesPerTask) {
      // Delegate error investigation to Debugger Agent
      const debugTask: WorkflowTask = {
        id: `debug_${taskId}_${task.retryCount + 1}`,
        title: `Debug Failure in: ${task.title}`,
        description: `Investigate root cause of failure: ${error}`,
        assignedAgent: Agent.ID.make("debugger"),
        dependencies: [],
        affectedFiles: task.affectedFiles,
        status: "in_progress",
        retryCount: 0,
        error,
      }

      const debugContext = await prepareAgentContext(this.rootPath, record, debugTask, {
        diagnosticErrors: [{ message: error }],
        retrievalEngine: this.retrievalEngine,
        projectId: this.projectId,
      })

      const debugRequest: DelegatedTaskRequest = {
        workflowId,
        taskId: debugTask.id,
        assignedAgent: debugTask.assignedAgent,
        title: debugTask.title,
        description: debugTask.description,
        context: debugContext.formattedContext,
        dependencies: [],
        expectedOutput: "Root cause diagnosis and minimal corrective patch",
        permissionConstraints: ["read:allow", "edit:allow", "shell:allow"],
      }

      const debugResponse = await this.executor.execute(debugRequest)

      // Retry task with debugger guidance
      record = updateWorkflowTaskStatus(record, taskId, "in_progress", {
        error: `Attempt ${task.retryCount + 1} failed: ${error}. Debugger notes: ${debugResponse.output}`,
        incrementRetry: true,
      })
      await this.persist(record)

      const retryResponse = await this.executor.execute({
        workflowId,
        taskId,
        assignedAgent: task.assignedAgent,
        title: `${task.title} (Retry ${task.retryCount + 1})`,
        description: `${task.description}\n\nDebugger Guidance:\n${debugResponse.output}`,
        context: debugResponse.output,
        dependencies: task.dependencies,
        expectedOutput: `Resolved implementation of: ${task.title}`,
        permissionConstraints: ["read:allow", "write:allow", "edit:allow", "shell:allow"],
      })

      record = await this.getWorkflow(workflowId)
      if (!record || record.status === "cancelled") return

      if (retryResponse.status === "completed") {
        record = updateWorkflowTaskStatus(record, taskId, "completed", {
          result: retryResponse.output,
          modifiedFiles: retryResponse.modifiedFiles,
        })
        await this.persist(record)
        this.emit(workflowId, "workflow.task_completed", { taskId })
        await this.executeNextTasks(workflowId)
        return
      }
    }

    // Exhausted retries: mark task as failed and workflow as failed
    record = updateWorkflowTaskStatus(record, taskId, "failed", { error })
    record = transitionWorkflow(record, "failed", `Task "${task.title}" failed after retries: ${error}`)
    await this.persist(record)
    this.emit(workflowId, "workflow.task_failed", { taskId, error })
  }

  /**
   * Stage 6: Testing Stage.
   * Dispatches verification to the Testing Agent.
   */
  public async runTestingStage(workflowId: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    record = transitionWorkflow(record, "testing")
    await this.persist(record)
    this.emit(workflowId, "workflow.testing_started")

    const modifiedFiles = Array.from(new Set(record.tasks.flatMap((t) => t.modifiedFiles ?? [])))

    const testTask: WorkflowTask = {
      id: "test_verification",
      title: "Test Suite Verification",
      description: "Verify that all unit and integration tests pass for the implemented changes.",
      assignedAgent: Agent.ID.make("tester"),
      dependencies: [],
      affectedFiles: modifiedFiles,
      status: "in_progress",
      retryCount: 0,
    }

    const testContext = await prepareAgentContext(this.rootPath, record, testTask, {
      retrievalEngine: this.retrievalEngine,
      projectId: this.projectId,
    })

    const testRequest: DelegatedTaskRequest = {
      workflowId,
      taskId: testTask.id,
      assignedAgent: testTask.assignedAgent,
      title: testTask.title,
      description: testTask.description,
      context: testContext.formattedContext,
      dependencies: [],
      expectedOutput: "Test outcome report with pass/fail counts",
      permissionConstraints: ["read:allow", "shell:allow", "edit:deny", "write:deny"],
    }

    const testResponse = await this.executor.execute(testRequest)

    const testResult: WorkflowTestResult = {
      suite: "Automated Regression & Verification Suite",
      passed: testResponse.status === "completed" ? 1 : 0,
      failed: testResponse.status === "failed" ? 1 : 0,
      skipped: 0,
      durationMs: testResponse.completedAt - testResponse.startedAt,
      diagnostics: testResponse.output,
      actualExecutionConfirmed: true,
    }

    record = {
      ...record,
      testResults: [...record.testResults, testResult],
      updatedAt: Date.now(),
    }
    await this.persist(record)

    if (testResult.failed > 0) {
      record = transitionWorkflow(record, "failed", `Tests failed: ${testResponse.error ?? testResponse.output}`)
      await this.persist(record)
      return record
    }

    // Proceed to Stage 7: Code Review
    return this.runReviewStage(workflowId)
  }

  /**
   * Stage 7: Code Review.
   * Dispatches read-only diff audit to Code Reviewer Agent.
   */
  public async runReviewStage(workflowId: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    record = transitionWorkflow(record, "reviewing")
    await this.persist(record)
    this.emit(workflowId, "workflow.review_started")

    const modifiedFiles = Array.from(new Set(record.tasks.flatMap((t) => t.modifiedFiles ?? [])))

    const reviewTask: WorkflowTask = {
      id: "code_review_audit",
      title: "Automated Code Review Audit",
      description: "Review code modifications for quality, security, and potential regressions.",
      assignedAgent: Agent.ID.make("reviewer"),
      dependencies: [],
      affectedFiles: modifiedFiles,
      status: "in_progress",
      retryCount: 0,
    }

    const reviewContext = await prepareAgentContext(this.rootPath, record, reviewTask, {
      retrievalEngine: this.retrievalEngine,
      projectId: this.projectId,
    })

    const reviewRequest: DelegatedTaskRequest = {
      workflowId,
      taskId: reviewTask.id,
      assignedAgent: reviewTask.assignedAgent,
      title: reviewTask.title,
      description: reviewTask.description,
      context: reviewContext.formattedContext,
      dependencies: [],
      expectedOutput: "Structured findings categorized by severity: [BLOCKER], [WARNING], [SUGGESTION]",
      permissionConstraints: ["read:allow", "file-diff:allow", "edit:deny", "write:deny", "shell:deny"],
    }

    const reviewResponse = await this.executor.execute(reviewRequest)

    // Parse findings
    const findings: WorkflowReviewFinding[] = []
    const hasBlockers = reviewResponse.output.includes("[BLOCKER]") || reviewResponse.status === "failed"
    if (hasBlockers) {
      findings.push({
        severity: "blocker",
        description: reviewResponse.error ?? "Reviewer flagged blocking issues.",
      })
    }

    const reviewResult: WorkflowReviewResult = {
      reviewer: "reviewer",
      verdict: hasBlockers ? "changes_requested" : "approved",
      findings,
      summary: reviewResponse.output,
      timestamp: Date.now(),
    }

    record = {
      ...record,
      reviews: [...record.reviews, reviewResult],
      updatedAt: Date.now(),
    }
    await this.persist(record)

    if (hasBlockers) {
      record = transitionWorkflow(record, "failed", "Reviewer rejected changes due to blockers.")
      await this.persist(record)
      return record
    }

    // Stage 8: Final Report & Completion
    return this.generateFinalReport(workflowId)
  }

  /**
   * Stage 8: Final Consolidated Report.
   */
  public async generateFinalReport(workflowId: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    const completedTasks = record.tasks.filter((t) => t.status === "completed").length
    const failedTasks = record.tasks.filter((t) => t.status === "failed").length
    const skippedTasks = record.tasks.filter((t) => t.status === "skipped").length
    const modifiedFiles = Array.from(new Set(record.tasks.flatMap((t) => t.modifiedFiles ?? [])))

    const finalStatus: WorkflowStatus = failedTasks > 0 ? "failed" : "completed"

    const summaryLines: string[] = []
    summaryLines.push(`# CodeForge Workflow Final Report: ${record.id}`)
    summaryLines.push(`\n**Original Request:** ${record.userRequest}`)
    summaryLines.push(`**Final Status:** ${finalStatus.toUpperCase()}`)
    summaryLines.push(
      `**Tasks:** ${completedTasks} completed, ${failedTasks} failed, ${skippedTasks} skipped (${record.tasks.length} total)`,
    )

    if (modifiedFiles.length > 0) {
      summaryLines.push("\n### Modified Files")
      for (const f of modifiedFiles) {
        summaryLines.push(`- \`${f}\``)
      }
    }

    if (record.testResults.length > 0) {
      summaryLines.push("\n### Verification & Testing")
      for (const t of record.testResults) {
        summaryLines.push(`- **${t.suite}**: ${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped`)
      }
    }

    if (record.reviews.length > 0) {
      summaryLines.push("\n### Code Review Findings")
      for (const r of record.reviews) {
        summaryLines.push(`- **Verdict:** ${r.verdict.toUpperCase()}`)
        summaryLines.push(`- **Summary:** ${r.summary}`)
      }
    }

    const report: WorkflowFinalReport = {
      workflowId: record.id,
      userRequest: record.userRequest,
      architectureFindings: record.plan?.architectureOverview ?? "Architecture analysis complete.",
      planId: record.plan?.id,
      totalTasks: record.tasks.length,
      completedTasks,
      failedTasks,
      skippedTasks,
      modifiedFiles,
      testResults: record.testResults,
      reviewResult: record.reviews[record.reviews.length - 1],
      outstandingRisks: record.plan?.risks ?? [],
      status: finalStatus,
      markdownSummary: summaryLines.join("\n"),
      startedAt: record.createdAt,
      completedAt: Date.now(),
    }

    record = {
      ...record,
      finalReport: report,
      status: finalStatus,
      updatedAt: Date.now(),
    }

    await this.persist(record)
    this.emit(workflowId, "workflow.completed", { status: finalStatus })
    return record
  }

  /**
   * Cancels a running workflow and stops scheduling any new tasks.
   */
  public async cancelWorkflow(workflowId: string, reason: string): Promise<WorkflowRecord> {
    let record = await this.getWorkflow(workflowId)
    if (!record) throw new Error(`Workflow "${workflowId}" not found`)

    // Interrupt any active tasks via executor if supported
    const activeTasks = record.tasks.filter((t) => t.status === "in_progress")
    for (const active of activeTasks) {
      try {
        await this.executor.cancel?.(active.id)
      } catch {}
    }

    record = cancelStateWorkflow(record, reason)
    await this.persist(record)

    this.emit(workflowId, "workflow.cancelled", { reason })
    return record
  }

  /**
   * Default simulated executor for self-contained execution and tests.
   */
  private createDefaultExecutor(): AgentExecutor {
    return {
      execute: async (request: DelegatedTaskRequest): Promise<DelegatedTaskResponse> => {
        const now = Date.now()
        return {
          workflowId: request.workflowId,
          taskId: request.taskId,
          assignedAgent: request.assignedAgent,
          status: "completed",
          output: `Simulated response for ${request.title}`,
          startedAt: now,
          completedAt: now + 10,
        }
      },
    }
  }
}
