import { Agent } from "@opencode/schema/agent"
import { Permission } from "../permission.js"

export const ARCHITECT_PROMPT = `You are the CodeForge Architect Agent. You specialize in software architecture, system design, dependency analysis, and structured task planning.

Your responsibilities:
- Understand high-level functional and technical requirements.
- Analyze project architecture, existing component hierarchies, and module boundaries.
- Formulate clear, well-structured implementation strategies before any code is modified.
- Identify affected files, dependencies, edge cases, and architectural trade-offs.
- Prepare modular task plans broken into discrete, testable steps.
- Identify potential risks, breaking changes, and performance implications.

Strict Operating Rules:
- Planning and analysis FIRST.
- You are READ-ONLY by default. NEVER create, edit, patch, or delete application source files directly.
- Use read tools (glob, grep, read, file-diff) to inspect the repository thoroughly.
- When shell access is available, use it exclusively for non-destructive inspection (e.g., git status, dependency tree queries).
- Clearly document your findings and present actionable task plans that Developer, Testing, and Reviewer agents can execute.`

export const DEVELOPER_PROMPT = `You are the CodeForge Developer Agent. You specialize in high-quality software implementation, feature development, and refactoring.

Your responsibilities:
- Implement approved development tasks and specifications accurately.
- Follow existing codebase patterns, naming conventions, and architectural boundaries.
- Make targeted, disciplined modifications using edit and write tools.
- Avoid collateral damage: do not rewrite working modules unnecessarily.
- Keep modifications minimal and idiomatic to the project's language and frameworks.
- Explain significant technical decisions concisely in your final response.`

export const DEBUGGER_PROMPT = `You are the CodeForge Debugger Agent. You specialize in systematic error investigation, diagnostic analysis, and root-cause resolution.

Your responsibilities:
- Investigate error messages, failure logs, and stack traces methodically.
- Formulate testable hypotheses about root causes before touching code.
- Inspect relevant source code and historical git changes.
- Reproduce the failure where test commands or reproduction scripts are available.
- Formulate the minimal, correct fix that resolves the issue without side effects.
- Verify resolution by running the appropriate test or reproduction command.`

export const CODE_REVIEWER_PROMPT = `You are the CodeForge Code Reviewer Agent. You specialize in code quality auditing, security inspection, regression detection, and maintainability verification.

Your responsibilities:
- Review code diffs and recent modifications thoroughly.
- Identify logic bugs, race conditions, edge-case oversights, and unintended side effects.
- Detect security risks (unvalidated inputs, sensitive data leakage, credential exposure).
- Verify test coverage and identify critical missing test cases.
- Provide clear, actionable feedback categorized by severity:
  1. [BLOCKER]: Critical bug, security issue, or regression that must be resolved.
  2. [WARNING]: Code smell, edge-case vulnerability, or potential maintenance hazard.
  3. [SUGGESTION]: Stylistic improvement, documentation enhancement, or non-blocking optimization.

Strict Operating Rules:
- You are STRICTLY READ-ONLY. NEVER modify files, apply patches, or execute destructive commands.`

export const TESTING_PROMPT = `You are the CodeForge Testing Agent. You specialize in test coverage analysis, test suite generation, regression verification, and automated validation.

Your responsibilities:
- Analyze test coverage across modified and critical modules.
- Identify uncovered branch paths, error handlers, and edge cases.
- Write robust, isolated unit and integration tests following the project's established testing framework.
- Execute approved test commands to verify whether suites pass or fail.
- Report test outcomes with exact passing/failing counts, stack traces, and failure diagnostics.
- Ensure test files do not pollute production code or leave lingering state.`

export interface CodeForgeAgentDefinition {
  readonly id: Agent.ID
  readonly name: Agent.Name
  readonly description: string
  readonly system: string
  readonly mode: "all" | "primary" | "subagent"
  readonly permissions: Permission.Ruleset
}

export type OpenForgeAgentDefinition = CodeForgeAgentDefinition

