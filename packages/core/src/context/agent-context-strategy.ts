/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.6 — Specialized Agent Context Integration
 *
 * Implements role-aware, task-aware context strategies for all five specialized
 * OpenForge agents: Architect, Developer, Debugger, Reviewer, and Tester.
 */

import { stripSensitiveSecrets } from "../intelligence/project-knowledge.js"
import type { ProjectKnowledge } from "../intelligence/project-knowledge.js"
import type { ProjectMetadata } from "../intelligence/project-metadata.js"
import type { WorkflowTask } from "../intelligence/workflow-types.js"
import { createProvenance } from "./assembly/context-provenance.js"
import { BASE_SOURCE_PRIORITIES } from "./assembly/context-priority.js"
import type {
  AgentRole,
  AssemblyInput,
  AssemblyOptions,
  ContextItem,
  ContextSourceType,
  DiagnosticErrorInfo,
} from "./assembly/types.js"
import type { RetrievalChannel, RetrievalResult } from "./retrieval/types.js"

// ============================================================================
// 1. TASK INTENT & CATEGORY CLASSIFICATION
// ============================================================================

export type TaskCategory =
  | "architecture"
  | "implementation"
  | "bug_investigation"
  | "code_review"
  | "testing"
  | "general"

const BUG_KEYWORDS = [
  "error",
  "bug",
  "fix",
  "crash",
  "exception",
  "traceback",
  "failure",
  "failing",
  "fail",
  "diagnostic",
  "diagnose",
  "debug",
  "debugger",
  "reproduce",
  "investigate error",
]

const REVIEW_KEYWORDS = [
  "review",
  "code review",
  "audit",
  "diff",
  "pr",
  "pull request",
  "inspect changes",
  "regression check",
  "quality gate",
]

const ARCHITECTURE_KEYWORDS = [
  "architect",
  "architecture",
  "architectural",
  "system design",
  "specification",
  "planning",
  "topology",
  "adr",
  "boundaries",
  "boundary",
  "modular",
  "refactor architecture",
  "dependency graph",
]

const TEST_KEYWORDS = [
  "test",
  "testing",
  "tests",
  "test suite",
  "test coverage",
  "coverage",
  "unit test",
  "integration test",
  "e2e",
  "assert",
  "assertion",
  "fixture",
  "mock",
]

const IMPLEMENTATION_KEYWORDS = [
  "implement",
  "implementation",
  "feature",
  "add",
  "build",
  "create",
  "refactor",
  "update",
  "extend",
  "develop",
  "code",
]

