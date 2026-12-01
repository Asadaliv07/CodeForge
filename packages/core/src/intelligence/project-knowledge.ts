import fs from "node:fs/promises"
import path from "node:path"

export interface TechnicalDecision {
  readonly id: string
  readonly title: string
  readonly status: "proposed" | "accepted" | "deprecated" | "superseded"
  readonly context: string
  readonly decision: string
  readonly consequences: string
  readonly date: string
}

export interface CodingConvention {
  readonly id: string
  readonly category: "formatting" | "naming" | "architecture" | "testing" | "security" | "general"
  readonly rule: string
  readonly description: string
  readonly example?: string
}

export interface ArchitectureComponent {
  readonly name: string
  readonly path: string
  readonly description: string
}

export interface ArchitectureSummary {
  readonly title: string
  readonly overview: string
  readonly components: readonly ArchitectureComponent[]
  readonly dataFlow?: string
  readonly updatedAt: number
}

export interface KnowledgeNote {
  readonly id: string
  readonly title: string
  readonly content: string
  readonly tags: readonly string[]
  readonly createdAt: number
}

export interface ProjectKnowledge {
  readonly version: "1.0.0"
  readonly projectName: string
  readonly architecture?: ArchitectureSummary
  readonly decisions: readonly TechnicalDecision[]
  readonly conventions: readonly CodingConvention[]
  readonly notes: readonly KnowledgeNote[]
  readonly updatedAt: number
}

export type CreateDecisionInput = Omit<TechnicalDecision, "id" | "date"> & {
  readonly id?: string
  readonly date?: string
}

export type CreateConventionInput = Omit<CodingConvention, "id"> & {
  readonly id?: string
}

export type CreateNoteInput = Omit<KnowledgeNote, "id" | "createdAt"> & {
  readonly id?: string
}

/**
 * Returns the standard file path for OpenForge project knowledge.
 */
export function getKnowledgeFilePath(rootPath: string): string {
  return path.join(rootPath, ".openforge", "knowledge.json")
}

/**
 * Creates an empty ProjectKnowledge document with default structure.
 */
export function createEmptyKnowledge(projectName: string): ProjectKnowledge {
  return {
    version: "1.0.0",
    projectName,
    decisions: [],
    conventions: [],
    notes: [],
    updatedAt: Date.now(),
  }
}

// Regex patterns to detect and strip credentials or sensitive secrets
const SENSITIVE_PATTERNS = [
  /sk-[a-zA-Z0-9]{20,}/g, // OpenAI-style keys
  /sk-ant-[a-zA-Z0-9_\-]{20,}/g, // Anthropic-style keys
  /AKIA[0-9A-Z]{16}/g, // AWS Access Key IDs
  /ghp_[a-zA-Z0-9]{20,}/g, // GitHub tokens
  /gho_[a-zA-Z0-9]{20,}/g,
  /glpat-[a-zA-Z0-9\-_]{20,}/g, // GitLab tokens
  /Bearer\s+[a-zA-Z0-9\-._~+/]+=*/gi, // Bearer tokens
  /-----BEGIN\s+[A-Z ]*PRIVATE\s+KEY-----[\s\S]*?-----END\s+[A-Z ]*PRIVATE\s+KEY-----/g, // Private keys
  /(?:password|passwd|api_key|apikey|secret)\s*[:=]\s*["']?([^\s"']+)["']?/gi, // Credential assignments
  /(https?:\/\/)[^/\s:@]+:[^/\s:@]+@/gi, // Basic-auth URLs
]

/**
 * Strips potential credentials, API tokens, and private keys from raw text.
 */
export function stripSensitiveSecrets(text: string): string {
  let cleaned = text
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.source.includes("password") || pattern.source.includes("api_key")) {
      cleaned = cleaned.replace(pattern, (match) => {
        const parts = match.split(/[:=]/)
        if (parts.length >= 2) {
          return `${parts[0]}=[REDACTED]`
        }
        return "[REDACTED]"
      })
    } else if (pattern.source.includes("https?")) {
      cleaned = cleaned.replace(pattern, "$1[REDACTED_AUTH]@")
    } else {
      cleaned = cleaned.replace(pattern, "[REDACTED_SECRET]")
    }
  }
  return cleaned
}

/**
 * Sanitizes all text fields within a ProjectKnowledge object before persisting.
 */
export function sanitizeProjectKnowledge(knowledge: ProjectKnowledge): ProjectKnowledge {
  return {
    ...knowledge,
    decisions: knowledge.decisions.map((d) => ({
      ...d,
      title: stripSensitiveSecrets(d.title),
      context: stripSensitiveSecrets(d.context),
      decision: stripSensitiveSecrets(d.decision),
      consequences: stripSensitiveSecrets(d.consequences),
    })),
    conventions: knowledge.conventions.map((c) => ({
      ...c,
      rule: stripSensitiveSecrets(c.rule),
      description: stripSensitiveSecrets(c.description),
      example: c.example ? stripSensitiveSecrets(c.example) : undefined,
    })),
    notes: knowledge.notes.map((n) => ({
      ...n,
      title: stripSensitiveSecrets(n.title),
      content: stripSensitiveSecrets(n.content),
    })),
    architecture: knowledge.architecture
      ? {
          ...knowledge.architecture,
          title: stripSensitiveSecrets(knowledge.architecture.title),
          overview: stripSensitiveSecrets(knowledge.architecture.overview),
          dataFlow: knowledge.architecture.dataFlow
            ? stripSensitiveSecrets(knowledge.architecture.dataFlow)
            : undefined,
          components: knowledge.architecture.components.map((c) => ({
            ...c,
            description: stripSensitiveSecrets(c.description),
          })),
        }
      : undefined,
  }
}

