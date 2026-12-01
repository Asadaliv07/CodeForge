import fs from "node:fs/promises"
import path from "node:path"
import { stripSensitiveSecrets } from "./project-knowledge.js"
import type { WorkflowRecord, WorkflowTask } from "./workflow-types.js"

export function getWorkflowsDir(rootPath: string): string {
  return path.join(rootPath, ".openforge", "workflows")
}

export function getWorkflowFilePath(rootPath: string, workflowId: string): string {
  // Ensure workflowId contains no directory traversal characters
  const safeId = path.basename(workflowId)
  return path.join(getWorkflowsDir(rootPath), `${safeId}.json`)
}

function sanitizeWorkflowTask(task: WorkflowTask): WorkflowTask {
  return {
    ...task,
    description: stripSensitiveSecrets(task.description),
    result: task.result ? stripSensitiveSecrets(task.result) : undefined,
    error: task.error ? stripSensitiveSecrets(task.error) : undefined,
  }
}

function sanitizeWorkflowRecord(record: WorkflowRecord): WorkflowRecord {
  return {
    ...record,
    userRequest: stripSensitiveSecrets(record.userRequest),
    tasks: record.tasks.map(sanitizeWorkflowTask),
    cancellationReason: record.cancellationReason ? stripSensitiveSecrets(record.cancellationReason) : undefined,
  }
}

/**
 * Persists a WorkflowRecord to disk under .openforge/workflows/<id>.json.
 */
export async function saveWorkflowRecord(rootPath: string, record: WorkflowRecord): Promise<void> {
  const filePath = getWorkflowFilePath(rootPath, record.id)
  const dirPath = path.dirname(filePath)

  await fs.mkdir(dirPath, { recursive: true })

  const sanitized = sanitizeWorkflowRecord({
    ...record,
    updatedAt: Date.now(),
  })

  await fs.writeFile(filePath, JSON.stringify(sanitized, null, 2), "utf8")
}

/**
 * Loads a WorkflowRecord by ID. Returns undefined if not found.
 */
export async function loadWorkflowRecord(rootPath: string, workflowId: string): Promise<WorkflowRecord | undefined> {
  const filePath = getWorkflowFilePath(rootPath, workflowId)

  try {
    const raw = await fs.readFile(filePath, "utf8")
    const parsed = JSON.parse(raw) as WorkflowRecord
    if (parsed && typeof parsed.id === "string" && typeof parsed.status === "string") {
      return parsed
    }
    return undefined
  } catch {
    return undefined
  }
}

/**
 * Lists all persisted workflows in .openforge/workflows/, sorted newest first.
 */
export async function listWorkflowRecords(rootPath: string): Promise<readonly WorkflowRecord[]> {
  const dir = getWorkflowsDir(rootPath)
  try {
    const entries = await fs.readdir(dir)
    const records: WorkflowRecord[] = []

    for (const entry of entries) {
      if (!entry.endsWith(".json")) continue
      const id = entry.replace(/\.json$/, "")
      const record = await loadWorkflowRecord(rootPath, id)
      if (record) {
        records.push(record)
      }
    }

    return records.sort((a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt))
  } catch {
    return []
  }
}

/**
 * Deletes a workflow record from disk.
 */
export async function deleteWorkflowRecord(rootPath: string, workflowId: string): Promise<void> {
  const filePath = getWorkflowFilePath(rootPath, workflowId)
  try {
    await fs.unlink(filePath)
  } catch {}
}