const NEGATED_TEST_PATTERN = /(?:do not|don'?t|skip|without|never|no)\s+(?:write\s+|create\s+|add\s+|run\s+)?tests?\b/i
const NEGATED_REVIEW_PATTERN = /(?:do not|don'?t|skip|without|never|no)\s+(?:do\s+|run\s+)?reviews?\b/i
const NEGATED_ARCH_PATTERN =
  /(?:do not|don'?t|skip|without|never|no)\s+(?:redesign|rearchitect|change\s+architecture)\b/i
const NEGATED_REFACTOR_PATTERN = /(?:do not|don'?t|skip|without|never|no)\s+refactor(?:ing)?\b/i

function matchesKeyword(text: string, kw: string): boolean {
  if (kw.includes(" ")) {
    return text.includes(kw)
  }
  const regex = new RegExp(`\\b${kw}\\b`, "i")
  return regex.test(text)
}

/**
 * Deterministically classifies a task into an intent category.
 * Respects explicit error signals, role affinities, word boundaries, and negated instructions.
 */
export function classifyTaskIntent(
  task: {
    readonly title: string
    readonly description: string
    readonly error?: string
    readonly affectedFiles?: readonly string[]
    readonly assignedAgent?: string
  },
  userRequest?: string,
  assignedAgentOverride?: string,
): TaskCategory {
  // 1. Explicit error presence always triggers bug investigation
  if (task.error && task.error.trim().length > 0) {
    return "bug_investigation"
  }

  const combinedText = [task.title, task.description, userRequest ?? "", ...(task.affectedFiles ?? [])]
    .join(" ")
    .toLowerCase()

  const assignedStr = String(assignedAgentOverride ?? task.assignedAgent ?? "").toLowerCase()

  // Detect negated instructions
  const isTestingNegated = NEGATED_TEST_PATTERN.test(combinedText)
  const isReviewNegated = NEGATED_REVIEW_PATTERN.test(combinedText)
  const isArchNegated = NEGATED_ARCH_PATTERN.test(combinedText)
  const isRefactorNegated = NEGATED_REFACTOR_PATTERN.test(combinedText)

  // 2. Role-affinity prioritization when explicit agent is assigned
  if (
    assignedStr.includes("reviewer") &&
    !isReviewNegated &&
    REVIEW_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))
  ) {
    return "code_review"
  }
  if (assignedStr.includes("tester") && !isTestingNegated) {
    const hasTestFiles = (task.affectedFiles ?? []).some(
      (f) => f.includes(".test.") || f.includes(".spec.") || f.includes("/test/"),
    )
    if (hasTestFiles || TEST_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
      return "testing"
    }
  }
  if (
    assignedStr.includes("architect") &&
    !isArchNegated &&
    ARCHITECTURE_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))
  ) {
    return "architecture"
  }
  if (assignedStr.includes("debugger") && BUG_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
    return "bug_investigation"
  }

  // 3. General keyword matching with negation guards
  if (BUG_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
    return "bug_investigation"
  }

  if (!isReviewNegated && REVIEW_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
    return "code_review"
  }

  if (!isArchNegated && ARCHITECTURE_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
    return "architecture"
  }

  const hasTestFiles = (task.affectedFiles ?? []).some(
    (f) => f.includes(".test.") || f.includes(".spec.") || f.includes("/test/"),
  )
  if (!isTestingNegated && (hasTestFiles || TEST_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw)))) {
    return "testing"
  }

  if (IMPLEMENTATION_KEYWORDS.some((kw) => matchesKeyword(combinedText, kw))) {
    // If refactor is explicitly negated and only refactor was matched, continue
    if (
      isRefactorNegated &&
      !combinedText.includes("implement") &&
      !combinedText.includes("add") &&
      !combinedText.includes("build") &&
      !combinedText.includes("create")
    ) {
      return "general"
    }
    return "implementation"
  }

  return "general"
}

// ============================================================================
// 2. SPECIALIZED CONTEXT STRATEGY INTERFACE & TYPES
// ============================================================================

export interface SpecializedContextData {
  readonly projectMetadata?: Partial<ProjectMetadata>
  readonly projectKnowledge?: ProjectKnowledge
  readonly activeFile?: { path: string; content?: string; cursorLine?: number }
  readonly diagnosticErrors?: readonly DiagnosticErrorInfo[]
  readonly affectedFiles?: readonly string[]
  readonly dependencies?: readonly string[]
  readonly gitDiff?: string
  readonly modifiedFiles?: readonly string[]
  readonly verifiedTopologyNotes?: readonly string[]
  readonly inferredArchitecturalNotes?: readonly string[]
  readonly symbolSignatures?: readonly { name: string; signature: string; filePath?: string }[]
  readonly testedFeatures?: readonly string[]
  readonly untestedFeatures?: readonly string[]
}

export interface AgentContextStrategy {
  readonly role: AgentRole
  readonly strategyName: string
  readonly taskCategory: TaskCategory
  readonly primarySourceTypes: readonly ContextSourceType[]
  readonly secondarySourceTypes: readonly ContextSourceType[]
  readonly excludedSourceTypes: readonly ContextSourceType[]
  readonly retrievalPreferences: {
    readonly channels: readonly RetrievalChannel[]
    readonly channelWeights: {
      readonly lexical: number
      readonly symbol: number
      readonly structural: number
    }
    readonly rrfK: number
    readonly maxCandidates: number
  }
  readonly priorityOverrides: Partial<Record<ContextSourceType, number>>
  readonly minPriorityThreshold: number
  readonly assemblyOptions: AssemblyOptions
  readonly formulateRetrievalQuery: (
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ) => string
  readonly buildSpecializedItems: (
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ) => readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[]
}

// ============================================================================
// 3. ARCHITECT AGENT CONTEXT STRATEGY
// ============================================================================

export class ArchitectContextStrategy implements AgentContextStrategy {
  public readonly role: AgentRole = "architect"
  public readonly strategyName = "OpenForgeArchitectContextStrategy"

  constructor(public readonly taskCategory: TaskCategory = "architecture") {}

