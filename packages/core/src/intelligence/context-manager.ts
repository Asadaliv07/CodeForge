import { Effect } from "effect"
import { collectProjectMetadata, type ProjectMetadata } from "./project-metadata.js"
import { loadProjectKnowledge, stripSensitiveSecrets, type ProjectKnowledge } from "./project-knowledge.js"
import type { WorkflowRecord, WorkflowTask } from "./workflow-types.js"
import { ContextAssembler } from "../context/assembly/context-assembler.js"
import type {
  AgentRole,
  AssembledContextPackage,
  AssemblyInput,
  AssemblyOptions,
  BudgetConfig,
  ContextSourceType,
  DiagnosticErrorInfo,
} from "../context/assembly/types.js"
import type { NormalizedModelCapabilities } from "../routing/types.js"
import type { RetrievalEngine } from "../context/retrieval/retrieval-engine.js"
import type { RetrievalResult } from "../context/retrieval/types.js"
import {
  classifyTaskIntent,
  resolveAgentStrategy,
  buildSpecializedAssemblyInput,
  type SpecializedContextData,
  type TaskCategory,
} from "../context/agent-context-strategy.js"

export interface AgentStrategyDiagnostics {
  readonly role: AgentRole
  readonly taskCategory: TaskCategory
  readonly strategyName: string
  readonly formulatedQuery: string
  readonly retrievalChannels: readonly ("lexical" | "symbol" | "structural")[]
  readonly channelWeights: { readonly lexical: number; readonly symbol: number; readonly structural: number }
  readonly primarySources: readonly ContextSourceType[]
  readonly excludedSources: readonly ContextSourceType[]
  readonly totalItemsConsidered: number
  readonly itemsIncludedCount: number
  readonly itemsExcludedCount: number
  readonly itemsTruncatedCount: number
  readonly estimatedTokensUsed: number
  readonly budgetCap: number
  readonly budgetUtilizationPercent: number
  readonly fallbackApplied: boolean
  readonly executionTimingsMs: {
    readonly strategySelectionMs: number
    readonly retrievalMs?: number
    readonly assemblyMs: number
    readonly totalMs: number
  }
}

export interface PrepareAgentContextOptions {
  readonly modelCapabilities?: Partial<NormalizedModelCapabilities>
  readonly budgetConfig?: BudgetConfig
  readonly retrievalResult?: RetrievalResult
  readonly retrievalEngine?: RetrievalEngine
  readonly projectId?: string
  readonly diagnosticErrors?: readonly DiagnosticErrorInfo[]
  readonly activeFile?: { path: string; content?: string; cursorLine?: number }
  readonly options?: AssemblyOptions
  readonly taskCategory?: TaskCategory
  readonly gitDiff?: string
  readonly modifiedFiles?: readonly string[]
  readonly symbolSignatures?: readonly { name: string; signature: string; filePath?: string }[]
  readonly testedFeatures?: readonly string[]
  readonly untestedFeatures?: readonly string[]
  readonly inferredArchitecturalNotes?: readonly string[]
  readonly verifiedTopologyNotes?: readonly string[]
}

export interface AgentContextPayload {
  readonly rolePromptSnippet: string
  readonly userRequest: string
  readonly taskTitle: string
  readonly taskDescription: string
  readonly affectedFiles: readonly string[]
  readonly dependencySummaries: readonly string[]
  readonly projectSummary: string
  readonly codingConventions: readonly string[]
  readonly formattedContext: string
  readonly assembledPackage?: AssembledContextPackage
  readonly totalEstimatedTokens?: number
  readonly strategyDiagnostics?: AgentStrategyDiagnostics
}

/**
 * Resolves a WorkflowTask's assigned agent identifier to an AgentRole literal.
 */
export function resolveAgentRole(assignedAgent?: string): AgentRole {
  const assignedStr = String(assignedAgent ?? "").toLowerCase()
  if (assignedStr.includes("architect")) return "architect"
  if (assignedStr.includes("developer")) return "developer"
  if (assignedStr.includes("debugger")) return "debugger"
  if (assignedStr.includes("reviewer")) return "reviewer"
  if (assignedStr.includes("tester")) return "tester"
  return "developer"
}

/**
 * Prepares a concise, focused context block for a delegated agent task.
 * Integrates Phase 7.6 role-aware & task-aware context strategies with
 * Phase 7.4 multi-channel retrieval and Phase 7.5 assembly & token budgeting.
 */
