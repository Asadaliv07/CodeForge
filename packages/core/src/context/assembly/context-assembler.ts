/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Core Assembler Engine
 *
 * Orchestrates candidate ingestion, sensitive secret redaction, token estimation,
 * role-aware prioritization, deduplication, budget knapsack selection, safe truncation,
 * and structured markdown rendering.
 */

import { Context, Effect, Layer } from "effect"
import { isSensitiveFile } from "../directory-scanner.js"
import { stripSensitiveSecrets } from "../../intelligence/project-knowledge.js"
import { OPENFORGE_AGENTS } from "../../intelligence/agent-definitions.js"
import { defaultTokenEstimator, type TokenEstimator } from "./token-estimator.js"
import { ContextBudgetManager } from "./context-budget.js"
import { BASE_SOURCE_PRIORITIES, calculateEffectivePriority, sortContextItems } from "./context-priority.js"
import { ContextDeduplicator } from "./context-deduplicator.js"
import { ContextTruncator } from "./context-truncator.js"
import { createProvenance, formatProvenanceAuditTable, formatProvenanceBadge } from "./context-provenance.js"
import { validateContextPackage } from "./context-validation.js"
import type {
  AssembledContextPackage,
  AssemblyDiagnostics,
  AssemblyInput,
  ContextItem,
  ContextSourceType,
  ExcludedContextItem,
  TruncatedItemRecord,
} from "./types.js"

export class ContextAssembler {
  private readonly estimator: TokenEstimator
  private readonly deduplicator: ContextDeduplicator
  private readonly truncator: ContextTruncator

  constructor(estimator: TokenEstimator = defaultTokenEstimator) {
    this.estimator = estimator
    this.deduplicator = new ContextDeduplicator()
    this.truncator = new ContextTruncator(estimator)
  }

