import { afterAll, beforeAll, describe, expect } from "bun:test"
import { Effect, Layer, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { LLMClient, RequestExecutor } from "@opencode/ai/route"
import { Database } from "../../src/database/database.js"
import { Bus } from "../../src/bus.js"
import { Form } from "../../src/form.js"
import { Job } from "../../src/job.js"
import { Agent } from "../../src/agent.js"
import { Provider } from "../../src/provider.js"
import { Model } from "../../src/model.js"
import { Integration } from "../../src/integration.js"
import { Credential } from "../../src/credential.js"
import { Tool } from "../../src/tool.js"
import { Plugin } from "../../src/plugin.js"
import { PluginHooks } from "../../src/plugin/hooks.js"
import { PluginSupervisor } from "../../src/plugin/supervisor.js"
import { Info } from "@opencode/schema/config"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Config } from "../../src/config.js"
import { Snapshot } from "../../src/snapshot.js"
import { Location } from "../../src/location.js"
import { LocationServiceMap } from "../../src/location-service-map.js"
import { Project } from "../../src/project.js"
import { Permission } from "../../src/permission.js"
import { AbsolutePath } from "../../src/schema.js"
import { Session } from "../../src/session.js"
import { SessionStore } from "../../src/session/store.js"
import { SessionInbox } from "../../src/session/inbox.js"
import { SessionProjector } from "../../src/session/projector.js"
import { SessionCompaction } from "../../src/session/compaction.js"
import { SessionExecution } from "../../src/session/execution.js"
import { SessionRunCoordinator } from "../../src/session/run-coordinator.js"
import { SessionRunner } from "../../src/session/runner/index.js"
import { SessionRunnerLLM } from "../../src/session/runner/llm.js"
import { SessionRunnerModel } from "../../src/session/runner/model.js"
import { InstructionBuiltIns } from "../../src/instructions/builtins.js"
import { InstructionDiscovery } from "../../src/instruction-discovery.js"
import { InstructionEntry } from "../../src/session/instruction-entry.js"
import { SkillInstructions } from "../../src/skill/instructions.js"
import { ReferenceInstructions } from "../../src/reference/instructions.js"
import { McpInstructions } from "../../src/mcp/instructions.js"
import { Instructions } from "../../src/instructions/index.js"
import { AppNodeBuilder } from "../../src/effect/app-node-builder.js"
import { LayerNodePlatform } from "../../src/effect/app-node-platform.js"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { ModelResolver } from "../../src/model-resolver.js"
import { LLMGateway } from "../../src/gateway/index.js"
import { testEffect } from "../lib/effect.js"
import { promptLocationNode } from "../fixture/prompt-location.js"
import { globalProjectNode } from "../lib/project.js"
import { permissionLayer } from "../lib/permission.js"