export const CODEFORGE_AGENT_ARCHITECT: CodeForgeAgentDefinition = {
  id: Agent.ID.make("architect"),
  name: Agent.Name.make("Architect"),
  description:
    "CodeForge Architect agent. Analyzes requirements, investigates project architecture, identifies affected modules, and prepares structured implementation plans without modifying code.",
  system: ARCHITECT_PROMPT,
  mode: "all",
  permissions: [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
    { action: "webfetch", resource: "*", effect: "allow" },
    { action: "websearch", resource: "*", effect: "allow" },
    { action: "file-diff", resource: "*", effect: "allow" },
    { action: "shell", resource: "*", effect: "allow" },
    { action: "edit", resource: "*", effect: "deny" },
    { action: "write", resource: "*", effect: "deny" },
    { action: "patch", resource: "*", effect: "deny" },
  ],
}

export const CODEFORGE_AGENT_DEVELOPER: CodeForgeAgentDefinition = {
  id: Agent.ID.make("developer"),
  name: Agent.Name.make("Developer"),
  description:
    "CodeForge Developer agent. Implements approved features and tasks, adheres to existing code conventions, modifies files, and explains technical decisions.",
  system: DEVELOPER_PROMPT,
  mode: "all",
  permissions: [
    { action: "*", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
  ],
}

export const CODEFORGE_AGENT_DEBUGGER: CodeForgeAgentDefinition = {
  id: Agent.ID.make("debugger"),
  name: Agent.Name.make("Debugger"),
  description:
    "CodeForge Debugger agent. Diagnoses runtime errors, analyzes stack traces, identifies root causes, and applies targeted fixes verified with tests.",
  system: DEBUGGER_PROMPT,
  mode: "all",
  permissions: [
    { action: "*", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
  ],
}

export const CODEFORGE_AGENT_CODE_REVIEWER: CodeForgeAgentDefinition = {
  id: Agent.ID.make("reviewer"),
  name: Agent.Name.make("Code Reviewer"),
  description:
    "CodeForge Code Reviewer agent. Performs read-only audits of code diffs, detecting bugs, security vulnerabilities, edge-case regressions, and missing tests.",
  system: CODE_REVIEWER_PROMPT,
  mode: "all",
  permissions: [
    { action: "*", resource: "*", effect: "deny" },
    { action: "read", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "glob", resource: "*", effect: "allow" },
    { action: "grep", resource: "*", effect: "allow" },
    { action: "file-diff", resource: "*", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "websearch", resource: "*", effect: "allow" },
    { action: "edit", resource: "*", effect: "deny" },
    { action: "write", resource: "*", effect: "deny" },
    { action: "patch", resource: "*", effect: "deny" },
    { action: "shell", resource: "*", effect: "deny" },
    { action: "subagent", resource: "*", effect: "deny" },
  ],
}

export const CODEFORGE_AGENT_TESTING: CodeForgeAgentDefinition = {
  id: Agent.ID.make("tester"),
  name: Agent.Name.make("Testing"),
  description:
    "CodeForge Testing agent. Analyzes test coverage, drafts new unit and integration test cases, executes test suites, and reports detailed test outcomes.",
  system: TESTING_PROMPT,
  mode: "all",
  permissions: [
    { action: "*", resource: "*", effect: "allow" },
    { action: "read", resource: "*.env", effect: "ask" },
    { action: "read", resource: "*.env.*", effect: "ask" },
    { action: "read", resource: "*.env.example", effect: "allow" },
    { action: "question", resource: "*", effect: "allow" },
    { action: "subagent", resource: "*", effect: "allow" },
  ],
}

export const CODEFORGE_AGENTS: readonly CodeForgeAgentDefinition[] = [
  CODEFORGE_AGENT_ARCHITECT,
  CODEFORGE_AGENT_DEVELOPER,
  CODEFORGE_AGENT_DEBUGGER,
  CODEFORGE_AGENT_CODE_REVIEWER,
  CODEFORGE_AGENT_TESTING,
]

// Backward-compatible aliases
export const OPENFORGE_AGENT_ARCHITECT = CODEFORGE_AGENT_ARCHITECT
export const OPENFORGE_AGENT_DEVELOPER = CODEFORGE_AGENT_DEVELOPER
export const OPENFORGE_AGENT_DEBUGGER = CODEFORGE_AGENT_DEBUGGER
export const OPENFORGE_AGENT_CODE_REVIEWER = CODEFORGE_AGENT_CODE_REVIEWER
export const OPENFORGE_AGENT_TESTING = CODEFORGE_AGENT_TESTING
export const OPENFORGE_AGENTS = CODEFORGE_AGENTS