  /**
   * Synchronously assembles a complete context package from input sources.
   */
  public assemble(input: AssemblyInput): AssembledContextPackage {
    const startTime = performance.now()
    const warnings: string[] = []

    // 1. Ingest candidate context items from all available sources
    const rawCandidates = this.ingestSources(input)

    // 2. Estimate tokens and calculate effective priority for each candidate
    const preparedItems: ContextItem[] = []
    for (const raw of rawCandidates) {
      // Security check: Drop any sensitive files or path traversal attempts immediately
      if (
        raw.sourcePath &&
        (isSensitiveFile(raw.sourcePath) || raw.sourcePath.includes("../") || raw.sourcePath.includes("..\\"))
      ) {
        continue
      }

      // Secret redaction
      const sanitizedContent = stripSensitiveSecrets(raw.content)
      const tokenCount = this.estimator.estimate(sanitizedContent, "auto")

      const itemWithoutPriority = {
        ...raw,
        content: sanitizedContent,
        estimatedTokens: tokenCount,
      }

      const effectivePriority = calculateEffectivePriority(itemWithoutPriority, input.role)

      preparedItems.push({
        ...itemWithoutPriority,
        effectivePriority,
      })
    }

    // 3. Sort candidates deterministically before deduplication
    const sortedCandidates = sortContextItems(preparedItems)

    // 4. Deduplicate items, preserving highest-priority occurrences
    const { uniqueItems, excludedDuplicates } = this.deduplicator.deduplicate(sortedCandidates)
    const itemsExcluded: ExcludedContextItem[] = [...excludedDuplicates]

    // 5. Initialize Context Budget Manager
    const budgetManager = new ContextBudgetManager(input.modelCapabilities, input.budgetConfig)
    for (const w of budgetManager.budgetWarnings) {
      warnings.push(w)
    }

    // 6. Selection Phase (Greedy knapsack with mandatory preservation and truncation)
    const itemsIncluded: ContextItem[] = []
    const itemsTruncated: TruncatedItemRecord[] = []

    const maxOptionalCount = input.options?.maxItems ?? 25
    let currentOptionalCount = 0
    const allowTruncation = input.options?.allowTruncation !== false

    for (const item of uniqueItems) {
      if (item.isMandatory) {
        // Mandatory items must be included
        budgetManager.allocateMandatory(item.estimatedTokens)
        itemsIncluded.push(item)
        continue
      }

      // Check hard-excluded source types from agent strategy
      if (input.options?.excludedSourceTypes && input.options.excludedSourceTypes.includes(item.sourceType)) {
        itemsExcluded.push({
          item,
          reason: "role_unrelated",
          details: `Source type strictly excluded by agent strategy: ${item.sourceType}`,
        })
        continue
      }

      // Check max item count bound
      if (currentOptionalCount >= maxOptionalCount) {
        itemsExcluded.push({
          item,
          reason: "budget_exhausted",
          details: `Maximum context items limit (${maxOptionalCount}) reached`,
        })
        continue
      }

      // Check priority threshold
      const minThreshold = input.options?.minPriorityThreshold ?? 0
      if (item.effectivePriority < minThreshold) {
        itemsExcluded.push({
          item,
          reason: "role_unrelated",
          details: `Effective priority (${item.effectivePriority}) below threshold (${minThreshold})`,
        })
        continue
      }

      // Try allocating in budget
      if (budgetManager.canFit(item.estimatedTokens)) {
        budgetManager.allocateOptional(item.estimatedTokens)
        itemsIncluded.push(item)
        currentOptionalCount++
        continue
      }

      // Item does not fit directly; attempt graceful truncation if permitted
      if (allowTruncation && budgetManager.remainingTokens >= 60) {
        const truncationOutcome = this.truncator.truncateToFit(item, budgetManager.remainingTokens)

        if (truncationOutcome && budgetManager.canFit(truncationOutcome.truncatedItem.estimatedTokens)) {
          budgetManager.allocateOptional(truncationOutcome.truncatedItem.estimatedTokens)
          itemsIncluded.push(truncationOutcome.truncatedItem)
          itemsTruncated.push(truncationOutcome.record)
          currentOptionalCount++
          continue
        }
      }

      // Cannot fit and cannot truncate
      itemsExcluded.push({
        item,
        reason: "budget_exhausted",
        details: `Item requires ${item.estimatedTokens} tokens; only ${budgetManager.remainingTokens} remain in budget`,
      })
    }

    // 7. Format structured markdown output
    const formattedContext = this.formatMarkdown(input, itemsIncluded, itemsTruncated)

    // 8. Re-estimate total tokens of final formatted output
    const totalEstimatedTokens = this.estimator.estimate(formattedContext, "markdown")

    const durationMs = Math.round((performance.now() - startTime) * 100) / 100

    const diagnostics: AssemblyDiagnostics = {
      totalCandidates: rawCandidates.length,
      deduplicatedCandidates: uniqueItems.length,
      includedCount: itemsIncluded.length,
      excludedCount: itemsExcluded.length,
      truncatedCount: itemsTruncated.length,
      durationMs,
      warnings,
    }

    const pkg: AssembledContextPackage = {
      formattedContext,
      totalEstimatedTokens,
      budget: budgetManager.toSnapshot(),
      itemsIncluded,
      itemsExcluded,
      itemsTruncated,
      provenanceTrail: itemsIncluded.map((it) => it.provenance),
      role: input.role,
      diagnostics,
      generatedAt: Date.now(),
    }

    // 9. Validate final package integrity
    const validation = validateContextPackage(pkg)
    if (!validation.isValid) {
      warnings.push(...validation.errors)
    }
    for (const w of validation.warnings) {
      warnings.push(w)
    }

    return pkg
  }

  /**
   * Effect-TS wrapper for context assembly.
   */
  public assembleEffect(input: AssemblyInput): Effect.Effect<AssembledContextPackage, Error> {
    const self = this
    return Effect.sync(() => self.assemble(input))
  }

  // ==========================================================================
  // INGESTION LOGIC
  // ==========================================================================

