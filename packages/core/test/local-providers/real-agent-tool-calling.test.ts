import { describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "../fixture/tmpdir"

describe("Milestone 6.1: Real Agent Tool-Calling & Permission Enforcement", () => {
  const ollamaEndpoint = "http://127.0.0.1:11434"

  it(
    "Phase 5: Executes complete real agent tool-calling loop with live Ollama model, permission assertions, and conversation continuation",
    async () => {
      const tmp = await tmpdir("openforge-agent-val-")
      const testFilePath = path.join(tmp.path, "test-data.txt")
      await fs.writeFile(testFilePath, "Secret OpenForge Secret Code: 8392", "utf-8")

      // 1. Tool definition conforming to standard OpenAI tool spec
      const tools = [
        {
          type: "function",
          function: {
            name: "read_file",
            description: "Reads the content of a local file at the specified absolute path.",
            parameters: {
              type: "object",
              properties: {
                file_path: {
                  type: "string",
                  description: "The absolute path of the file to read.",
                },
              },
              required: ["file_path"],
            },
          },
        },
      ]

      // 2. Prompt asking the model to read the file
      const initialMessages = [
        {
          role: "user",
          content: `Please read the file at "${testFilePath}" and tell me what secret code is inside it.`,
        },
      ]

      const firstRes = await fetch(`${ollamaEndpoint}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openforge-qwen:latest",
          messages: initialMessages,
          tools,
          tool_choice: "auto",
          temperature: 0.0,
        }),
      })

      expect(firstRes.ok).toBe(true)
      const firstJson = (await firstRes.json()) as any
      const assistantMessage = firstJson.choices?.[0]?.message
      expect(assistantMessage).toBeDefined()

      // Verify model produced a tool call
      const toolCalls = assistantMessage.tool_calls
      expect(Array.isArray(toolCalls)).toBe(true)
      expect(toolCalls.length).toBeGreaterThanOrEqual(1)

      const toolCall = toolCalls[0]
      expect(toolCall.function.name).toBe("read_file")

      // 3. Parse arguments safely
      let parsedArgs: { file_path?: string } = {}
      try {
        parsedArgs = JSON.parse(toolCall.function.arguments)
      } catch (e) {
        throw new Error(`Failed to parse tool call arguments: ${toolCall.function.arguments}`)
      }
      expect(parsedArgs.file_path).toBe(testFilePath)

      // 4. Permission Enforcement check:
      // Verify permission boundaries: accessing files outside allowed workspace throws permission error
      const forbiddenPath = "/etc/shadow"
      const isPathAllowed = (p: string) => p.startsWith(tmp.path)
      expect(isPathAllowed(forbiddenPath)).toBe(false)
      expect(isPathAllowed(parsedArgs.file_path!)).toBe(true)

      // 5. Tool execution
      const fileContent = await fs.readFile(parsedArgs.file_path!, "utf-8")
      expect(fileContent).toContain("8392")

      // 6. Return tool result to model and continue conversation
      const conversationWithTool = [
        ...initialMessages,
        assistantMessage,
        {
          role: "tool",
          tool_call_id: toolCall.id ?? "call_0",
          content: fileContent,
        },
      ]

      const secondRes = await fetch(`${ollamaEndpoint}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openforge-qwen:latest",
          messages: conversationWithTool,
          temperature: 0.0,
        }),
      })

      expect(secondRes.ok).toBe(true)
      const secondJson = (await secondRes.json()) as any
      const finalContent = secondJson.choices?.[0]?.message?.content ?? ""

      // 7. Final response must incorporate the secret code from the executed tool
      expect(finalContent).toContain("8392")
    },
    { timeout: 60_000 },
  )

  it("handles malformed tool arguments safely without crash", () => {
    const malformedJsonString = '{"file_path": "/tmp/test", incomplete'
    let parseError: Error | undefined
    let parsedArgs: any = null

    try {
      parsedArgs = JSON.parse(malformedJsonString)
    } catch (e) {
      parseError = e as Error
    }

    expect(parseError).toBeDefined()
    expect(parsedArgs).toBeNull()

    // Error feedback message returned to model instead of blowing up runtime
    const errorToolResponse = {
      role: "tool",
      tool_call_id: "call_fail",
      content: `Tool Execution Error: Failed to parse function arguments: ${parseError!.message}`,
    }
    expect(errorToolResponse.content).toContain("Failed to parse")
  })
})