/**
 * Loads the project knowledge from disk. If the file does not exist or is invalid,
 * returns a fresh empty structure without crashing.
 */
export async function loadProjectKnowledge(rootPath: string): Promise<ProjectKnowledge> {
  const filePath = getKnowledgeFilePath(rootPath)
  const projectName = path.basename(rootPath)

  try {
    const raw = await fs.readFile(filePath, "utf8")
    const parsed = JSON.parse(raw) as Partial<ProjectKnowledge>

    if (parsed.version === "1.0.0" && Array.isArray(parsed.decisions)) {
      return {
        version: "1.0.0",
        projectName: parsed.projectName ?? projectName,
        architecture: parsed.architecture,
        decisions: parsed.decisions ?? [],
        conventions: parsed.conventions ?? [],
        notes: parsed.notes ?? [],
        updatedAt: parsed.updatedAt ?? Date.now(),
      }
    }
    return createEmptyKnowledge(projectName)
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      return createEmptyKnowledge(projectName)
    }
    // In case of syntax or parse errors, return empty knowledge to remain resilient
    return createEmptyKnowledge(projectName)
  }
}

/**
 * Persists project knowledge to disk safely, auto-creating the directory and sanitizing secrets.
 */
export async function saveProjectKnowledge(rootPath: string, knowledge: ProjectKnowledge): Promise<void> {
  const filePath = getKnowledgeFilePath(rootPath)
  const dirPath = path.dirname(filePath)

  await fs.mkdir(dirPath, { recursive: true })

  const sanitized = sanitizeProjectKnowledge({
    ...knowledge,
    updatedAt: Date.now(),
  })

  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8")
}

/**
 * Appends a new technical decision (ADR) to the project knowledge.
 */
export async function addTechnicalDecision(rootPath: string, input: CreateDecisionInput): Promise<TechnicalDecision> {
  const knowledge = await loadProjectKnowledge(rootPath)
  const id = input.id ?? `adr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  const date = input.date ?? new Date().toISOString().split("T")[0]

  const newDecision: TechnicalDecision = {
    id,
    title: input.title,
    status: input.status,
    context: input.context,
    decision: input.decision,
    consequences: input.consequences,
    date,
  }

  const updatedDecisions = [...knowledge.decisions.filter((d) => d.id !== id), newDecision]
  await saveProjectKnowledge(rootPath, {
    ...knowledge,
    decisions: updatedDecisions,
  })

  return newDecision
}

/**
 * Appends a new coding convention to the project knowledge.
 */
export async function addCodingConvention(rootPath: string, input: CreateConventionInput): Promise<CodingConvention> {
  const knowledge = await loadProjectKnowledge(rootPath)
  const id = input.id ?? `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

  const newConvention: CodingConvention = {
    id,
    category: input.category,
    rule: input.rule,
    description: input.description,
    example: input.example,
  }

  const updatedConventions = [...knowledge.conventions.filter((c) => c.id !== id), newConvention]
  await saveProjectKnowledge(rootPath, {
    ...knowledge,
    conventions: updatedConventions,
  })

  return newConvention
}

/**
 * Appends a developer or project note to the project knowledge.
 */
export async function addKnowledgeNote(rootPath: string, input: CreateNoteInput): Promise<KnowledgeNote> {
  const knowledge = await loadProjectKnowledge(rootPath)
  const id = input.id ?? `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

  const newNote: KnowledgeNote = {
    id,
    title: input.title,
    content: input.content,
    tags: input.tags,
    createdAt: Date.now(),
  }

  const updatedNotes = [...knowledge.notes.filter((n) => n.id !== id), newNote]
  await saveProjectKnowledge(rootPath, {
    ...knowledge,
    notes: updatedNotes,
  })

  return newNote
}

/**
 * Updates the architecture summary in project knowledge.
 */
export async function updateArchitectureSummary(rootPath: string, architecture: ArchitectureSummary): Promise<void> {
  const knowledge = await loadProjectKnowledge(rootPath)
  await saveProjectKnowledge(rootPath, {
    ...knowledge,
    architecture,
  })
}

/**
 * Queries project knowledge by search terms across ADRs, conventions, and notes.
 */
export function queryKnowledge(
  knowledge: ProjectKnowledge,
  term: string,
): {
  readonly decisions: readonly TechnicalDecision[]
  readonly conventions: readonly CodingConvention[]
  readonly notes: readonly KnowledgeNote[]
} {
  const lower = term.toLowerCase().trim()
  if (!lower) {
    return {
      decisions: knowledge.decisions,
      conventions: knowledge.conventions,
      notes: knowledge.notes,
    }
  }

  const decisions = knowledge.decisions.filter(
    (d) =>
      d.title.toLowerCase().includes(lower) ||
      d.context.toLowerCase().includes(lower) ||
      d.decision.toLowerCase().includes(lower) ||
      d.consequences.toLowerCase().includes(lower),
  )

  const conventions = knowledge.conventions.filter(
    (c) =>
      c.rule.toLowerCase().includes(lower) ||
      c.description.toLowerCase().includes(lower) ||
      c.category.toLowerCase().includes(lower),
  )

  const notes = knowledge.notes.filter(
    (n) =>
      n.title.toLowerCase().includes(lower) ||
      n.content.toLowerCase().includes(lower) ||
      n.tags.some((t) => t.toLowerCase().includes(lower)),
  )

  return { decisions, conventions, notes }
}