  private ingestSources(input: AssemblyInput): Array<Omit<ContextItem, "effectivePriority" | "estimatedTokens">> {
    const candidates: Array<Omit<ContextItem, "effectivePriority" | "estimatedTokens">> = []

    // 1. System instructions
    if (input.systemInstructions && input.systemInstructions.trim().length > 0) {
      candidates.push({
        id: "system-instructions",
        sourceType: "system_instruction",
        title: "System Instructions",
        content: input.systemInstructions.trim(),
        basePriority: BASE_SOURCE_PRIORITIES.system_instruction,
        isMandatory: true,
        provenance: createProvenance("system_instruction", "system", { originChannel: "system" }),
        dedupKey: "instruction:system",
        truncationStatus: "none",
      })
    }

    // 2. Agent role prompt / instructions
    const agentDef = OPENFORGE_AGENTS.find((a) => a.id === input.role)
    if (agentDef && agentDef.system) {
      candidates.push({
        id: `agent-role-${input.role}`,
        sourceType: "agent_instruction",
        title: `CodeForge ${agentDef.name} Persona & Responsibilities`,
        content: agentDef.system,
        basePriority: BASE_SOURCE_PRIORITIES.agent_instruction,
        isMandatory: true,
        provenance: createProvenance("agent_instruction", input.role, { originChannel: "system" }),
        dedupKey: `instruction:agent:${input.role}`,
        truncationStatus: "none",
      })
    }

    // 3. User request / goal
    if (input.userRequest && input.userRequest.trim().length > 0) {
      candidates.push({
        id: "user-request",
        sourceType: "user_request",
        title: "User Request & Objective",
        content: input.userRequest.trim(),
        basePriority: BASE_SOURCE_PRIORITIES.user_request,
        isMandatory: true,
        provenance: createProvenance("user_request", "prompt", { originChannel: "direct" }),
        dedupKey: "task:user_request",
        truncationStatus: "none",
      })
    }

    // 4. Delegated workflow task
    if (input.task) {
      const taskBody = [
        `**Task ID:** \`${input.task.id}\` — **${input.task.title}**`,
        `**Assigned Agent:** ${input.task.assignedAgent}`,
        `**Instructions:** ${input.task.description}`,
      ].join("\n")

      candidates.push({
        id: `task-${input.task.id}`,
        sourceType: "task_instruction",
        title: `Assigned Task: ${input.task.title}`,
        content: taskBody,
        basePriority: BASE_SOURCE_PRIORITIES.task_instruction,
        isMandatory: true,
        provenance: createProvenance("task_instruction", input.task.id, { originChannel: "workspace" }),
        dedupKey: `task:${input.task.id}`,
        truncationStatus: "none",
      })

      // Task dependencies
      if (input.task.dependencies && input.task.dependencies.length > 0) {
        candidates.push({
          id: `task-deps-${input.task.id}`,
          sourceType: "dependency_graph",
          title: `Completed Prerequisites for Task ${input.task.id}`,
          content: input.task.dependencies.map((d) => `- Completed prerequisite: \`${d}\``).join("\n"),
          basePriority: BASE_SOURCE_PRIORITIES.dependency_graph,
          isMandatory: false,
          provenance: createProvenance("dependency_graph", input.task.id, { originChannel: "workspace" }),
          dedupKey: `deps:${input.task.id}`,
          truncationStatus: "none",
        })
      }
    }

    // 5. Diagnostic / compiler errors
    if (input.diagnosticErrors && input.diagnosticErrors.length > 0) {
      input.diagnosticErrors.forEach((err, idx) => {
        const errorContent = [
          err.code ? `**Error Code:** \`${err.code}\`` : "",
          err.file ? `**File:** \`${err.file}\`${err.line ? ` (Line ${err.line})` : ""}` : "",
          `**Message:** ${err.message}`,
          err.stackTrace ? `\`\`\`\n${err.stackTrace}\n\`\`\`` : "",
        ]
          .filter(Boolean)
          .join("\n")

        candidates.push({
          id: `diagnostic-error-${idx}`,
          sourceType: "diagnostic_error",
          sourcePath: err.file,
          title: `Diagnostic Error: ${err.code ?? `Error #${idx + 1}`}`,
          content: errorContent,
          basePriority: BASE_SOURCE_PRIORITIES.diagnostic_error,
          isMandatory: false,
          provenance: createProvenance("diagnostic_error", err.code ?? `error-${idx}`, { originChannel: "direct" }),
          dedupKey: `error:${err.code ?? err.message}`,
          truncationStatus: "none",
        })
      })
    }

    // 6. Active focused file
    if (input.activeFile && input.activeFile.path) {
      const activeContent = input.activeFile.content ?? `// File: ${input.activeFile.path} (currently active)`
      candidates.push({
        id: `active-file-${input.activeFile.path}`,
        sourceType: "active_file",
        sourcePath: input.activeFile.path,
        title: `Active Editor File: ${input.activeFile.path}`,
        content: activeContent,
        basePriority: BASE_SOURCE_PRIORITIES.active_file,
        isMandatory: false,
        provenance: createProvenance("active_file", input.activeFile.path, { originChannel: "direct" }),
        dedupKey: `file:${input.activeFile.path}`,
        truncationStatus: "none",
        metadata: {
          isFullFile: true,
          cursorLine: input.activeFile.cursorLine,
        },
      })
    }

    // 7. Hybrid retrieval results (Phase 7.4)
    if (input.retrievalResult && input.retrievalResult.results.length > 0) {
      for (const item of input.retrievalResult.results) {
        const relPath = item.candidate.filePath
        const isTest = relPath.includes(".test.") || relPath.includes(".spec.")
        const sourceType: ContextSourceType = isTest
          ? "related_test"
          : item.candidate.symbolName !== undefined
            ? "symbol_definition"
            : "retrieved_file"

        const content = item.candidate.snippet ?? item.candidate.symbolName ?? relPath
        const relevance = item.score

        candidates.push({
          id: `retrieval-${item.rank}-${relPath}`,
          sourceType,
          sourcePath: relPath,
          title: `${sourceType === "related_test" ? "Test Suite" : "Retrieved Source"}: ${relPath}`,
          content: content.trim(),
          basePriority: isTest ? BASE_SOURCE_PRIORITIES.related_test : BASE_SOURCE_PRIORITIES.retrieved_file,
          relevanceScore: relevance,
          isMandatory: false,
          provenance: createProvenance(sourceType, relPath, {
            originChannel: item.candidate.source ?? "lexical",
            relevanceScore: relevance,
            matchedTerms: item.explanation.matchedQueryTerms,
          }),
          dedupKey: `file:${relPath}`,
          truncationStatus: "none",
          metadata: {
            rank: item.rank,
            isExactMatch: item.explanation.exactSymbolMatch || item.explanation.exactIdentifierMatch,
            explanationSummary: item.explanation.summary,
          },
        })
      }
    }

    // 8. Project knowledge: Technical decisions (ADRs)
    if (input.projectKnowledge && input.projectKnowledge.decisions.length > 0) {
      const activeDecisions = input.projectKnowledge.decisions.filter(
        (d) => d.status === "accepted" || d.status === "proposed",
      )

      activeDecisions.slice(0, 5).forEach((d) => {
        const body = `**[${d.id}] ${d.title}** (${d.status.toUpperCase()})\n- **Context:** ${d.context}\n- **Decision:** ${d.decision}\n- **Consequences:** ${d.consequences}`
        candidates.push({
          id: `adr-${d.id}`,
          sourceType: "architecture_decision",
          title: `Architecture Decision: [${d.id}] ${d.title}`,
          content: body,
          basePriority: BASE_SOURCE_PRIORITIES.architecture_decision,
          isMandatory: false,
          provenance: createProvenance("architecture_decision", d.id, { originChannel: "knowledge" }),
          dedupKey: `adr:${d.id}`,
          truncationStatus: "none",
        })
      })
    }

    // 9. Project knowledge: Coding conventions
    if (input.projectKnowledge && input.projectKnowledge.conventions.length > 0) {
      const conventionsText = input.projectKnowledge.conventions
        .slice(0, 8)
        .map((c) => `- **[${c.category.toUpperCase()}]** ${c.rule}: ${c.description}`)
        .join("\n")

      candidates.push({
        id: "project-conventions",
        sourceType: "project_convention",
        title: "Coding Conventions & Guidelines",
        content: conventionsText,
        basePriority: BASE_SOURCE_PRIORITIES.project_convention,
        isMandatory: false,
        provenance: createProvenance("project_convention", "conventions", { originChannel: "knowledge" }),
        dedupKey: "knowledge:conventions",
        truncationStatus: "none",
      })
    }

    // 10. Project topology metadata
    if (input.projectMetadata) {
      const langs = input.projectMetadata.languages?.map((l) => l.name).join(", ") ?? ""
      const frameworks = input.projectMetadata.frameworks?.join(", ") ?? ""
      const pkgManagers = input.projectMetadata.packageManagers?.join(", ") ?? ""

      const topologyText = [
        `- **Languages:** ${langs || "TypeScript"}`,
        `- **Frameworks:** ${frameworks || "None detected"}`,
        `- **Package Manager:** ${pkgManagers || "bun"}`,
        input.projectMetadata.entryPoints?.length
          ? `- **Entrypoints:** ${input.projectMetadata.entryPoints.map((e: string) => `\`${e}\``).join(", ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n")

      candidates.push({
        id: "project-topology",
        sourceType: "project_topology",
        title: "Project Technology & Workspace Stack",
        content: topologyText,
        basePriority: BASE_SOURCE_PRIORITIES.project_topology,
        isMandatory: false,
        provenance: createProvenance("project_topology", "topology", { originChannel: "workspace" }),
        dedupKey: "metadata:topology",
        truncationStatus: "none",
      })
    }

    // 11. Custom items
    if (input.customItems && input.customItems.length > 0) {
      for (const custom of input.customItems) {
        candidates.push({
          id: custom.id,
          sourceType: custom.sourceType,
          sourcePath: custom.sourcePath,
          title: custom.title,
          content: custom.content,
          basePriority: custom.basePriority,
          relevanceScore: custom.relevanceScore,
          isMandatory: custom.isMandatory,
          provenance: custom.provenance,
          dedupKey: custom.dedupKey,
          truncationStatus: custom.truncationStatus,
          metadata: custom.metadata,
        })
      }
    }

    return candidates
  }

