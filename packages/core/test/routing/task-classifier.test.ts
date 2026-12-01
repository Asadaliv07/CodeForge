import { describe, expect, test } from "bun:test"
import { classifyTask } from "../../src/routing/task-classifier.js"

describe("OpenForge Intelligent Model Routing — Task Classifier", () => {
  test("1. Multimodal / Vision task classification via attached images", () => {
    const res = classifyTask({
      promptText: "Can you inspect this mockup?",
      attachedImages: ["data:image/png;base64,iVBORw0KGgoAAAANSUhEUg..."],
    })
    expect(res.category).toBe("multimodal_vision")
    expect(res.requiresVision).toBe(true)
    expect(res.requiresTools).toBe(false)
    expect(res.reasons[0]).toContain("image")
  })

  test("2. Architecture Planning via Architect agent assignment", () => {
    const res = classifyTask({
      agentId: "architect" as any,
      promptText: "Design the microservice boundaries for user authentication",
    })
    expect(res.category).toBe("architecture_planning")
    expect(res.requiresReasoning).toBe(true)
    expect(res.estimatedComplexity).toBe("extreme")
  })

  test("3. Complex Debugging via stack traces and crash logs", () => {
    const stackTrace = `Error: Connection pool exhausted
      at PostgresPool.connect (/app/src/db.ts:42:15)
      at async handleQuery (/app/src/server.ts:108:3)`
    const res = classifyTask({
      promptText: `We have a crash in production:\n${stackTrace}`,
    })
    expect(res.category).toBe("complex_debugging")
    expect(res.requiresReasoning).toBe(true)
    expect(res.requiresTools).toBe(true)
    expect(res.estimatedComplexity).toBe("extreme")
  })

  test("4. Code Review via Reviewer agent assignment and diff keywords", () => {
    const res = classifyTask({
      agentId: "reviewer" as any,
      promptText: "Review the recent pull request changes for security vulnerabilities",
    })
    expect(res.category).toBe("code_review")
    expect(res.requiresReasoning).toBe(true)
    expect(res.requiresTools).toBe(false) // Reviewer is read-only
  })

  test("5. Testing via Tester agent or test suite requests", () => {
    const res = classifyTask({
      agentId: "tester" as any,
      promptText: "Write unit tests for the token bucket rate limiter",
    })
    expect(res.category).toBe("testing")
    expect(res.requiresTools).toBe(true)
    expect(res.estimatedComplexity).toBe("high")
  })

  test("6. Large-scale Refactoring via cross-file migration keywords", () => {
    const res = classifyTask({
      promptText: "Refactor across the monorepo to migrate from Axios to Fetch",
    })
    expect(res.category).toBe("large_scale_refactoring")
    expect(res.requiresTools).toBe(true)
    expect(res.requiresReasoning).toBe(true)
    expect(res.estimatedComplexity).toBe("extreme")
  })

  test("7. Tool-Intensive Development via search/filesystem traversal or deep history", () => {
    const res = classifyTask({
      promptText: "Search all files and grep across packages to find every usage of deprecated function",
    })
    expect(res.category).toBe("tool_intensive")
    expect(res.requiresTools).toBe(true)
  })

  test("8. Bug Fixing via targeted bug/error resolution", () => {
    const res = classifyTask({
      promptText: "Fix bug where null username throws a TypeError on login",
    })
    expect(res.category).toBe("bug_fixing")
    expect(res.requiresTools).toBe(true)
    expect(res.requiresReasoning).toBe(false)
  })

  test("9. Documentation via markdown and JSDoc authoring", () => {
    const res = classifyTask({
      promptText: "Write API docs and README reference guide for the CLI parameters",
    })
    expect(res.category).toBe("documentation")
    expect(res.requiresTools).toBe(true)
  })

  test("10. Code Generation via Developer agent implementation", () => {
    const res = classifyTask({
      agentId: "developer" as any,
      promptText: "Implement a sliding window rate limiter in TypeScript",
    })
    expect(res.category).toBe("code_generation")
    expect(res.requiresTools).toBe(true)
  })

  test("11. Code Explanation via explanatory walk-through queries", () => {
    const res = classifyTask({
      promptText: "Explain this code and walk me through how the AST parser works",
    })
    expect(res.category).toBe("code_explanation")
    expect(res.requiresTools).toBe(false)
  })

  test("12. Simple Question default fallback for short conversational queries", () => {
    const res = classifyTask({
      promptText: "What is the difference between TCP and UDP?",
    })
    expect(res.category).toBe("simple_question")
    expect(res.requiresTools).toBe(false)
    expect(res.requiresReasoning).toBe(false)
    expect(res.estimatedComplexity).toBe("low")
  })

  test("Deterministic token estimation without LLM calls", () => {
    const short = classifyTask({ promptText: "Hello" })
    const long = classifyTask({ promptText: "A".repeat(1000), historyMessageCount: 5 })
    expect(short.estimatedTokens).toBeGreaterThanOrEqual(32)
    expect(long.estimatedTokens).toBeGreaterThan(250)
  })
})