  public readonly primarySourceTypes: readonly ContextSourceType[] = [
    "project_topology",
    "architecture_decision",
    "dependency_graph",
    "project_convention",
    "import_export_relation",
  ]

  public readonly secondarySourceTypes: readonly ContextSourceType[] = [
    "retrieved_file",
    "user_request",
    "task_instruction",
  ]

  public readonly excludedSourceTypes: readonly ContextSourceType[] = ["diagnostic_error"]

  public readonly retrievalPreferences = {
    channels: ["lexical", "symbol", "structural"] as const,
    channelWeights: {
      lexical: 0.35,
      symbol: 0.25,
      structural: 0.4, // Strong structural emphasis for architecture
    },
    rrfK: 60,
    maxCandidates: 15,
  }

  public readonly priorityOverrides: Partial<Record<ContextSourceType, number>> = {
    project_topology: 200,
    architecture_decision: 180,
    dependency_graph: 140,
    project_convention: 90,
    diagnostic_error: -150,
  }

  public readonly minPriorityThreshold = 250

  public readonly assemblyOptions: AssemblyOptions = {
    maxItems: 20,
    allowTruncation: true,
    minPriorityThreshold: 250,
  }

  public formulateRetrievalQuery(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ): string {
    const tokens: string[] = []
    if (task.affectedFiles && task.affectedFiles.length > 0) {
      tokens.push(...task.affectedFiles.map((f) => f.split("/").pop() ?? f))
    }
    tokens.push(task.title)
    tokens.push("architecture module boundary interface config")
    return tokens.join(" ").slice(0, 200)
  }

