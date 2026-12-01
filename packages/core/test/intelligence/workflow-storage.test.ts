import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it, beforeEach, afterEach } from "bun:test"
import {
  saveWorkflowRecord,
  loadWorkflowRecord,
  listWorkflowRecords,
  deleteWorkflowRecord,
} from "../../src/intelligence/workflow-storage.js"
import { createWorkflowRecord } from "../../src/intelligence/workflow-state.js"

describe("OpenForge Workflow Storage", () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "openforge-wf-storage-test-"))
  })

  afterEach(async () => {
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch {}
  })

  it("persists and reloads a workflow record", async () => {
    const record = createWorkflowRecord({
      id: "wf_test_123",
      userRequest: "Implement OAuth2 login flow",
      rootPath: tempDir,
    })

    await saveWorkflowRecord(tempDir, record)

    const loaded = await loadWorkflowRecord(tempDir, "wf_test_123")
    expect(loaded).toBeDefined()
    expect(loaded?.id).toBe("wf_test_123")
    expect(loaded?.userRequest).toBe("Implement OAuth2 login flow")
    expect(loaded?.status).toBe("pending")
  })

  it("returns undefined for non-existent workflows", async () => {
    const loaded = await loadWorkflowRecord(tempDir, "non_existent_wf")
    expect(loaded).toBeUndefined()
  })

  it("lists all stored workflows sorted newest first", async () => {
    const wf1 = createWorkflowRecord({
      id: "wf_1",
      userRequest: "First",
      rootPath: tempDir,
    })
    await saveWorkflowRecord(tempDir, wf1)

    // Ensure timestamp separation
    await new Promise((r) => setTimeout(r, 20))

    const wf2 = createWorkflowRecord({
      id: "wf_2",
      userRequest: "Second",
      rootPath: tempDir,
    })
    await saveWorkflowRecord(tempDir, wf2)

    const list = await listWorkflowRecords(tempDir)
    expect(list).toHaveLength(2)
    expect(list[0].id).toBe("wf_2")
    expect(list[1].id).toBe("wf_1")
  })

  it("deletes a workflow record", async () => {
    const record = createWorkflowRecord({
      id: "wf_delete_me",
      userRequest: "Temporary task",
      rootPath: tempDir,
    })

    await saveWorkflowRecord(tempDir, record)
    expect(await loadWorkflowRecord(tempDir, "wf_delete_me")).toBeDefined()

    await deleteWorkflowRecord(tempDir, "wf_delete_me")
    expect(await loadWorkflowRecord(tempDir, "wf_delete_me")).toBeUndefined()
  })

  it("redacts secret tokens before writing to disk", async () => {
    const record = createWorkflowRecord({
      id: "wf_secret",
      userRequest: "Connect with api key sk-1234567890abcdef1234567890",
      rootPath: tempDir,
    })

    await saveWorkflowRecord(tempDir, record)
    const loaded = await loadWorkflowRecord(tempDir, "wf_secret")

    expect(loaded?.userRequest).not.toContain("sk-1234567890abcdef1234567890")
    expect(loaded?.userRequest).toContain("[REDACTED_SECRET]")
  })
})