  // ==========================================================================
  // FORMATTING LOGIC
  // ==========================================================================

  private formatMarkdown(
    input: AssemblyInput,
    items: readonly ContextItem[],
    truncated: readonly TruncatedItemRecord[],
  ): string {
    const lines: string[] = []

    // 1. Header Banner
    const roleName = (input.role ?? "developer").toUpperCase()
    lines.push(`# CodeForge Context Package — [Role: ${roleName}]`)
    lines.push(`*Generated for CodeForge Agent Orchestration | Deterministic Token-Budgeted Context*\n`)

    // Group items logically
    const mandatory = items.filter((it) => it.isMandatory)
    const diagnostics = items.filter((it) => it.sourceType === "diagnostic_error")
    const codeFiles = items.filter(
      (it) => it.sourceType === "active_file" || it.sourceType === "retrieved_file" || it.sourceType === "related_test",
    )
    const symbols = items.filter((it) => it.sourceType === "symbol_definition" || it.sourceType === "exact_symbol")
    const projectContext = items.filter(
      (it) =>
        it.sourceType === "architecture_decision" ||
        it.sourceType === "project_convention" ||
        it.sourceType === "project_topology" ||
        it.sourceType === "dependency_graph",
    )
    const otherItems = items.filter(
      (it) =>
        !it.isMandatory &&
        it.sourceType !== "diagnostic_error" &&
        !codeFiles.includes(it) &&
        !symbols.includes(it) &&
        !projectContext.includes(it),
    )

    // 2. Mandatory Instructions & Objectives
    if (mandatory.length > 0) {
      lines.push(`## 1. Instructions & Task Objective`)
      for (const m of mandatory) {
        lines.push(`### ${m.title} ${formatProvenanceBadge(m)}`)
        lines.push(m.content)
        lines.push("")
      }
    }

    // 3. Diagnostics & Errors (Crucial for Debugger / Tester)
    if (diagnostics.length > 0) {
      lines.push(`## 2. Active Diagnostics & Error Signals`)
      for (const d of diagnostics) {
        lines.push(`### ${d.title} ${formatProvenanceBadge(d)}`)
        lines.push(d.content)
        lines.push("")
      }
    }

    // 4. Source Files & Implementations
    if (codeFiles.length > 0) {
      lines.push(`## ${diagnostics.length > 0 ? "3" : "2"}. Relevant Source Code & Implementations`)
      for (const f of codeFiles) {
        const badge = formatProvenanceBadge(f)
        lines.push(`### File: \`${f.sourcePath ?? f.title}\` ${badge}`)
        const ext = f.sourcePath?.split(".").pop() ?? "ts"
        lines.push(`\`\`\`${ext}\n${f.content}\n\`\`\`\n`)
      }
    }

    // 5. Symbols & Signatures
    if (symbols.length > 0) {
      lines.push(`## Component & Symbol Signatures`)
      for (const s of symbols) {
        lines.push(`### ${s.title} ${formatProvenanceBadge(s)}`)
        lines.push(`\`\`\`ts\n${s.content}\n\`\`\`\n`)
      }
    }

    // 6. Architecture, Conventions & Project Metadata
    if (projectContext.length > 0) {
      lines.push(`## Project Architecture, Decisions & Conventions`)
      for (const p of projectContext) {
        lines.push(`### ${p.title} ${formatProvenanceBadge(p)}`)
        lines.push(p.content)
        lines.push("")
      }
    }

    // 7. Other supplemental items
    if (otherItems.length > 0) {
      lines.push(`## Supplemental Context`)
      for (const o of otherItems) {
        lines.push(`### ${o.title} ${formatProvenanceBadge(o)}`)
        lines.push(o.content)
        lines.push("")
      }
    }

    // 8. Optional Provenance Audit Trail
    if (input.options?.includeProvenanceFooter === true) {
      lines.push(`## Context Provenance & Audit Trail`)
      lines.push(formatProvenanceAuditTable(items))
      lines.push("")
    }

    return lines.join("\n").trim()
  }
}

// Default singleton instance
export const defaultContextAssembler = new ContextAssembler()

// ============================================================================
// EFFECT-TS SERVICE & LAYER
// ============================================================================

export class ContextAssemblerService extends Context.Service<ContextAssemblerService, ContextAssembler>()(
  "@openforge/context/ContextAssembler",
) {}

export const contextAssemblerLayer = Layer.succeed(ContextAssemblerService, defaultContextAssembler)