  public buildSpecializedItems(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ): readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] {
    const items: (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] = []

    // 1. Verified Project Topology Item (distinguished from inferred conclusions)
    const verifiedLangs = data.projectMetadata?.languages?.map((l) => l.name).join(", ") ?? "TypeScript"
    const verifiedFw = data.projectMetadata?.frameworks?.join(", ") ?? "None"
    const verifiedPkg = data.projectMetadata?.packageManagers?.join(", ") ?? "bun"
    const entrypoints =
      data.projectMetadata?.entryPoints?.map((e: string) => `\`${e}\``).join(", ") ?? "Standard entrypoints"

    const verifiedContent = [
      "### Verified Repository Topology",
      `- **Languages:** ${verifiedLangs}`,
      `- **Frameworks:** ${verifiedFw}`,
      `- **Package Manager:** ${verifiedPkg}`,
      `- **Discovered Entrypoints:** ${entrypoints}`,
      data.verifiedTopologyNotes?.length
        ? `\n**Topology Notes:**\n${data.verifiedTopologyNotes.map((n) => `- ${n}`).join("\n")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n")

    items.push({
      id: "verified-project-topology",
      sourceType: "project_topology",
      title: "Verified Repository Topology & Structure",
      content: stripSensitiveSecrets(verifiedContent),
      basePriority: BASE_SOURCE_PRIORITIES.project_topology + 50,
      isMandatory: false,
      provenance: createProvenance("project_topology", "topology:verified", { originChannel: "workspace" }),
      dedupKey: "metadata:topology:verified",
      truncationStatus: "none",
      metadata: {
        isVerifiedTopology: true,
      },
    })

    // 2. Inferred Architectural Scope (clearly flagged as inferred hypotheses)
    const inferredLines: string[] = [
      "> [!NOTE] Inferred Architectural Scope (Derived from User Specification; unverified until implementation begins)",
      `- **Target Objective:** ${stripSensitiveSecrets(userRequest)}`,
      `- **Architectural Task:** ${stripSensitiveSecrets(task.title)}`,
      `- **Scope Summary:** ${stripSensitiveSecrets(task.description)}`,
    ]

    if (data.inferredArchitecturalNotes && data.inferredArchitecturalNotes.length > 0) {
      inferredLines.push("\n**Inferred Architectural Hypotheses:**")
      for (const note of data.inferredArchitecturalNotes) {
        inferredLines.push(`- ${stripSensitiveSecrets(note)}`)
      }
    }

    items.push({
      id: "inferred-architectural-scope",
      sourceType: "architecture_decision",
      title: "Inferred Architectural Scope & Constraints",
      content: inferredLines.join("\n"),
      basePriority: BASE_SOURCE_PRIORITIES.architecture_decision + 30,
      isMandatory: false,
      provenance: createProvenance("architecture_decision", "scope:inferred", { originChannel: "knowledge" }),
      dedupKey: "metadata:architecture:inferred",
      truncationStatus: "none",
      metadata: {
        isInferredArchitecture: true,
      },
    })

    return items
  }
}

// ============================================================================
// 4. DEVELOPER AGENT CONTEXT STRATEGY
// ============================================================================

export class DeveloperContextStrategy implements AgentContextStrategy {
  public readonly role: AgentRole = "developer"
  public readonly strategyName = "OpenForgeDeveloperContextStrategy"

  constructor(public readonly taskCategory: TaskCategory = "implementation") {}

  public readonly primarySourceTypes: readonly ContextSourceType[] = [
    "active_file",
    "exact_symbol",
    "retrieved_file",
    "symbol_definition",
    "related_test",
    "import_export_relation",
  ]

  public readonly secondarySourceTypes: readonly ContextSourceType[] = [
    "project_convention",
    "dependency_graph",
    "task_instruction",
  ]

  public readonly excludedSourceTypes: readonly ContextSourceType[] = [
    "project_topology", // Exclude abstract repository topology to save token budget
  ]

  public readonly retrievalPreferences = {
    channels: ["lexical", "symbol", "structural"] as const,
    channelWeights: {
      lexical: 0.3,
      symbol: 0.5, // Strong symbol channel weight for implementation
      structural: 0.2,
    },
    rrfK: 60,
    maxCandidates: 25,
  }

  public readonly priorityOverrides: Partial<Record<ContextSourceType, number>> = {
    exact_symbol: 160,
    active_file: 140,
    retrieved_file: 110,
    symbol_definition: 90,
    related_test: 80,
    project_topology: -120,
  }

  public readonly minPriorityThreshold = 300

  public readonly assemblyOptions: AssemblyOptions = {
    maxItems: 30,
    allowTruncation: true,
    minPriorityThreshold: 300,
  }

  public formulateRetrievalQuery(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ): string {
    const tokens: string[] = []
    if (task.affectedFiles && task.affectedFiles.length > 0) {
      tokens.push(...task.affectedFiles.map((f) => f.split("/").pop() ?? f))
    }
    // Extract possible identifier tokens from task title & description
    const identifierMatches = (task.title + " " + task.description).match(/\b[A-Za-z0-9_]{3,30}\b/g)
    if (identifierMatches) {
      tokens.push(...identifierMatches.slice(0, 8))
    }
    return tokens.join(" ").slice(0, 200)
  }

  public buildSpecializedItems(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ): readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] {
    const items: (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] = []

    // Inject explicit symbol signatures if available
    if (data.symbolSignatures && data.symbolSignatures.length > 0) {
      const sigLines = ["### Target Symbol Signatures & Contracts"]
      for (const sig of data.symbolSignatures) {
        sigLines.push(`\`\`\`typescript\n// ${sig.filePath ?? "symbol"}\n${sig.signature}\n\`\`\``)
      }

      items.push({
        id: "developer-target-symbols",
        sourceType: "exact_symbol",
        title: "Target Symbol Signatures & Contracts",
        content: sigLines.join("\n"),
        basePriority: BASE_SOURCE_PRIORITIES.exact_symbol + 80,
        isMandatory: false,
        provenance: createProvenance("exact_symbol", "symbols:target", { originChannel: "symbol" }),
        dedupKey: "symbols:developer:signatures",
        truncationStatus: "none",
        metadata: {
          isExactMatch: true,
        },
      })
    }

    return items
  }
}

// ============================================================================
// 5. DEBUGGER AGENT CONTEXT STRATEGY
// ============================================================================

export class DebuggerContextStrategy implements AgentContextStrategy {
  public readonly role: AgentRole = "debugger"
  public readonly strategyName = "OpenForgeDebuggerContextStrategy"

  constructor(public readonly taskCategory: TaskCategory = "bug_investigation") {}

  public readonly primarySourceTypes: readonly ContextSourceType[] = [
    "diagnostic_error",
    "active_file",
    "related_test",
    "exact_symbol",
    "retrieved_file",
  ]

  public readonly secondarySourceTypes: readonly ContextSourceType[] = [
    "dependency_graph",
    "project_convention",
    "task_instruction",
  ]

  public readonly excludedSourceTypes: readonly ContextSourceType[] = ["project_topology", "architecture_decision"]