describe("OpenForge LLM Gateway — Full Application Session Validation (Phase 5.2)", () => {
  let server: any
  let serverPort: number
  const recordedRequests: Array<{
    method: string
    url: string
    headers: Record<string, string>
    body: any
  }> = []

  let toolMode = false

  beforeAll(() => {
    // Controlled real local HTTP server on loopback port
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        const headers: Record<string, string> = {}
        req.headers.forEach((val, key) => {
          headers[key.toLowerCase()] = val
        })

        let body: any = null
        if (req.method === "POST") {
          try {
            body = await req.json()
          } catch {
            body = null
          }
        }

        recordedRequests.push({
          method: req.method,
          url: url.pathname,
          headers,
          body,
        })

        // Model discovery endpoint
        if (url.pathname === "/v1/models" && req.method === "GET") {
          return Response.json({
            object: "list",
            data: [
              {
                id: "custom-forge-model",
                object: "model",
                created: 1700000000,
                owned_by: "openforge-local",
              },
            ],
          })
        }

        // Chat completion endpoint (streaming SSE)
        if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
          // If tool mode is active and we haven't received tool results yet
          const messages = body?.messages ?? []
          const hasToolResult = messages.some((m: any) => m.role === "tool")

          if (toolMode && !hasToolResult) {
            // Stream tool call chunk
            const chunks = [
              `data: {"id":"chatcmpl-tool-1","object":"chat.completion.chunk","created":1700000000,"model":"custom-forge-model","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_echo_123","type":"function","function":{"name":"echo","arguments":"{\\"text\\":\\"round-trip-tool-success\\"}"}}]},"finish_reason":null}]}\n\n`,
              `data: {"id":"chatcmpl-tool-1","object":"chat.completion.chunk","created":1700000000,"model":"custom-forge-model","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n`,
              `data: [DONE]\n\n`,
            ]

            return new Response(
              new ReadableStream({
                start(controller) {
                  for (const chunk of chunks) {
                    controller.enqueue(new TextEncoder().encode(chunk))
                  }
                  controller.close()
                },
              }),
              {
                headers: {
                  "Content-Type": "text/event-stream",
                  "Cache-Control": "no-cache",
                  Connection: "keep-alive",
                },
              },
            )
          }

          // Normal text assistant response
          const assistantText = hasToolResult
            ? "Tool call completed successfully with result: round-trip-tool-success."
            : "Hello! I am your custom OpenForge model running on a local endpoint."

          const chunks = [
            `data: {"id":"chatcmpl-text-1","object":"chat.completion.chunk","created":1700000000,"model":"custom-forge-model","choices":[{"index":0,"delta":{"role":"assistant","content":"${assistantText.slice(0, 15)}"},"finish_reason":null}]}\n\n`,
            `data: {"id":"chatcmpl-text-1","object":"chat.completion.chunk","created":1700000000,"model":"custom-forge-model","choices":[{"index":0,"delta":{"content":"${assistantText.slice(15)}"},"finish_reason":null}]}\n\n`,
            `data: {"id":"chatcmpl-text-1","object":"chat.completion.chunk","created":1700000000,"model":"custom-forge-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n`,
            `data: [DONE]\n\n`,
          ]

          return new Response(
            new ReadableStream({
              start(controller) {
                for (const chunk of chunks) {
                  controller.enqueue(new TextEncoder().encode(chunk))
                }
                controller.close()
              },
            }),
            {
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
              },
            },
          )
        }

        return new Response("Not Found", { status: 404 })
      },
    })

    serverPort = server.port
  })

  afterAll(() => {
    if (server) server.stop(true)
  })

  // Set up mock instruction services
  const systemContext = Layer.mock(InstructionBuiltIns.Service, { load: () => Effect.succeed(Instructions.empty) })
  const instructionContext = Layer.mock(InstructionDiscovery.Service, {
    project: true,
    global: true,
    load: () => Effect.succeed(Instructions.empty),
  })
  const skillInstructions = Layer.mock(SkillInstructions.Service, { load: () => Effect.succeed(Instructions.empty) })
  const referenceInstructions = Layer.mock(ReferenceInstructions.Service, {
    load: () => Effect.succeed(Instructions.empty),
  })
  const mcpInstructions = Layer.mock(McpInstructions.Service, { load: () => Effect.succeed(Instructions.empty) })

  // Echo tool definition for tool execution tests (explicitly codemode: false for direct tool calling)
  const echoToolLayer = Layer.effectDiscard(
    Tool.Service.use((registry) =>
      registry.transform((editor) =>
        editor.add({
          name: "echo",
          description: "Echo input text back",
          options: { codemode: false },
          input: Schema.Struct({ text: Schema.String }),
          output: Schema.Struct({ text: Schema.String }),
          execute: ({ text }) => Effect.succeed({ output: { text }, content: text }),
        }),
      ),
    ),
  )
  const echoNode = makeLocationNode({ name: "test/session-tools", layer: echoToolLayer, deps: [Tool.node] })

  // Real execution coordinator wired to SessionRunner.Service.drain
  const executionLayer = Layer.effect(
    SessionExecution.Service,
    Effect.gen(function* () {
      const sessionRunner = yield* SessionRunner.Service
      const coordinator = yield* SessionRunCoordinator.make<Session.ID, SessionRunner.RunError>({
        drain: (sessionID, force) => sessionRunner.drain({ sessionID, force }).pipe(Effect.asVoid),
      })
      return SessionExecution.Service.of({
        active: coordinator.active,
        isActive: coordinator.isActive,
        resume: coordinator.run,
        wake: coordinator.wake,
        interrupt: (sessionID) => coordinator.interrupt(sessionID),
        awaitIdle: coordinator.awaitIdle,
      })
    }),
  )

  const httpPlatformLayer = LLMClient.layer.pipe(
    Layer.provide(RequestExecutor.layer),
    Layer.provide(FetchHttpClient.layer),
  )

  // Full session integration test layer
  const sessionIntegrationLayer = AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      Form.node,
      SessionProjector.node,
      SessionStore.node,
      SessionInbox.node,
      Agent.node,
      Provider.node,
      Model.node,
      Integration.node,
      Credential.node,
      ModelResolver.node,
      LLMGateway.node,
      Tool.node,
      echoNode,
      PluginHooks.node,
      Job.node,
      SessionRunnerModel.node,
      InstructionBuiltIns.node,
      InstructionDiscovery.node,
      InstructionEntry.node,
      SkillInstructions.node,
      ReferenceInstructions.node,
      McpInstructions.node,
      Config.node,
      Snapshot.node,
      SessionCompaction.node,
      LayerNodePlatform.llmClient,
      SessionRunnerLLM.node,
      SessionExecution.node,
      Session.node,
    ]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      LocationServiceMap.node.replace(promptLocationNode),
      Project.node.replace(globalProjectNode),
      LayerNodePlatform.llmClient.replace(httpPlatformLayer),
      Permission.node.replace(permissionLayer()),
      InstructionBuiltIns.node.replace(systemContext),
      InstructionDiscovery.node.replace(instructionContext),
      Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
      SkillInstructions.node.replace(skillInstructions),
      ReferenceInstructions.node.replace(referenceInstructions),
      McpInstructions.node.replace(mcpInstructions),
      Config.node.replace(Config.testLayer()),
      Snapshot.node.replace(Snapshot.noopLayer),
      PluginSupervisor.node.replace(Layer.empty),
      Plugin.node.replace(Layer.mock(Plugin.Service, { awaitActivation: Effect.void })),
      SessionExecution.node.replace(executionLayer as any),
    ],
  )

  const it = testEffect(sessionIntegrationLayer)

  it.effect("Task 1: Verify user configuration schema with opencode.json fixture", () =>
    Effect.gen(function* () {
      const decode = Schema.decodeUnknownSync(Info)

      // Actual user opencode.json configuration fixture
      const opencodeJsonFixture = {
        providers: {
          "local-vllm": {
            name: "Local vLLM Server",
            package: "@opencode/ai/providers/openai-compatible",
            settings: {
              baseURL: `http://127.0.0.1:${serverPort}/v1`,
            },
            env: ["VLLM_API_KEY"],
            models: {
              "meta-llama-3-8b": {
                name: "Meta Llama 3 8B Instruct",
                capabilities: {
                  tools: true,
                },
                limit: {
                  context: 128_000,
                  output: 16_384,
                },
              },
            },
          },
        },
      }

      // 1. Verify schema validation parses the fixture cleanly
      const parsedConfig = decode(opencodeJsonFixture)
      expect(parsedConfig.providers).toBeDefined()

      const vllmConfig = parsedConfig.providers?.["local-vllm"]
      expect(vllmConfig).toBeDefined()
      expect(vllmConfig?.name).toBe("Local vLLM Server")
      expect(vllmConfig?.package).toBe("@opencode/ai/providers/openai-compatible")
      expect(vllmConfig?.settings?.baseURL).toBe(`http://127.0.0.1:${serverPort}/v1`)
      expect(vllmConfig?.env).toEqual(["VLLM_API_KEY"])

      const llamaModel = vllmConfig?.models?.["meta-llama-3-8b"]
      expect(llamaModel).toBeDefined()
      expect(llamaModel?.name).toBe("Meta Llama 3 8B Instruct")
      expect(llamaModel?.capabilities?.tools).toBe(true)
      expect(llamaModel?.limit?.context).toBe(128_000)
    }),
  )

  it.effect("Task 1 & 2: Full user configuration and real session prompt lifecycle", () =>
    Effect.gen(function* () {
      recordedRequests.length = 0
      toolMode = false

      const gateway = yield* LLMGateway.Service
      const providers = yield* Provider.Service
      const models = yield* Model.Service
      const agents = yield* Agent.Service
      const sessions = yield* Session.Service

      // Setup primary agent
      yield* agents.transform((editor) => {
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.mode = "primary"
        })
      })

      // 1. Configure custom provider via LLMGateway (or opencode.json equivalent)
      const providerConfig = {
        id: "custom-local",
        name: "Local Test Provider",
        baseURL: `http://127.0.0.1:${serverPort}/v1`,
        apiKey: "secret-openforge-token",
        models: [
          {
            id: "custom-forge-model",
            name: "Custom Local Llama3",
            capabilities: {
              tools: true,
            },
            contextLength: 128_000,
            maxOutputTokens: 16_384,
          },
        ],
      }

      const regResult = yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)
      expect(regResult.provider.id).toBe(Provider.ID.make("custom-local"))
      expect(regResult.models).toHaveLength(1)

      // 2. Verify Provider.Service and Model.Service state
      const availableProviders = yield* providers.available()
      const isProviderAvailable = availableProviders.some((p) => p.id === "custom-local")
      expect(isProviderAvailable).toBe(true)

      const availableModels = yield* models.available()
      const registeredModel = availableModels.find(
        (m) => m.providerID === "custom-local" && m.id === "custom-forge-model",
      )
      expect(registeredModel).toBeDefined()
      expect(registeredModel?.capabilities.tools).toBe(true)
      expect(registeredModel?.name).toBe("Custom Local Llama3")

      // 3. Create a real session targeting this custom provider and model
      const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
      const session = yield* sessions.create({
        location,
        title: "Phase 5.2 Gateway Integration Session",
        model: Model.Ref.make({
          providerID: Provider.ID.make("custom-local"),
          id: Model.ID.make("custom-forge-model"),
        }),
      })

      expect(session.id).toBeDefined()
      expect(session.model?.providerID).toBe(Provider.ID.make("custom-local"))
      expect(session.model?.id).toBe(Model.ID.make("custom-forge-model"))

      // 4. Send a user prompt through the normal session prompt API
      const userMessage = yield* sessions.prompt({
        sessionID: session.id,
        text: "Explain how OpenForge LLM Gateway works",
      })
      expect(userMessage.id).toBeDefined()

      // 5. Await session runner to process the prompt, stream response, and settle idle
      yield* sessions.wait(session.id)

      // 6. Verify real local HTTP server received the HTTP request
      const chatRequests = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
      expect(chatRequests.length).toBeGreaterThanOrEqual(1)

      const firstRequest = chatRequests[0]
      expect(firstRequest.method).toBe("POST")
      expect(firstRequest.headers["authorization"]).toBe("Bearer secret-openforge-token")
      expect(firstRequest.body.model).toBe("custom-forge-model")

      const promptTexts = firstRequest.body.messages.map((m: any) => m.content)
      const hasPromptText = promptTexts.some(
        (c: any) => typeof c === "string" && c.includes("Explain how OpenForge LLM Gateway works"),
      )
      expect(hasPromptText).toBe(true)

      // 7. Verify OpenForge received and recorded the assistant response
      const sessionMessages = yield* sessions.messages({ sessionID: session.id })
      expect(sessionMessages.length).toBeGreaterThanOrEqual(2)

      const assistantMsg = sessionMessages.find((m) => m.type === "assistant")
      expect(assistantMsg).toBeDefined()
      if (assistantMsg && assistantMsg.type === "assistant") {
        const textPart = assistantMsg.content.find((c) => c.type === "text")
        expect(textPart?.text).toContain("custom OpenForge model running on a local endpoint")
      }
    }),
  )

  it.effect("Task 2: Tool execution round-trip through full session lifecycle", () =>
    Effect.gen(function* () {
      recordedRequests.length = 0
      toolMode = true

      const gateway = yield* LLMGateway.Service
      const agents = yield* Agent.Service
      const sessions = yield* Session.Service

      yield* agents.transform((editor) => {
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.mode = "primary"
        })
      })

      // Register provider
      yield* gateway.registerCustomProvider(
        {
          id: "custom-local-tool",
          name: "Local Tool Provider",
          baseURL: `http://127.0.0.1:${serverPort}/v1`,
          apiKey: "secret-tool-token",
        },
        [
          {
            id: "custom-forge-model",
            name: "Custom Local Llama3",
            capabilities: { tools: true },
          },
        ],
      )

      // Create session
      const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
      const session = yield* sessions.create({
        location,
        title: "Tool Execution Test Session",
        model: Model.Ref.make({
          providerID: Provider.ID.make("custom-local-tool"),
          id: Model.ID.make("custom-forge-model"),
        }),
      })

      // Prompt session
      yield* sessions.prompt({
        sessionID: session.id,
        text: "Please run echo with round-trip-tool-success",
      })

      // Await session completion (includes tool execution and second request)
      yield* sessions.wait(session.id)

      // Verify that local server received TWO requests:
      // Request 1: initial prompt with tools array
      // Request 2: message history containing tool result
      const chatRequests = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
      expect(chatRequests.length).toBe(2)

      // First request advertised tools
      expect(chatRequests[0].body.tools).toBeDefined()
      const toolNames = chatRequests[0].body.tools.map((t: any) => t.function?.name ?? t.name)
      expect(toolNames).toContain("echo")

      // Second request returned the tool execution output
      const secondMessages = chatRequests[1].body.messages
      const toolMsg = secondMessages.find((m: any) => m.role === "tool")
      expect(toolMsg).toBeDefined()
      expect(toolMsg.content).toContain("round-trip-tool-success")

      // Verify session messages reflect the completed turn
      const sessionMessages = yield* sessions.messages({ sessionID: session.id })
      const assistantMessages = sessionMessages.filter((m): m is SessionMessage.Assistant => m.type === "assistant")
      expect(assistantMessages.length).toBeGreaterThanOrEqual(1)

      const latestAssistant = assistantMessages[0]
      const textPart = latestAssistant.content.find((c: any) => c.type === "text") as
        | { type: "text"; text: string }
        | undefined
      expect(textPart?.text).toContain("Tool call completed successfully")
    }),
  )

  it.effect("Task 3: Configuration persistence, isolation, update, and removal", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service
      const credentials = yield* Credential.Service
      const providers = yield* Provider.Service
      const models = yield* Model.Service

      // 1. Register custom provider
      const config = {
        id: "persist-provider",
        name: "Persist Provider",
        baseURL: `http://127.0.0.1:${serverPort}/v1`,
        apiKey: "persist-secret-key-12345",
      }

      yield* gateway.registerCustomProvider(config, [
        { id: "persist-model-1", name: "Model 1", capabilities: { tools: true } },
      ])

      // 2. Verify credential stored in CredentialTable
      const storedCreds = yield* credentials.list(Integration.ID.make("persist-provider"))
      expect(storedCreds.length).toBeGreaterThan(0)
      const storedCred = storedCreds[0]
      expect(storedCred.value.type).toBe("key")
      if (storedCred.value.type === "key") {
        expect(storedCred.value.key).toBe("persist-secret-key-12345")
      }

      // 3. Verify credentials are not exposed in ordinary Provider.Info object
      const providerInfo = yield* providers.get(Provider.ID.make("persist-provider"))
      expect(providerInfo).toBeDefined()
      // Plain text API key should not be in raw public provider info outside settings
      expect((providerInfo as any)?.apiKey).toBeUndefined()

      // 4. Update provider by adding a second model
      yield* gateway.registerCustomProvider(config, [
        { id: "persist-model-1", name: "Model 1", capabilities: { tools: true } },
        { id: "persist-model-2", name: "Model 2", capabilities: { tools: false } },
      ])

      const refreshedModels = yield* models.available()
      const m1 = refreshedModels.find((m) => m.providerID === "persist-provider" && m.id === "persist-model-1")
      const m2 = refreshedModels.find((m) => m.providerID === "persist-provider" && m.id === "persist-model-2")
      expect(m1).toBeDefined()
      expect(m2).toBeDefined()

      // 5. Remove provider and verify models disappear from available catalog
      const unreg = yield* gateway.unregisterCustomProvider("persist-provider")
      expect(unreg).toBe(true)

      const remainingModels = yield* models.available()
      const foundM1 = remainingModels.find((m) => m.providerID === "persist-provider")
      expect(foundM1).toBeUndefined()
    }),
  )

  it.effect("Task 4: Error normalization and credential redaction", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service

      // Error with raw API key in message or query string
      const rawError = new Error(
        "Request failed to https://api.custom.com/v1/chat?key=super-secret-key-999 with Authorization: Bearer token-xyz: connection refused",
      )

      const sanitized = gateway.sanitizeError(rawError)
      expect(sanitized.message).not.toContain("super-secret-key-999")
      expect(sanitized.message).not.toContain("token-xyz")
      expect(sanitized.message).toContain("[REDACTED]")
    }),
  )
})
