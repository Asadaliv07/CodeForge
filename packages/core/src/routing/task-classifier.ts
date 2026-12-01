export * as TaskClassifier from "./task-classifier.js"

import type { ComplexityLevel, RoutingCriteria, TaskCategory, TaskClassification } from "./types.js"

interface ClassificationRule {
  readonly category: TaskCategory
  readonly priority: number
  readonly match: (criteria: RoutingCriteria, text: string) => { readonly matched: boolean; readonly reason: string }
  readonly requiresTools: boolean
  readonly requiresVision: boolean
  readonly requiresReasoning: boolean
  readonly complexity: ComplexityLevel
}

const RULES: readonly ClassificationRule[] = [
  // 1. Multimodal / Vision (Highest Priority if visual assets present)
  {
    category: "multimodal_vision",
    priority: 100,
    match: (criteria, text) => {
      if (criteria.attachedImages && criteria.attachedImages.length > 0) {
        return { matched: true, reason: `Attached ${criteria.attachedImages.length} image(s) detected in request` }
      }
      if (criteria.requiredCapabilities?.vision) {
        return { matched: true, reason: "Explicit vision capability was requested" }
      }
      if (
        /\b(screenshot|image|mockup|wireframe|diagram|photo|picture|\.png|\.jpg|\.jpeg|\.webp|\.svg)\b/i.test(text) &&
        /\b(inspect|look at|analyze|view|see|check this|UI)\b/i.test(text)
      ) {
        return { matched: true, reason: "Prompt requests inspection of visual assets/screenshots" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: false,
    requiresVision: true,
    requiresReasoning: false,
    complexity: "medium",
  },

  // 2. Architecture Planning
  {
    category: "architecture_planning",
    priority: 90,
    match: (criteria, text) => {
      if (criteria.agentId === "architect") {
        return { matched: true, reason: "Assigned to specialized Architect agent" }
      }
      if (
        /\b(architecture|system design|high-level design|modular plan|adr|architectural decision|subsystem design|component hierarchy|dependency structure)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt requests architectural system design and strategic planning" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: false,
    requiresVision: false,
    requiresReasoning: true,
    complexity: "extreme",
  },

  // 3. Complex Debugging
  {
    category: "complex_debugging",
    priority: 85,
    match: (criteria, text) => {
      if (criteria.agentId === "debugger") {
        return { matched: true, reason: "Assigned to specialized Debugger agent" }
      }
      if (
        /(?:error:\s|exception:\s|traceback \(most recent call last\):|fatal error:|panic:\s|segmentation fault|memory leak|deadlock|race condition)/i.test(
          text,
        ) ||
        /(?:at\s+[a-zA-Z0-9_$.]+\s+\([^)]+:\d+:\d+\))/i.test(text)
      ) {
        return { matched: true, reason: "Prompt contains stack traces or complex runtime diagnostics" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: true,
    complexity: "extreme",
  },

  // 4. Code Review
  {
    category: "code_review",
    priority: 80,
    match: (criteria, text) => {
      if (criteria.agentId === "reviewer") {
        return { matched: true, reason: "Assigned to specialized Code Reviewer agent" }
      }
      if (
        /\b(code review|pr review|pull request review|audit code|security audit|review diff|spot vulnerabilities|review this change|check for regressions)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt requests code auditing, security review, or diff inspection" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: false,
    requiresVision: false,
    requiresReasoning: true,
    complexity: "high",
  },

  // 5. Testing
  {
    category: "testing",
    priority: 75,
    match: (criteria, text) => {
      if (criteria.agentId === "tester") {
        return { matched: true, reason: "Assigned to specialized Testing agent" }
      }
      if (
        /\b(unit test|integration test|e2e test|test suite|test coverage|write tests|assert|vitest|jest|bun test|pytest)\b/i.test(
          text,
        )
      ) {
        return {
          matched: true,
          reason: "Prompt specifies test suite generation, assertion writing, or coverage validation",
        }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "high",
  },

  // 6. Large-Scale Refactoring
  {
    category: "large_scale_refactoring",
    priority: 70,
    match: (_criteria, text) => {
      if (
        /\b(refactor across|migrate from|mass rename|restructure codebase|repository overhaul|monorepo refactor|deprecate throughout)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt requests cross-cutting multi-file refactoring or framework migration" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: true,
    complexity: "extreme",
  },

  // 7. Tool-Intensive Development
  {
    category: "tool_intensive",
    priority: 65,
    match: (criteria, text) => {
      if (criteria.requiredCapabilities?.tools) {
        return { matched: true, reason: "Explicit tool execution capability was requested" }
      }
      if (criteria.historyMessageCount && criteria.historyMessageCount > 25) {
        return {
          matched: true,
          reason: "Session context exceeds 25 historical turns, requiring deep tool orchestration",
        }
      }
      if (
        /\b(search all files|find all|grep across|find every usage|run shell command|execute script|batch replace|multi-file edit|across workspace|edit files)\b/i.test(
          text,
        )
      ) {
        return {
          matched: true,
          reason: "Prompt explicitly demands extensive filesystem traversal and command execution",
        }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "high",
  },

  // 8. Bug Fixing
  {
    category: "bug_fixing",
    priority: 60,
    match: (_criteria, text) => {
      if (
        /\b(fix bug|fix issue|fix typo|resolve error|resolve failure|broken|does not work|failing test|syntax error|type error)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt targets a specific bug fix, error resolution, or defect correction" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "medium",
  },

  // 9. Documentation
  {
    category: "documentation",
    priority: 55,
    match: (_criteria, text) => {
      if (
        /\b(document|write documentation|readme|jsdoc|docstring|api docs|changelog|markdown guide|manual|user guide)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt requests documentation authoring or markdown reference writing" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "low",
  },

  // 10. Code Generation
  {
    category: "code_generation",
    priority: 50,
    match: (criteria, text) => {
      if (criteria.agentId === "developer") {
        return { matched: true, reason: "Assigned to specialized Developer implementation agent" }
      }
      if (
        /\b(implement|create|build|write a function|add feature|generate|scaffold|code a|write class|new component)\b/i.test(
          text,
        )
      ) {
        return {
          matched: true,
          reason: "Prompt requests code implementation, component generation, or feature building",
        }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: true,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "medium",
  },

  // 11. Code Explanation
  {
    category: "code_explanation",
    priority: 45,
    match: (_criteria, text) => {
      if (
        /\b(explain this code|how does this work|walk me through|what does this function do|breakdown of this|clarify logic)\b/i.test(
          text,
        )
      ) {
        return { matched: true, reason: "Prompt asks to analyze and explain existing code or algorithms" }
      }
      return { matched: false, reason: "" }
    },
    requiresTools: false,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "low",
  },

  // 12. Simple Question (Default Fallback)
  {
    category: "simple_question",
    priority: 10,
    match: () => ({ matched: true, reason: "General conversational query or conceptual question" }),
    requiresTools: false,
    requiresVision: false,
    requiresReasoning: false,
    complexity: "low",
  },
]

/**
 * Classifies an incoming request into one of the 12 standard task categories
 * using fast, explainable, zero-LLM heuristics.
 */
export function classifyTask(criteria: RoutingCriteria): TaskClassification {
  const combinedText = [criteria.promptText ?? "", criteria.systemInstructions ?? ""].join("\n").trim()

  // Calculate estimated tokens (~4 characters per token heuristic)
  const textChars = combinedText.length
  const historyChars = (criteria.historyMessageCount ?? 0) * 200 // estimate 200 chars per prior turn
  const estimatedTokens = Math.max(32, Math.ceil((textChars + historyChars) / 4))

  // Find highest priority matching rule
  for (const rule of RULES) {
    const { matched, reason } = rule.match(criteria, combinedText)
    if (matched) {
      // Determine tool/vision/reasoning needs (respecting explicit criteria overrides)
      const requiresTools = criteria.requiredCapabilities?.tools ?? rule.requiresTools
      const requiresVision = criteria.requiredCapabilities?.vision ?? rule.requiresVision
      const requiresReasoning = criteria.requiredCapabilities?.reasoning ?? rule.requiresReasoning

      return {
        category: rule.category,
        confidence: rule.priority >= 70 ? 0.95 : rule.priority >= 40 ? 0.85 : 0.7,
        reasons: [reason],
        estimatedTokens,
        requiresTools,
        requiresVision,
        requiresReasoning,
        estimatedComplexity: rule.complexity,
      }
    }
  }

  // Absolute fallback
  return {
    category: "simple_question",
    confidence: 0.7,
    reasons: ["Default conversational classification"],
    estimatedTokens,
    requiresTools: criteria.requiredCapabilities?.tools ?? false,
    requiresVision: criteria.requiredCapabilities?.vision ?? false,
    requiresReasoning: criteria.requiredCapabilities?.reasoning ?? false,
    estimatedComplexity: "low",
  }
}