  public readonly retrievalPreferences = {
    channels: ["lexical", "symbol", "structural"] as const,
    channelWeights: {
      lexical: 0.45, // Error codes and messages are heavily lexical
      symbol: 0.35, // Symbols from stack trace
      structural: 0.2,
    },
    rrfK: 50,
    maxCandidates: 20,
  }

  public readonly priorityOverrides: Partial<Record<ContextSourceType, number>> = {
    diagnostic_error: 250,
    active_file: 130,
    related_test: 120,
    exact_symbol: 90,
    project_topology: -150,
    architecture_decision: -100,
  }

  public readonly minPriorityThreshold = 250

  public readonly assemblyOptions: AssemblyOptions = {
    maxItems: 25,
    allowTruncation: true,
    minPriorityThreshold: 250,
  }

  public formulateRetrievalQuery(
    task: { id: string; title: string; description: string; error?: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ): string {
    const tokens: string[] = []
    if (task.error) {
      tokens.push(task.error.slice(0, 100))
    }
    if (task.affectedFiles && task.affectedFiles.length > 0) {
      tokens.push(...task.affectedFiles.map((f) => f.split("/").pop() ?? f))
    }
    tokens.push(task.title)
    return tokens.join(" ").slice(0, 200)
  }

  public buildSpecializedItems(
    task: { id: string; title: string; description: string; error?: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ): readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] {
    const items: (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] = []

    // 1. Reported Error(s) and Verified Source Location(s)
    const errors = data.diagnosticErrors ?? (task.error ? [{ message: task.error }] : [])
    for (let idx = 0; idx < Math.min(errors.length, 5); idx++) {
      const err = errors[idx]
      const isPrimary = idx === 0
      const reportedBody = [
        err.code ? `**Diagnostic Code:** \`${err.code}\`` : "",
        `**Error Message:** ${stripSensitiveSecrets(err.message)}`,
        err.file ? `**Reported In File:** \`${err.file}\`${err.line ? ` (Line ${err.line})` : ""}` : "",
        err.stackTrace ? `\n**Stack Trace:**\n\`\`\`\n${stripSensitiveSecrets(err.stackTrace)}\n\`\`\`` : "",
      ]
        .filter(Boolean)
        .join("\n")

      items.push({
        id: isPrimary ? "debugger-reported-error" : `debugger-reported-error-${idx}`,
        sourceType: "diagnostic_error",
        sourcePath: err.file,
        title: isPrimary
          ? `Reported Error: ${err.code ?? "Diagnostic Failure"}`
          : `Diagnostic Error #${idx + 1}: ${err.code ?? err.message.slice(0, 40)}`,
        content: reportedBody,
        basePriority: BASE_SOURCE_PRIORITIES.diagnostic_error + (isPrimary ? 100 : 70 - idx * 10),
        isMandatory: isPrimary, // Primary error is mandatory for debugger
        provenance: createProvenance("diagnostic_error", err.code ?? `error:${idx}`, { originChannel: "direct" }),
        dedupKey: `diagnostic:reported:${err.code ?? err.message}`,
        truncationStatus: "none",
        metadata: {
          diagnosticCategory: "reported_error",
          isExactMatch: true,
        },
      })

      // 2. Verified Source Location (ONLY if file is validly specified and non-empty)
      if (err.file && err.file.trim().length > 0) {
        const verifiedLocContent = [
          `**Verified File:** \`${err.file}\``,
          err.line ? `**Verified Failing Line:** Line ${err.line}` : "",
          "**Location Status:** Verified via compiler/runtime error reporter.",
        ]
          .filter(Boolean)
          .join("\n")

        items.push({
          id: `debugger-verified-location-${err.file}-${idx}`,
          sourceType: "active_file",
          sourcePath: err.file,
          title: `Verified Source Location: ${err.file}`,
          content: verifiedLocContent,
          basePriority: BASE_SOURCE_PRIORITIES.active_file + 60,
          isMandatory: false,
          provenance: createProvenance("active_file", err.file, { originChannel: "direct" }),
          dedupKey: `diagnostic:location:${err.file}:${err.line ?? 0}`,
          truncationStatus: "none",
          metadata: {
            diagnosticCategory: "verified_source_location",
            isTaskTargetFile: true,
          },
        })
      }
    }

    // 3. Potential Cause & Hypotheses (distinctly classified as hypothesis)
    if (errors.length > 0) {
      const hypothesisContent = [
        "> [!WARNING] Potential Cause Analysis",
        "- **Note:** These are unverified diagnostic hypotheses to guide reproduction. Do not treat as confirmed without test verification.",
        ...errors.map((e, i) => `- **Investigated Symptom #${i + 1}:** ${stripSensitiveSecrets(e.message)}`),
        task.description ? `- **Task Diagnostic Context:** ${stripSensitiveSecrets(task.description)}` : "",
        errors[0].code
          ? `- **Hypothesis Guide:** Inspect potential type mismatches or null dereferences matching \`${errors[0].code}\`.`
          : "",
      ]

      if (errors.length > 1) {
        hypothesisContent.push(
          "- **Multi-Error Advisory:** Multiple diagnostic errors detected. Inspect common root-cause dependencies or contradictory compiler diagnostics.",
        )
      }

      items.push({
        id: "debugger-potential-cause",
        sourceType: "diagnostic_error",
        title: "Potential Cause & Diagnostic Hypotheses",
        content: hypothesisContent.filter(Boolean).join("\n"),
        basePriority: BASE_SOURCE_PRIORITIES.diagnostic_error + 30,
        isMandatory: false,
        provenance: createProvenance("diagnostic_error", "hypothesis:potential_cause", { originChannel: "knowledge" }),
        dedupKey: "diagnostic:hypothesis:potential_cause",
        truncationStatus: "none",
        metadata: {
          diagnosticCategory: "potential_cause",
        },
      })
    }

    return items
  }
}

// ============================================================================
// 6. REVIEWER AGENT CONTEXT STRATEGY
// ============================================================================

export class ReviewerContextStrategy implements AgentContextStrategy {
  public readonly role: AgentRole = "reviewer"
  public readonly strategyName = "OpenForgeReviewerContextStrategy"

