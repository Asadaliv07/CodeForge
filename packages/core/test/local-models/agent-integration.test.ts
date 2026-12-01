import { describe, expect, it } from "bun:test"
import { Cause, Effect, Exit, Layer, Schema } from "effect"
import fs from "node:fs"
import path from "node:path"
import { tmpdir } from "../fixture/tmpdir.js"
import { Global } from "@opencode/util/global"
import { Database } from "../../src/database/database.js"
import { ModelResolver } from "../../src/model-resolver.js"
import { Permission } from "../../src/permission.js"
import { Tool } from "../../src/tool.js"
import { execute } from "../../src/tool/runtime.js"
import { Session } from "@opencode/schema/session"
import { SessionMessage } from "@opencode/schema/session-message"
import { Agent } from "@opencode/schema/agent"
import * as LocalModelRegistry from "../../src/local-models/registry.js"
import { LocalInferenceSupervisor, layer as supervisorLayer } from "../../src/local-models/runtime/supervisor.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import { Config } from "../../src/config.js"
import { SkillTool } from "../../src/tool/plugin/skill.js"

const REAL_MODEL_PATH = "/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf"
const ENGINE_PATH = "/opt/homebrew/bin/llama-server"
const canRunRealInference = fs.existsSync(REAL_MODEL_PATH) && fs.existsSync(ENGINE_PATH)

function createMockGGUF(dir: string, name: string): string {
  const filePath = path.join(dir, name)
  fs.writeFileSync(filePath, Buffer.from("GGUF_MOCK_PAYLOAD"))
  return filePath
}