export async function prepareAgentContext(
  rootPath: string,
  record: WorkflowRecord,
  task: WorkflowTask,
  options?: PrepareAgentContextOptions,
): Promise<AgentContextPayload> {
  const startTime = performance.now()

  // 1. Fetch cached metadata and project knowledge
  let metadata: ProjectMetadata | undefined
  let knowledge: ProjectKnowledge | undefined

  try {
    metadata = await collectProjectMetadata(rootPath)
  } catch {}

  try {
    knowledge = await loadProjectKnowledge(rootPath)
  } catch {}

  // 2. Extract dependency summaries (outputs from completed prerequisite tasks)
  const dependencySummaries: string[] = []
  const completedDeps = record.tasks.filter((t) => task.dependencies.includes(t.id))
  for (const dep of completedDeps) {
    if (dep.result) {
      dependencySummaries.push(`Task "${dep.title}" (${dep.id}): ${dep.result}`)
    }
  }

  // 3. Project overview snippet
  const languages = metadata?.languages.map((l) => l.name).join(", ") ?? "TypeScript"
  const frameworks = metadata?.frameworks.join(", ") ?? "None detected"
  const packageManagers = metadata?.packageManagers.join(", ") ?? "bun"
  const projectSummary = `Languages: ${languages} | Frameworks: ${frameworks} | Package Manager: ${packageManagers}`

  // 4. Relevant conventions
  const conventions: string[] = []
  if (knowledge && knowledge.conventions.length > 0) {
    for (const c of knowledge.conventions.slice(0, 5)) {
      conventions.push(`[${c.category.toUpperCase()}] ${c.rule}: ${c.description}`)
    }
  }

  // 5. Construct tailored workflow context markdown header (envelope)
  const lines: string[] = []
  lines.push("### Workflow Context")
  lines.push(`- **Workflow ID:** \`${record.id}\``)

  if (task.affectedFiles.length > 0) {
    lines.push("\n### Target / Affected Files")
    for (const f of task.affectedFiles) {
      lines.push(`- \`${f}\``)
    }
  }

  if (dependencySummaries.length > 0) {
    lines.push("\n### Completed Prerequisites & Context")
    for (const d of dependencySummaries) {
      lines.push(`- ${stripSensitiveSecrets(d)}`)
    }
  }

  const baseWorkflowContext = [
    ...lines,
    `\n- **User Request:** ${stripSensitiveSecrets(record.userRequest)}`,
    `- **Task ID:** \`${task.id}\` — **${task.title}**`,
    `- **Project Stack:** ${projectSummary}`,
    conventions.length > 0
      ? `\n### Key Project Conventions\n${conventions.map((c) => `- ${stripSensitiveSecrets(c)}`).join("\n")}`
      : "",
  ]
    .filter(Boolean)
    .join("\n")

  const workflowEnvelope = lines.join("\n")

  // 6. Map agent identity to strongly-typed AgentRole & classify task intent
  const role: AgentRole = resolveAgentRole(task.assignedAgent)
  const taskCategory: TaskCategory =
    options?.taskCategory ?? classifyTaskIntent(task, record.userRequest, String(task.assignedAgent))

  // 7. Select specialized context strategy for role and task
  const strategySelectionStart = performance.now()
  const strategy = resolveAgentStrategy(role, taskCategory)
  const strategySelectionMs = Math.round((performance.now() - strategySelectionStart) * 100) / 100

  // 8. Formulate retrieval query
  const formulatedQuery = strategy.formulateRetrievalQuery(task, record.userRequest)

  // 9. Execute retrieval if retrievalEngine is provided and no static retrievalResult passed
  let retrievalResult = options?.retrievalResult
  let retrievalMs: number | undefined

  if (!retrievalResult && options?.retrievalEngine) {
    const retrievalStart = performance.now()
    try {
      const searchEffect = options.retrievalEngine.search({
        projectId: options.projectId ?? rootPath,
        query: formulatedQuery,
        limit: strategy.retrievalPreferences.maxCandidates,
        context: {
          currentFilePath:
            options.activeFile?.path ?? (task.affectedFiles.length > 0 ? task.affectedFiles[0] : undefined),
          taskRelatedFilePaths: task.affectedFiles,
        },
        options: {
          channels: strategy.retrievalPreferences.channels as any,
          channelWeights: strategy.retrievalPreferences.channelWeights,
          rrfK: strategy.retrievalPreferences.rrfK,
        },
      })
      retrievalResult = await Effect.runPromise(searchEffect as Effect.Effect<RetrievalResult, any, never>)
    } catch {
      // Continue gracefully without retrieval result if search fails
    }
    retrievalMs = Math.round((performance.now() - retrievalStart) * 100) / 100
  }

  // 10. Assemble specialized context package
  let assembledPackage: AssembledContextPackage | undefined
  let formattedContext = baseWorkflowContext
  let fallbackApplied = false
  const assemblyStart = performance.now()

  try {
    const specializedData: SpecializedContextData = {
      projectMetadata: metadata,
      projectKnowledge: knowledge,
      activeFile: options?.activeFile ?? (task.affectedFiles.length > 0 ? { path: task.affectedFiles[0] } : undefined),
      diagnosticErrors: options?.diagnosticErrors ?? (task.error ? [{ message: task.error }] : undefined),
      affectedFiles: task.affectedFiles,
      dependencies: task.dependencies,
      gitDiff: options?.gitDiff,
      modifiedFiles: options?.modifiedFiles,
      symbolSignatures: options?.symbolSignatures,
      testedFeatures: options?.testedFeatures,
      untestedFeatures: options?.untestedFeatures,
      inferredArchitecturalNotes: options?.inferredArchitecturalNotes,
      verifiedTopologyNotes: options?.verifiedTopologyNotes,
    }

    const assemblyInput = buildSpecializedAssemblyInput(
      role,
      record.userRequest,
      task,
      strategy,
      specializedData,
      retrievalResult,
      options?.options,
    )

    // Override with any user-supplied budget config or model capabilities
    const finalInput: AssemblyInput = {
      ...assemblyInput,
      modelCapabilities: options?.modelCapabilities,
      budgetConfig: options?.budgetConfig,
    }

    const assembler = new ContextAssembler()
    assembledPackage = assembler.assemble(finalInput)
    formattedContext = `${workflowEnvelope}\n\n---\n\n${assembledPackage.formattedContext}`
  } catch {
    // Graceful fallback to base workflow context
    formattedContext = baseWorkflowContext
    fallbackApplied = true
  }

  const assemblyMs = Math.round((performance.now() - assemblyStart) * 100) / 100
  const totalMs = Math.round((performance.now() - startTime) * 100) / 100

  // 11. Compile inspectable strategy diagnostics
  const strategyDiagnostics: AgentStrategyDiagnostics = {
    role,
    taskCategory,
    strategyName: strategy.strategyName,
    formulatedQuery,
    retrievalChannels: strategy.retrievalPreferences.channels,
    channelWeights: strategy.retrievalPreferences.channelWeights,
    primarySources: strategy.primarySourceTypes,
    excludedSources: strategy.excludedSourceTypes,
    totalItemsConsidered: assembledPackage?.diagnostics.totalCandidates ?? 0,
    itemsIncludedCount: assembledPackage?.itemsIncluded.length ?? 0,
    itemsExcludedCount: assembledPackage?.itemsExcluded.length ?? 0,
    itemsTruncatedCount: assembledPackage?.itemsTruncated.length ?? 0,
    estimatedTokensUsed: assembledPackage?.totalEstimatedTokens ?? 0,
    budgetCap: assembledPackage?.budget.maxContextTokens ?? 0,
    budgetUtilizationPercent: assembledPackage?.budget.maxContextTokens
      ? Math.round((assembledPackage.totalEstimatedTokens / assembledPackage.budget.maxContextTokens) * 1000) / 10
      : 0,
    fallbackApplied,
    executionTimingsMs: {
      strategySelectionMs,
      retrievalMs,
      assemblyMs,
      totalMs,
    },
  }

  return {
    rolePromptSnippet: `Assigned as CodeForge ${task.assignedAgent} for task ${task.id}`,
    userRequest: stripSensitiveSecrets(record.userRequest),
    taskTitle: task.title,
    taskDescription: stripSensitiveSecrets(task.description),
    affectedFiles: task.affectedFiles,
    dependencySummaries,
    projectSummary,
    codingConventions: conventions,
    formattedContext,
    assembledPackage,
    totalEstimatedTokens: assembledPackage?.totalEstimatedTokens,
    strategyDiagnostics,
  }
}