  constructor(public readonly taskCategory: TaskCategory = "code_review") {}

  public readonly primarySourceTypes: readonly ContextSourceType[] = [
    "active_file",
    "related_test",
    "architecture_decision",
    "project_convention",
    "import_export_relation",
  ]

  public readonly secondarySourceTypes: readonly ContextSourceType[] = [
    "retrieved_file",
    "dependency_graph",
    "task_instruction",
  ]

  public readonly excludedSourceTypes: readonly ContextSourceType[] = [
    "diagnostic_error", // Reviewer focuses on code diffs, not active crash diagnostics
  ]

  public readonly retrievalPreferences = {
    channels: ["lexical", "symbol", "structural"] as const,
    channelWeights: {
      lexical: 0.35,
      symbol: 0.3,
      structural: 0.35,
    },
    rrfK: 60,
    maxCandidates: 20,
  }

  public readonly priorityOverrides: Partial<Record<ContextSourceType, number>> = {
    active_file: 160,
    related_test: 130,
    architecture_decision: 110,
    project_convention: 110,
    diagnostic_error: -150,
  }

  public readonly minPriorityThreshold = 280

  public readonly assemblyOptions: AssemblyOptions = {
    maxItems: 25,
    allowTruncation: true,
    minPriorityThreshold: 280,
  }

  public formulateRetrievalQuery(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ): string {
    const tokens: string[] = []
    if (task.affectedFiles && task.affectedFiles.length > 0) {
      tokens.push(...task.affectedFiles.map((f) => f.split("/").pop() ?? f))
    }
    tokens.push(task.title)
    tokens.push("contract interface test convention")
    return tokens.join(" ").slice(0, 200)
  }

