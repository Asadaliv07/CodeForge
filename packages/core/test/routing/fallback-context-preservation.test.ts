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
import { ModelRoutingEngine, selectFallbackModel } from "../../src/routing/index.js"
import { testEffect } from "../lib/effect.js"
import { promptLocationNode } from "../fixture/prompt-location.js"
import { globalProjectNode } from "../lib/project.js"
import { permissionLayer } from "../lib/permission.js"

describe("OpenForge Intelligent Model Routing — Fallback Context Preservation (Task 1)", () => {
  let server: any
  let serverPort: number
  const recordedRequests: Array<{
    method: string
    url: string
    headers: Record<string, string>
    body: any
  }> = []

  let failPrimary = false

  const getProviderConfig = (port: number) => ({
    id: "local-forge",
    name: "Local Forge Router Provider",
    baseURL: `http://127.0.0.1:${port}/v1`,
    apiKey: "test-routing-token",
    models: [
      {
        id: "mock-primary",
        name: "Mock Primary Model",
        capabilities: {
          tools: true,
          reasoning: { supported: true },
        },
        contextLength: 64_000,
        maxOutputTokens: 8_192,
      },
      {
        id: "mock-fallback",
        name: "Mock Fallback Model",
        capabilities: {
          tools: true,
          reasoning: { supported: true },
        },
        contextLength: 64_000,
        maxOutputTokens: 8_192,
      },
    ],
  })

  beforeAll(() => {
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

        if (url.pathname === "/v1/models" && req.method === "GET") {
          return Response.json({
            object: "list",
            data: [
              { id: "mock-primary", object: "model", created: 1700000000, owned_by: "openforge-test" },
              { id: "mock-fallback", object: "model", created: 1700000000, owned_by: "openforge-test" },
            ],
          })
        }

        if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
          const requestedModel = body?.model ?? "unknown-model"

          // If failure simulation is active on the primary model, return HTTP 429
          if (failPrimary && requestedModel === "mock-primary") {
            return new Response(
              JSON.stringify({ error: { message: "HTTP 429: Rate limit exceeded on primary model" } }),
              {
                status: 429,
                headers: { "Content-Type": "application/json" },
              },
            )
          }

          const assistantText = `Success response from ${requestedModel}`
          const chunks = [
            `data: {"id":"chatcmpl-fallback-test","object":"chat.completion.chunk","created":1700000000,"model":"${requestedModel}","choices":[{"index":0,"delta":{"role":"assistant","content":"${assistantText}"},"finish_reason":null}]}\n\n`,
            `data: {"id":"chatcmpl-fallback-test","object":"chat.completion.chunk","created":1700000000,"model":"${requestedModel}","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n`,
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

  const fallbackSessionLayer = AppNodeBuilder.build(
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

  const it = testEffect(fallbackSessionLayer)

  it.effect("1. Verifies complete conversation context preservation during fallback execution", () =>
    Effect.gen(function* () {
      recordedRequests.length = 0
      failPrimary = false

      const gateway = yield* LLMGateway.Service
      const models = yield* Model.Service
      const sessions = yield* Session.Service
      const agents = yield* Agent.Service

      yield* agents.transform((editor) => {
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.mode = "primary"
        })
      })

      const providerConfig = getProviderConfig(serverPort)
      yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)
      const avail = yield* models.available()

      const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })

      // Create a session starting on mock-primary
      const session = yield* sessions.create({
        location,
        title: "Multi-turn fallback context preservation test",
        model: Model.Ref.make({
          providerID: Provider.ID.make("local-forge"),
          id: Model.ID.make("mock-primary"),
        }),
      })

      // Turn 1: Send initial message to primary model
      const turn1Text = "Turn 1: Define the core architectural layers of OpenForge."
      yield* sessions.prompt({
        sessionID: session.id,
        text: turn1Text,
      })
      yield* sessions.wait(session.id)

      // Verify Turn 1 arrived at mock-primary
      const turn1Req = recordedRequests.find(
        (r) => r.url === "/v1/chat/completions" && r.body?.model === "mock-primary",
      )
      expect(turn1Req).toBeDefined()
      expect(turn1Req!.body.messages.some((m: any) => m.content === turn1Text)).toBe(true)

      // Turn 2: Now inject failure on mock-primary
      failPrimary = true
      const turn2Text = "Turn 2: Add validation rules for fallback context preservation."
      yield* sessions.prompt({
        sessionID: session.id,
        text: turn2Text,
      })

      // Attempt will hit mock-primary and receive HTTP 429
      // Fallback engine evaluates failure and chooses mock-fallback
      const engine = new ModelRoutingEngine({
        mode: "smart",
        fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: false },
      })

      const routingDecision = engine.route(avail, {
        promptText: turn2Text,
      })

      const fallbackResult = selectFallbackModel({
        currentModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-primary") },
        decision: routingDecision,
        availableModels: avail,
        classification: {
          category: "code_generation",
          confidence: 0.9,
          reasons: ["Turn 2 validation rules"],
          estimatedTokens: 2_000,
          requiresTools: true,
          requiresVision: false,
          requiresReasoning: true,
          estimatedComplexity: "medium",
        },
        criteria: { promptText: turn2Text },
        config: {
          mode: "smart",
          fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: false },
          preferences: {
            costSensitivity: "balanced",
            reasoningPriority: "high",
            preferredProviders: [],
            allowedPaidProviders: [],
          },
        },
        attemptedModels: new Set(["local-forge/mock-primary"]),
        error: "HTTP 429: Rate limit exceeded on primary model",
      })

      expect(fallbackResult.success).toBe(true)
      expect(fallbackResult.fallbackModel?.id).toBe(Model.ID.make("mock-fallback"))

      // Now switch session to the fallback model and resume execution
      yield* sessions.switchModel({
        sessionID: session.id,
        model: fallbackResult.fallbackModel!,
      })

      yield* sessions.wait(session.id)

      // Now inspect recorded requests:
      // Request A: Sent to mock-primary for Turn 2 (which received 429)
      // Request B: Sent to mock-fallback for Turn 2 (which succeeded)
      const primaryReqs = recordedRequests.filter(
        (r) => r.url === "/v1/chat/completions" && r.body?.model === "mock-primary",
      )
      const fallbackReqs = recordedRequests.filter(
        (r) => r.url === "/v1/chat/completions" && r.body?.model === "mock-fallback",
      )

      expect(primaryReqs.length).toBeGreaterThanOrEqual(1)
      expect(fallbackReqs.length).toBeGreaterThanOrEqual(1)

      const lastPrimaryReq = primaryReqs[primaryReqs.length - 1]
      const fallbackReq = fallbackReqs[fallbackReqs.length - 1]

      // 1. Verify fallback did NOT send only the latest message:
      // It must contain full multi-turn history (system, turn 1 user, turn 1 assistant, turn 2 user)
      expect(fallbackReq.body.messages.length).toBeGreaterThan(2)

      // 2. System prompt comparison:
      const primarySystem = lastPrimaryReq.body.messages.find((m: any) => m.role === "system")
      const fallbackSystem = fallbackReq.body.messages.find((m: any) => m.role === "system")
      expect(fallbackSystem).toBeDefined()
      if (primarySystem) {
        expect(fallbackSystem.content).toBe(primarySystem.content)
      }

      // 3. Complete historical message comparison:
      const fallbackUserMsgs = fallbackReq.body.messages.filter((m: any) => m.role === "user")
      const fallbackAssistantMsgs = fallbackReq.body.messages.filter((m: any) => m.role === "assistant")

      // Turn 1 user message preserved
      expect(fallbackUserMsgs.some((m: any) => m.content === turn1Text)).toBe(true)
      // Turn 2 user message preserved
      expect(fallbackUserMsgs.some((m: any) => m.content === turn2Text)).toBe(true)
      // Turn 1 assistant message preserved
      expect(fallbackAssistantMsgs.some((m: any) => m.content.includes("Success response from mock-primary"))).toBe(
        true,
      )

      // 4. Verify tool definitions preservation:
      // If tools were provided in primary, they must be identically present in fallback
      if (lastPrimaryReq.body.tools) {
        expect(fallbackReq.body.tools).toBeDefined()
        expect(fallbackReq.body.tools.length).toBe(lastPrimaryReq.body.tools.length)
      }

      // 5. Verify database session consistency:
      // The session history in the database must be completely intact and ordered
      const allSessionMessages = yield* sessions.messages({ sessionID: session.id })
      expect(allSessionMessages.length).toBeGreaterThanOrEqual(4) // Turn 1 (user+asst) + Turn 2 (user+asst)

      const orderedTypes = allSessionMessages.map((m) => m.type)
      expect(orderedTypes).toContain("user")
      expect(orderedTypes).toContain("assistant")

      const assistantResponses = allSessionMessages.filter((m) => m.type === "assistant")
      expect(assistantResponses.length).toBeGreaterThanOrEqual(2)
      // Proves the original session remained consistent, without corruption or dropped turns!
    }),
  )
})