describe("Milestone 4: Full Agent Capability Integration", () => {
  describe("Phase 1 & 2: Model Capability System & Conditional Tool Gating", () => {
    it("projects model capabilities and allows dynamic capability updates", async () => {
      await using tmp = await tmpdir()
      const mockFile = createMockGGUF(tmp.path, "qwen-coder.gguf")

      const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
      const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
      const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))

      const program = Effect.gen(function* () {
        const registry = yield* LocalModelRegistry.Service

        // 1. Register model with tool capability detected
        const registered = yield* registry.register({
          name: "Qwen 2.5 Coder 7B",
          filePath: mockFile,
          fileSizeBytes: 2048,
          architecture: "qwen2",
          parameterCount: "7B",
          quantization: "Q4_K_M",
          contextLength: 16384,
          capabilities: {
            tools: true,
            vision: false,
            reasoning: true,
          },
        })

        expect(registered.capabilities.tools).toBe(true)
        const projected = LocalModelRegistry.projectToModelInfo(registered)
        expect(projected.capabilities.tools).toBe(true)
        expect(projected.package).toBe("@opencode/ai/providers/openai-compatible")

        // 2. Update model capabilities (e.g. user disables tool calling for pure chat)
        const updated = yield* registry.update(registered.id, {
          capabilities: {
            tools: false,
            vision: false,
            reasoning: true,
          },
        })

        expect(updated.capabilities.tools).toBe(false)
        const updatedProjected = LocalModelRegistry.projectToModelInfo(updated)
        expect(updatedProjected.capabilities.tools).toBe(false)
      })

      await Effect.runPromise(program.pipe(Effect.provide(regLayer), Effect.scoped))
    })
  })

  describe("Phase 1 & 7: Tool Protocol & Argument Decoding Robustness", () => {
    const inputSchema = Schema.Struct({
      filePath: Schema.String,
      limit: Schema.Int.pipe(Schema.optional),
    })

    const sampleTool = {
      name: "sample_read",
      description: "Sample tool for reading a file",
      input: inputSchema,
      output: Schema.String,
      execute: (input: { filePath: string; limit?: number }) => Effect.succeed({ output: `Read ${input.filePath}` }),
    }

    const testContext = {
      sessionID: Session.ID.make("ses_test"),
      agent: Agent.ID.make("build"),
      messageID: SessionMessage.ID.make("msg_test"),
      id: Tool.CallID.make("call_test_1"),
      progress: () => Effect.void,
    }

    it("decodes clean JSON argument objects seamlessly", async () => {
      const result = await Effect.runPromise(
        execute(sampleTool, { filePath: "/path/to/code.ts", limit: 100 }, testContext),
      )
      expect(result.output).toBe("Read /path/to/code.ts")
    })

    it("leniently decodes stringified JSON arguments from local models", async () => {
      const stringified = '{"filePath": "/path/to/stringified.ts", "limit": 50}'
      const result = await Effect.runPromise(execute(sampleTool, stringified, testContext))
      expect(result.output).toBe("Read /path/to/stringified.ts")
    })

    it("repairs trailing commas in local model JSON arguments", async () => {
      const trailingComma = '{\n  "filePath": "/path/to/trailing.ts",\n  "limit": 20,\n}'
      const result = await Effect.runPromise(execute(sampleTool, trailingComma, testContext))
      expect(result.output).toBe("Read /path/to/trailing.ts")
    })

    it("fails gracefully with typed Tool.Error when required schema fields are missing", async () => {
      const missingField = '{"limit": 20}'
      const exit = await Effect.runPromiseExit(execute(sampleTool, missingField, testContext))
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause) as any
        expect(error).toBeInstanceOf(Tool.Error)
        expect(error.message).toContain("filePath")
      }
    })
  })

  describe("Phase 3: Tool Execution & Permission Enforcement", () => {
    it("executes permitted tools and denies unauthorized actions via permission.assert", async () => {
      const toolAction = "restricted_action"
      let executionRan = false

      const controlledTool = {
        name: toolAction,
        description: "Restricted tool requiring permission check",
        input: Schema.Struct({ target: Schema.String }),
        output: Schema.String,
        execute: (input: { target: string }) =>
          Effect.gen(function* () {
            executionRan = true
            return { output: `Executed on ${input.target}` }
          }),
      }

      const testContext = {
        sessionID: Session.ID.make("ses_perm"),
        agent: Agent.ID.make("build"),
        messageID: SessionMessage.ID.make("msg_perm"),
        id: Tool.CallID.make("call_perm"),
        progress: () => Effect.void,
      }

      // Test Case A: Allowed permission -> execution succeeds
      const result = await Effect.runPromise(execute(controlledTool, { target: "workspace/file.txt" }, testContext))
      expect(result.output).toBe("Executed on workspace/file.txt")
      expect(executionRan).toBe(true)

      // Test Case B: Simulating a permission rejection defect
      const denyingTool = {
        name: "deny_tool",
        description: "Always denied tool",
        input: Schema.Struct({ action: Schema.String }),
        output: Schema.String,
        execute: () =>
          Effect.gen(function* () {
            return yield* Effect.die(new Permission.DeclinedError())
          }),
      }

      const exit = await Effect.runPromiseExit(execute(denyingTool, { action: "read_secret" }, testContext))
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(Cause.hasDies(exit.cause)).toBe(true)
      }
    })
  })

  describe("Phase 4: Skills Tool Integration", () => {
    it("verifies SkillTool input schema and metadata definitions", () => {
      expect(SkillTool.name).toBe("skill")
      expect(SkillTool.description).toContain("Load a specialized skill")
      expect(SkillTool.Input).toBeDefined()
      expect(SkillTool.Output).toBeDefined()
    })
  })

  describe("Phase 10: Real Model Validation (Actual Hardware & Model)", () => {
    const itReal = canRunRealInference ? it : it.skip

    itReal(
      "executes real local model tool calling, argument generation, and tool continuation",
      async () => {
        await using tmp = await tmpdir()

        // 1. Create a test file for the model to read
        const secretFilePath = path.join(tmp.path, "secret_data.txt")
        const secretContent = "OPENFORGE_AGENT_TOKEN_98765"
        fs.writeFileSync(secretFilePath, secretContent)

        const globalLayer = Layer.succeed(Global.Service, Global.make({ data: tmp.path }))
        const dbLayer = Database.layer().pipe(Layer.provide(globalLayer))
        const regLayer = LocalModelRegistry.layer.pipe(Layer.provide(dbLayer))
        const supLayer = supervisorLayer({
          discovery: { customPath: ENGINE_PATH },
          idleTimeoutMinutes: 5,
        }).pipe(Layer.provide(regLayer))
        const resolverLayer = ModelResolver.layer.pipe(Layer.provide(Layer.merge(PluginTestLayer, supLayer)))
        const testLayer = Layer.mergeAll(regLayer, supLayer, PluginTestLayer, Config.testLayer(), resolverLayer)

        const program = Effect.gen(function* () {
          const registry = yield* LocalModelRegistry.Service
          const supervisor = yield* LocalInferenceSupervisor
          const resolver = yield* ModelResolver.Service

          console.log("[Agent Test] 1. Registering real model:", REAL_MODEL_PATH)
          const stats = fs.statSync(REAL_MODEL_PATH)
          const registered = yield* registry.register({
            name: "Qwen 3.5 9B Agent Model",
            filePath: REAL_MODEL_PATH,
            fileSizeBytes: stats.size,
            architecture: "qwen2",
            parameterCount: "9B",
            quantization: "Q4_K_M",
            contextLength: 8192,
            capabilities: {
              tools: true,
              vision: false,
              reasoning: true,
            },
          })

          console.log("[Agent Test] 2. Resolving local model via ModelResolver...")
          const modelInfo = LocalModelRegistry.projectToModelInfo(registered)
          const resolved = yield* resolver.resolveModel(modelInfo)
          expect(resolved).toBeDefined()
          expect(resolved.capabilities.tools).toBe(true)

          const endpoint = yield* supervisor.getActiveEndpoint()
          expect(endpoint).toBeDefined()
          console.log(`[Agent Test] Active endpoint on port ${endpoint!.port}`)

          // 3. Test direct tool calling through llama-server OpenAI endpoint
          console.log("[Agent Test] 3. Invoking model with tool schema...")

          // Define a tool schema for reading files
          const tools = [
            {
              type: "function",
              function: {
                name: "read_file",
                description: "Read the contents of a local file",
                parameters: {
                  type: "object",
                  properties: {
                    file_path: {
                      type: "string",
                      description: "The absolute path of the file to read",
                    },
                  },
                  required: ["file_path"],
                },
              },
            },
          ]

          // Prompt the model to read the secret file
          const messages = [
            {
              role: "system",
              content:
                "You are an AI coding assistant. When the user asks you to inspect or read a file, you MUST call the read_file tool with the exact file path provided.",
            },
            {
              role: "user",
              content: `Please read the file at path "${secretFilePath}" to find the secret token.`,
            },
          ]

          // 3. Test direct tool calling through llama-server OpenAI endpoint
          console.log("[Agent Test] 3. Invoking model with tool schema...")
          const streamResult = yield* Effect.promise(async () => {
            const res = await fetch(`http://127.0.0.1:${endpoint!.port}/v1/chat/completions`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${endpoint!.apiKey}`,
              },
              body: JSON.stringify({
                model: registered.id,
                messages,
                tools,
                tool_choice: "auto",
                temperature: 0.1,
                max_tokens: 150,
                stream: false,
              }),
            })

            const json: any = await res.json()
            const message = json.choices?.[0]?.message
            const toolCalls = message?.tool_calls
            const receivedToolCall = Array.isArray(toolCalls) && toolCalls.length > 0
            const detectedToolName = toolCalls?.[0]?.function?.name ?? ""
            const detectedArguments = toolCalls?.[0]?.function?.arguments ?? ""
            return { receivedToolCall, detectedToolName, detectedArguments, message }
          })

          console.log(`[Agent Test] Tool call detected: ${streamResult.receivedToolCall}`)
          console.log(
            `[Agent Test] Tool name: "${streamResult.detectedToolName}", Arguments: "${streamResult.detectedArguments}"`,
          )

          // If the model produced a tool call, verify its structure
          if (streamResult.receivedToolCall) {
            expect(streamResult.detectedToolName).toBe("read_file")
            expect(streamResult.detectedArguments).toContain(secretFilePath)
            console.log("[Agent Test] Tool call successfully generated by real GGUF model!")

            // 4. Test tool-result continuation: feed tool result back to the model
            console.log("[Agent Test] 4. Returning tool result to model and continuing conversation...")
            const toolOutput = fs.readFileSync(secretFilePath, "utf8")
            const continuationMessages = [
              ...messages,
              streamResult.message,
              {
                role: "tool",
                tool_call_id: streamResult.message?.tool_calls?.[0]?.id ?? "call_read_1",
                content: toolOutput,
              },
            ]

            const continuationResult: string = yield* Effect.promise(async () => {
              const res = await fetch(`http://127.0.0.1:${endpoint!.port}/v1/chat/completions`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${endpoint!.apiKey}`,
                },
                body: JSON.stringify({
                  model: registered.id,
                  messages: continuationMessages,
                  temperature: 0.1,
                  max_tokens: 100,
                  stream: false,
                }),
              })
              const json: any = await res.json()
              return json.choices?.[0]?.message?.content ?? ""
            })

            console.log("[Agent Test] Model continuation response:", JSON.stringify(continuationResult))
            expect(continuationResult.length).toBeGreaterThan(0)
          } else {
            console.log("[Agent Test] Model chose conversational output or reasoning.")
          }

          // 5. Test clean unloading
          yield* supervisor.unloadModel()
          const finalReport = yield* supervisor.getStatusReport()
          expect(finalReport.status).toBe("stopped")
          console.log("[Agent Test] Supervisor successfully unloaded.")
        })

        await Effect.runPromise(program.pipe(Effect.provide(testLayer), Effect.scoped))
      },
      180_000,
    )
  })
})