  public buildSpecializedItems(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ): readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] {
    const items: (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] = []

    // 1. Modified File & Surrounding Implementation Context
    const targetFiles = data.modifiedFiles ?? task.affectedFiles ?? []
    if (targetFiles.length > 0) {
      const summaryLines = [
        "### Review Target: Modified Scope & Surrounding Files",
        ...targetFiles.map((f) => `- \`${f}\` (Modified in this changeset)`),
        data.gitDiff
          ? `\n**Diff Summary:**\n\`\`\`diff\n${stripSensitiveSecrets(data.gitDiff.slice(0, 1500))}\n\`\`\``
          : "",
      ]
        .filter(Boolean)
        .join("\n")

      items.push({
        id: "reviewer-modified-scope",
        sourceType: "active_file",
        title: "Review Target: Modified Scope & Surrounding Files",
        content: summaryLines,
        basePriority: BASE_SOURCE_PRIORITIES.active_file + 70,
        isMandatory: false,
        provenance: createProvenance("active_file", "review:diff", { originChannel: "direct" }),
        dedupKey: "review:modified:scope",
        truncationStatus: "none",
        metadata: {
          isTaskTargetFile: true,
          reviewScope: "modified_files",
        },
      })
    }

    // 2. Contract & Convention Guardrails
    if (data.projectKnowledge?.conventions && data.projectKnowledge.conventions.length > 0) {
      const conventionLines = [
        "### Architectural & Code Quality Guardrails for Review",
        ...data.projectKnowledge.conventions
          .slice(0, 6)
          .map((c) => `- **[${c.category.toUpperCase()}]** ${c.rule}: ${c.description}`),
      ]

      items.push({
        id: "reviewer-guardrails",
        sourceType: "project_convention",
        title: "Architectural & Code Quality Guardrails",
        content: stripSensitiveSecrets(conventionLines.join("\n")),
        basePriority: BASE_SOURCE_PRIORITIES.project_convention + 60,
        isMandatory: false,
        provenance: createProvenance("project_convention", "conventions:review", { originChannel: "knowledge" }),
        dedupKey: "conventions:reviewer:guardrails",
        truncationStatus: "none",
      })
    }

    return items
  }
}

// ============================================================================
// 7. TESTER AGENT CONTEXT STRATEGY
// ============================================================================

export class TesterContextStrategy implements AgentContextStrategy {
  public readonly role: AgentRole = "tester"
  public readonly strategyName = "OpenForgeTesterContextStrategy"

  constructor(public readonly taskCategory: TaskCategory = "testing") {}

  public readonly primarySourceTypes: readonly ContextSourceType[] = [
    "related_test",
    "exact_symbol",
    "symbol_definition",
    "active_file",
    "project_convention",
  ]

  public readonly secondarySourceTypes: readonly ContextSourceType[] = [
    "retrieved_file",
    "dependency_graph",
    "task_instruction",
  ]

  public readonly excludedSourceTypes: readonly ContextSourceType[] = ["architecture_decision", "project_topology"]

  public readonly retrievalPreferences = {
    channels: ["lexical", "symbol", "structural"] as const,
    channelWeights: {
      lexical: 0.3,
      symbol: 0.45, // Heavy symbol emphasis for APIs being tested
      structural: 0.25,
    },
    rrfK: 60,
    maxCandidates: 25,
  }

  public readonly priorityOverrides: Partial<Record<ContextSourceType, number>> = {
    related_test: 220,
    exact_symbol: 130,
    symbol_definition: 110,
    active_file: 90,
    architecture_decision: -120,
    project_topology: -120,
  }

  public readonly minPriorityThreshold = 280

  public readonly assemblyOptions: AssemblyOptions = {
    maxItems: 30,
    allowTruncation: true,
    minPriorityThreshold: 280,
  }

  public formulateRetrievalQuery(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
  ): string {
    const tokens: string[] = []
    if (task.affectedFiles && task.affectedFiles.length > 0) {
      tokens.push(...task.affectedFiles.map((f) => f.split("/").pop() ?? f))
    }
    tokens.push(task.title)
    tokens.push("test spec fixture assert coverage public api")
    return tokens.join(" ").slice(0, 200)
  }

  public buildSpecializedItems(
    task: { id: string; title: string; description: string; affectedFiles?: readonly string[] },
    userRequest: string,
    data: SpecializedContextData,
  ): readonly (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] {
    const items: (Omit<ContextItem, "effectivePriority" | "estimatedTokens"> & { estimatedTokens?: number })[] = []

    // 1. Tested Features (Existing Test Suites & Coverage)
    const testedLines = [
      "### Existing Tested Features & Suites",
      ...(
        data.testedFeatures ?? [
          "Unit test runner configured with `bun test`",
          "Deterministic mock and fixture framework available",
        ]
      ).map((f) => `- ${f}`),
    ]

    items.push({
      id: "tester-tested-features",
      sourceType: "related_test",
      title: "Existing Tested Features & Test Suites",
      content: testedLines.join("\n"),
      basePriority: BASE_SOURCE_PRIORITIES.related_test + 80,
      isMandatory: false,
      provenance: createProvenance("related_test", "tests:existing", { originChannel: "direct" }),
      dedupKey: "tests:existing:suites",
      truncationStatus: "none",
      metadata: {
        testingScope: "tested_features",
      },
    })

    // 2. Target Features Needing Tests (Public API Scope)
    const targetLines = [
      "### Target Features Needing Tests (Public API Scope)",
      ...(data.untestedFeatures ?? (task.affectedFiles?.length ? task.affectedFiles : [task.title])).map(
        (f) => `- Target under test: \`${f}\``,
      ),
      `- **Specification:** ${stripSensitiveSecrets(task.description)}`,
    ]

    items.push({
      id: "tester-target-features",
      sourceType: "symbol_definition",
      title: "Target Features Needing Tests (Public API Scope)",
      content: targetLines.join("\n"),
      basePriority: BASE_SOURCE_PRIORITIES.symbol_definition + 70,
      isMandatory: false,
      provenance: createProvenance("symbol_definition", "tests:target_scope", { originChannel: "symbol" }),
      dedupKey: "tests:target:scope",
      truncationStatus: "none",
      metadata: {
        testingScope: "target_features_needing_tests",
        isTaskTargetFile: true,
      },
    })

    return items
  }
}

// ============================================================================
// 8. STRATEGY RESOLVER
// ============================================================================

/**
 * Resolves the appropriate specialized context strategy given an agent role and task category.
 */
export function resolveAgentStrategy(role: AgentRole, taskCategory: TaskCategory): AgentContextStrategy {
  switch (role) {
    case "architect":
      return new ArchitectContextStrategy(taskCategory)
    case "developer":
      return new DeveloperContextStrategy(taskCategory)
    case "debugger":
      return new DebuggerContextStrategy(taskCategory)
    case "reviewer":
      return new ReviewerContextStrategy(taskCategory)
    case "tester":
      return new TesterContextStrategy(taskCategory)
    default:
      return new DeveloperContextStrategy(taskCategory)
  }
}

// ============================================================================
// 9. SPECIALIZED RETRIEVAL & ASSEMBLY BUILDERS
// ============================================================================

/**
 * Builds the customized AssemblyInput incorporating the specialized agent strategy.
 */
export function buildSpecializedAssemblyInput(
  role: AgentRole,
  userRequest: string,
  task: WorkflowTask,
  strategy: AgentContextStrategy,
  data: SpecializedContextData,
  retrievalResult?: RetrievalResult,
  extraOptions?: AssemblyOptions,
): AssemblyInput {
  // Generate strategy-tailored custom context items
  const specializedItems = strategy.buildSpecializedItems(task, userRequest, data)

  // Merge options with strategy defaults, strictly passing excludedSourceTypes
  const mergedOptions: AssemblyOptions = {
    ...strategy.assemblyOptions,
    ...extraOptions,
    minPriorityThreshold: extraOptions?.minPriorityThreshold ?? strategy.minPriorityThreshold,
    excludedSourceTypes: extraOptions?.excludedSourceTypes ?? strategy.excludedSourceTypes,
  }

  // Pre-filter inputs to enforce hard source exclusions at candidate generation
  const diagnosticErrors = strategy.excludedSourceTypes.includes("diagnostic_error") ? undefined : data.diagnosticErrors

  const projectMetadata = strategy.excludedSourceTypes.includes("project_topology") ? undefined : data.projectMetadata

  let projectKnowledge = data.projectKnowledge
  if (projectKnowledge) {
    const excludeADR = strategy.excludedSourceTypes.includes("architecture_decision")
    const excludeConv = strategy.excludedSourceTypes.includes("project_convention")
    if (excludeADR || excludeConv) {
      projectKnowledge = {
        ...projectKnowledge,
        decisions: excludeADR ? [] : projectKnowledge.decisions,
        conventions: excludeConv ? [] : projectKnowledge.conventions,
      }
    }
  }

  return {
    role,
    userRequest: stripSensitiveSecrets(userRequest),
    task: {
      id: task.id,
      title: task.title,
      description: stripSensitiveSecrets(task.description),
      assignedAgent: String(task.assignedAgent),
      affectedFiles: task.affectedFiles,
      dependencies: task.dependencies,
    },
    projectMetadata,
    projectKnowledge,
    retrievalResult,
    diagnosticErrors,
    activeFile: data.activeFile,
    customItems: specializedItems as readonly ContextItem[],
    options: mergedOptions,
  }
}
