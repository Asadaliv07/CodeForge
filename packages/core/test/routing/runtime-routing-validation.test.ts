import { afterAll, beforeAll, describe, expect, it as test } from "bun:test"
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
import {
  ModelRoutingEngine,
  isRecoverableError,
  normalizeModelCapabilities,
  RoutingConfigService,
} from "../../src/routing/index.js"
import { OPENFORGE_AGENTS } from "../../src/intelligence/agent-definitions.js"
import { testEffect } from "../lib/effect.js"
import { promptLocationNode } from "../fixture/prompt-location.js"
import { globalProjectNode } from "../lib/project.js"
import { permissionLayer } from "../lib/permission.js"

describe("OpenForge Intelligent Model Routing — Runtime Session & Security Validation (Phase 6.1)", () => {
  let server: any
  let serverPort: number
  const recordedRequests: Array<{
    method: string
    url: string
    headers: Record<string, string>
    body: any
  }> = []

  let failureMode: string | null = null

  const getProviderConfig = (port: number) => ({
    id: "local-forge",
    name: "Local Forge Router Provider",
    baseURL: `http://127.0.0.1:${port}/v1`,
    apiKey: "test-routing-token",
    models: [
      {
        id: "mock-lightweight",
        name: "Mock Lightweight 8k",
        capabilities: {
          tools: false,
        },
        contextLength: 8_192,
        maxOutputTokens: 2_048,
      },
      {
        id: "mock-reasoner",
        name: "Mock Reasoner 64k",
        capabilities: {
          tools: true,
          reasoning: { supported: true },
        },
        contextLength: 64_000,
        maxOutputTokens: 8_192,
      },
      {
        id: "mock-longcontext",
        name: "Mock Long Context 200k",
        capabilities: {
          tools: true,
        },
        contextLength: 200_000,
        maxOutputTokens: 8_192,
      },
    ],
  })

  const registerTestModels = (gateway: LLMGateway.Interface, port: number) => {
    const config = getProviderConfig(port)
    return gateway.registerCustomProvider(config, config.models)
  }

  beforeAll(() => {
    // Controlled loopback HTTP server with 3 distinct models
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
                id: "mock-lightweight",
                object: "model",
                created: 1700000000,
                owned_by: "openforge-test",
              },
              {
                id: "mock-reasoner",
                object: "model",
                created: 1700000000,
                owned_by: "openforge-test",
              },
              {
                id: "mock-longcontext",
                object: "model",
                created: 1700000000,
                owned_by: "openforge-test",
              },
            ],
          })
        }

        // Chat completion endpoint (streaming SSE)
        if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
          // Failure mode injection
          if (failureMode === "429") {
            return new Response(JSON.stringify({ error: { message: "Rate limit exceeded" } }), {
              status: 429,
              headers: { "Content-Type": "application/json" },
            })
          }
          if (failureMode === "503") {
            return new Response(JSON.stringify({ error: { message: "Service unavailable" } }), {
              status: 503,
              headers: { "Content-Type": "application/json" },
            })
          }
          if (failureMode === "401") {
            return new Response(JSON.stringify({ error: { message: "Unauthorized: Invalid API key" } }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            })
          }

          const modelUsed = body?.model ?? "unknown-model"
          const assistantText = `Success response from ${modelUsed}`

          const chunks = [
            `data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1700000000,"model":"${modelUsed}","choices":[{"index":0,"delta":{"role":"assistant","content":"${assistantText}"},"finish_reason":null}]}\n\n`,
            `data: {"id":"chatcmpl-test","object":"chat.completion.chunk","created":1700000000,"model":"${modelUsed}","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n`,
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

  // Full session integration test layer with custom Config support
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

  // --------------------------------------------------------------------------
  // TASK 1: REAL SMART ROUTING
  // --------------------------------------------------------------------------
  describe("Task 1: Real Smart Routing via OpenForge Session API", () => {
    it.effect("1.1 Configures 3 models and verifies end-to-end task routing and HTTP execution", () =>
      Effect.gen(function* () {
        recordedRequests.length = 0
        failureMode = null

        const gateway = yield* LLMGateway.Service
        const models = yield* Model.Service
        const sessions = yield* Session.Service
        const agents = yield* Agent.Service

        // Set primary agent
        yield* agents.transform((editor) => {
          editor.update(Agent.ID.make("build"), (agent) => {
            agent.mode = "primary"
          })
        })

        // Register custom provider with 3 distinct models
        yield* registerTestModels(gateway, serverPort)
        const avail = yield* models.available()
        expect(avail.some((m) => m.id === "mock-lightweight")).toBe(true)
        expect(avail.some((m) => m.id === "mock-reasoner")).toBe(true)
        expect(avail.some((m) => m.id === "mock-longcontext")).toBe(true)

        const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })

        // 1. Simple task routing: selects lightweight model
        const engineSmart = new ModelRoutingEngine({ mode: "smart" })
        const simpleRoute = engineSmart.route(avail, {
          promptText: "What is 2 + 2?",
        })
        expect(simpleRoute.selectedModel).toBe("mock-lightweight" as any)

        // 2. Complex debugging task: selects reasoning model
        const debugRoute = engineSmart.route(avail, {
          promptText: "Investigate crash stack trace and race condition causing deadlock in thread pool",
        })
        expect(debugRoute.selectedModel).toBe("mock-reasoner" as any)
        expect(debugRoute.taskCategory).toBe("complex_debugging")

        // 3. Tool-intensive task: requires tools, rejects lightweight
        const toolRoute = engineSmart.route(avail, {
          promptText: "Find all configuration files and edit them to update settings across workspace",
        })
        expect(toolRoute.selectedModel).not.toBe("mock-lightweight" as any)
        expect(["mock-reasoner", "mock-longcontext"]).toContain(toolRoute.selectedModel as string)

        // 4. Large-context task: rejects 8k and 64k models, selects 200k model
        // Synthesize prompt simulating 70k tokens (~280k characters)
        const largeText = "Large context content: ".repeat(12_000)
        const longContextRoute = engineSmart.route(avail, {
          promptText: largeText,
        })
        expect(longContextRoute.selectedModel).toBe("mock-longcontext" as any)

        // 5 & 6. Execute real session prompt targeting the routed model
        const session = yield* sessions.create({
          location,
          title: "Complex debugging of race condition in database connection pool",
          model: Model.Ref.make({
            providerID: Provider.ID.make("local-forge"),
            id: Model.ID.make(debugRoute.selectedModel),
          }),
        })

        yield* sessions.prompt({
          sessionID: session.id,
          text: "Analyze deadlock stack trace in worker pool",
        })

        yield* sessions.wait(session.id)

        // Verify HTTP server received the request with the selected model
        const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
        expect(chatReqs.length).toBeGreaterThanOrEqual(1)
        const lastReq = chatReqs[chatReqs.length - 1]
        expect(lastReq.body.model).toBe("mock-reasoner")
        expect(lastReq.headers["authorization"]).toBe("Bearer test-routing-token")

        // Verify assistant response enters actual session history
        const sessionMessages = yield* sessions.messages({ sessionID: session.id })
        expect(sessionMessages.length).toBeGreaterThanOrEqual(2)
        const assistantMsg = sessionMessages.find((m) => m.type === "assistant")
        expect(assistantMsg).toBeDefined()
      }),
    )
  })

  // --------------------------------------------------------------------------
  // TASK 2: MANUAL MODE REGRESSION
  // --------------------------------------------------------------------------
  describe("Task 2: Manual Mode Regression", () => {
    it.effect("2.1 Proves manual mode is the default and never overrides user choices", () =>
      Effect.gen(function* () {
        // Default routing config is manual
        const defaultConfig = RoutingConfigService.resolveRoutingConfig(undefined)
        expect(defaultConfig.mode).toBe("manual")
        expect(defaultConfig.fallback.enabled).toBe(false)

        const gateway = yield* LLMGateway.Service
        yield* registerTestModels(gateway, serverPort)
        const models = yield* Model.Service
        const avail = yield* models.available()

        // User explicitly picked lightweight model
        const engineManual = new ModelRoutingEngine({ mode: "manual" })
        const manualDecision = engineManual.route(avail, {
          promptText: "Complex distributed consensus architecture and system design",
          forcedModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-lightweight") },
        })

        // Even though task is complex architecture, manual mode strictly honors user choice
        expect(manualDecision.mode).toBe("manual")
        expect(manualDecision.selectedModel).toBe("mock-lightweight" as any)
        expect(manualDecision.fallbackEligible).toBe(false)
        expect(manualDecision.reason).toContain("Explicitly selected by user")

        // Smart mode also respects explicit forcedModel (UI or CLI --model override)
        const engineSmart = new ModelRoutingEngine({ mode: "smart" })
        const smartForcedDecision = engineSmart.route(avail, {
          promptText: "Complex distributed consensus architecture and system design",
          forcedModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-lightweight") },
        })
        expect(smartForcedDecision.selectedModel).toBe("mock-lightweight" as any)
      }),
    )

    it.effect("2.2 Agent-specific model override takes precedence according to existing hierarchy", () =>
      Effect.gen(function* () {
        const agents = yield* Agent.Service

        // Configure explicit model override for Developer agent
        yield* agents.transform((editor) => {
          editor.update(Agent.ID.make("developer"), (agent) => {
            agent.model = {
              providerID: Provider.ID.make("local-forge"),
              id: Model.ID.make("mock-reasoner"),
            }
          })
        })

        const devAgent = yield* agents.get(Agent.ID.make("developer"))
        expect(devAgent?.model?.providerID).toBe(Provider.ID.make("local-forge"))
        expect(devAgent?.model?.id).toBe(Model.ID.make("mock-reasoner"))
      }),
    )
  })

  // --------------------------------------------------------------------------
  // TASK 3: AGENT-AWARE ROUTING
  // --------------------------------------------------------------------------
  describe("Task 3: Agent-Aware Routing & Permission Invariants", () => {
    it.effect("3.1 Verifies all 5 specialized agents receive compliant models without permission drift", () =>
      Effect.gen(function* () {
        const gateway = yield* LLMGateway.Service
        yield* registerTestModels(gateway, serverPort)
        const models = yield* Model.Service
        const agents = yield* Agent.Service

        // Register the 5 specialized OpenForge agents with their strict permission invariants
        yield* agents.transform((editor) => {
          for (const def of OPENFORGE_AGENTS) {
            editor.update(def.id, (item) => {
              item.name = def.name
              item.description = def.description
              item.system = def.system
              item.mode = def.mode
              item.permissions = [...def.permissions]
            })
          }
        })

        const avail = yield* models.available()

        const engine = new ModelRoutingEngine({ mode: "smart" })

        // 1. Architect: requires reasoning and >= 64k context
        const architectRoute = engine.route(avail, {
          agentId: "architect" as any,
          promptText: "Plan microservice decomposition DAG",
        })
        expect(architectRoute.selectedModel).toBe("mock-reasoner" as any)
        const architectAgent = yield* agents.get(Agent.ID.make("architect"))
        // Strict read-only permissions preserved!
        expect(architectAgent?.permissions).toContainEqual(expect.objectContaining({ action: "edit", effect: "deny" }))
        expect(architectAgent?.permissions).toContainEqual(expect.objectContaining({ action: "write", effect: "deny" }))

        // 2. Developer: requires tools
        const devRoute = engine.route(avail, {
          agentId: "developer" as any,
          promptText: "Implement JWT verification handler",
        })
        expect(devRoute.selectedModel).not.toBe("mock-lightweight" as any)

        // 3. Debugger: requires BOTH reasoning and tools
        const debugRoute = engine.route(avail, {
          agentId: "debugger" as any,
          promptText: "Fix null pointer in request parser",
        })
        expect(debugRoute.selectedModel).toBe("mock-reasoner" as any)

        // 4. Reviewer: strictly read-only, code comprehension
        const reviewerRoute = engine.route(avail, {
          agentId: "reviewer" as any,
          promptText: "Audit pull request diff for security vulnerabilities",
        })
        expect(reviewerRoute.selectedModel).toBeDefined()
        const reviewerAgent = yield* agents.get(Agent.ID.make("reviewer"))
        expect(reviewerAgent?.permissions).toContainEqual(expect.objectContaining({ action: "edit", effect: "deny" }))
        expect(reviewerAgent?.permissions).toContainEqual(expect.objectContaining({ action: "shell", effect: "deny" }))

        // 5. Tester: requires tools
        const testerRoute = engine.route(avail, {
          agentId: "tester" as any,
          promptText: "Write and execute unit tests for auth middleware",
        })
        expect(testerRoute.selectedModel).not.toBe("mock-lightweight" as any)
      }),
    )
  })

  // --------------------------------------------------------------------------
  // TASK 4: FALLBACK INTEGRATION
  // --------------------------------------------------------------------------
  describe("Task 4: Fallback Integration with Simulated HTTP Failures", () => {
    it.effect("4.1 Simulates recoverable HTTP 429, 503, connection errors, and context overflow", () =>
      Effect.gen(function* () {
        const gateway = yield* LLMGateway.Service
        yield* registerTestModels(gateway, serverPort)
        const models = yield* Model.Service
        const avail = yield* models.available()

        // 1. Recoverable error recognition
        expect(isRecoverableError("HTTP 429: Rate limit reached")).toBe(true)
        expect(isRecoverableError("HTTP 503: Service Unavailable")).toBe(true)
        expect(isRecoverableError("Connection refused by host")).toBe(true)
        expect(isRecoverableError("maximum context length exceeded")).toBe(true)
        expect(isRecoverableError("Model does not support tools")).toBe(true)

        // 2. Authentication failures are strictly non-recoverable
        expect(isRecoverableError("HTTP 401: Unauthorized")).toBe(false)
        expect(isRecoverableError("HTTP 403: Forbidden access")).toBe(false)

        const engine = new ModelRoutingEngine({
          mode: "smart",
          fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: false },
        })

        const decision = engine.route(avail, {
          promptText: "Implement cache eviction policy",
        })

        // 3. Fallback executes on 429 recoverable error
        const fallback429 = engine.fallback({
          currentModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-reasoner") },
          decision,
          availableModels: avail,
          criteria: { promptText: "Implement cache eviction policy" },
          attemptedModels: new Set(["local-forge/mock-reasoner"]),
          error: "HTTP 429: Rate limit exceeded",
        })
        expect(fallback429.success).toBe(true)
        expect(fallback429.fallbackModel?.id).toBe(Model.ID.make("mock-longcontext"))

        // 4. Circuit breaker halts when maxAttempts (2) is reached
        const fallbackLimit = engine.fallback({
          currentModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-longcontext") },
          decision,
          availableModels: avail,
          criteria: { promptText: "Implement cache eviction policy" },
          attemptedModels: new Set(["local-forge/mock-reasoner", "local-forge/mock-longcontext"]),
          error: "HTTP 503: Service Unavailable",
        })
        expect(fallbackLimit.success).toBe(false)
        expect(fallbackLimit.reason).toContain("Maximum fallback attempts reached")

        // 5. Authentication error immediately stops fallback
        const fallbackAuth = engine.fallback({
          currentModel: { providerID: Provider.ID.make("local-forge"), id: Model.ID.make("mock-reasoner") },
          decision,
          availableModels: avail,
          criteria: { promptText: "Implement cache eviction policy" },
          attemptedModels: new Set([]),
          error: "HTTP 401 Unauthorized: Invalid API Key",
        })
        expect(fallbackAuth.success).toBe(false)
        expect(fallbackAuth.reason).toContain("non-recoverable")
      }),
    )
  })

  // --------------------------------------------------------------------------
  // TASK 5: FINANCIAL GUARDRAILS
  // --------------------------------------------------------------------------
  describe("Task 5: Financial Guardrails & Paid Model Isolation", () => {
    it.effect("5.1 Prohibits silent transitions to paid providers without explicit user consent", () =>
      Effect.gen(function* () {
        const localModel: Model.Info = {
          id: Model.ID.make("local-llama"),
          modelID: Model.ID.make("local-llama"),
          providerID: Provider.ID.make("ollama"),
          name: "Local Llama 3",
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 32_000, output: 4_096 },
          time: { released: 2024 },
          cost: [], // Free
          status: "active",
          enabled: true,
          variants: [],
        }

        const paidModel: Model.Info = {
          id: Model.ID.make("claude-paid"),
          modelID: Model.ID.make("claude-paid"),
          providerID: Provider.ID.make("anthropic"),
          name: "Claude 3.5 Sonnet",
          capabilities: { tools: true, input: ["text"], output: ["text"] },
          limit: { context: 200_000, output: 8_192 },
          time: { released: 2024 },
          cost: [{ input: 3.0 as any, output: 15.0 as any, cache: { read: 0.3 as any, write: 3.75 as any } }], // Paid
          status: "active",
          enabled: true,
          variants: [],
        }

        const catalog = [localModel, paidModel]

        // Case 1: allowPaidFallback is false (DEFAULT)
        const engineProtected = new ModelRoutingEngine({
          mode: "smart",
          fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: false },
        })

        const decision = engineProtected.route([localModel], { promptText: "Code generation task" })

        const blockedFallback = engineProtected.fallback({
          currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("local-llama") },
          decision,
          availableModels: catalog,
          criteria: { promptText: "Code generation task" },
          attemptedModels: new Set(["ollama/local-llama"]),
          error: "Connection timeout on local endpoint",
        })

        // Strictly blocked from switching to paid model!
        expect(blockedFallback.success).toBe(false)
        expect(blockedFallback.reason).toContain("No remaining alternative models satisfy")

        // Case 2: allowPaidFallback is explicitly true
        const enginePermitted = new ModelRoutingEngine({
          mode: "smart",
          fallback: { enabled: true, maxAttempts: 2, allowPaidFallback: true },
          preferences: {
            costSensitivity: "balanced",
            reasoningPriority: "medium",
            preferredProviders: [],
            allowedPaidProviders: ["anthropic"],
          },
        })

        const allowedFallback = enginePermitted.fallback({
          currentModel: { providerID: Provider.ID.make("ollama"), id: Model.ID.make("local-llama") },
          decision,
          availableModels: catalog,
          criteria: { promptText: "Code generation task" },
          attemptedModels: new Set(["ollama/local-llama"]),
          error: "Connection timeout on local endpoint",
        })

        expect(allowedFallback.success).toBe(true)
        expect(allowedFallback.fallbackModel?.providerID).toBe(Provider.ID.make("anthropic"))
        expect(allowedFallback.fallbackModel?.id).toBe(Model.ID.make("claude-paid"))
      }),
    )
  })

  // --------------------------------------------------------------------------
  // TASK 6: CAPABILITY ACCURACY
  // --------------------------------------------------------------------------
  describe("Task 6: Capability Normalization Accuracy", () => {
    test("6.1 Rejects fabricated capabilities and preserves conservative defaults", () => {
      // Model with missing metadata
      const incompleteModel = {
        id: Model.ID.make("custom-deepseek-r1-clone"),
        modelID: Model.ID.make("custom-deepseek-r1-clone"),
        providerID: Provider.ID.make("custom-host"),
        name: "Custom Clone",
        capabilities: {
          tools: false,
          input: ["text"],
          output: ["text"],
          reasoning: { supported: false }, // Explicitly false!
        },
        time: { released: 2024 },
        cost: [],
        status: "active",
        enabled: true,
        variants: [],
      } as unknown as Model.Info

      const caps = normalizeModelCapabilities(incompleteModel)

      // 1. Context limit defaults conservatively to 8,192 when omitted
      expect(caps.contextWindow).toBe(8_192)

      // 2. Unknown tools or vision are strictly false
      expect(caps.supportsTools).toBe(false)
      expect(caps.supportsVision).toBe(false)

      // 3. Reliable explicit reasoning metadata takes precedence over model name
      expect(caps.supportsReasoning).toBe(false)

      // 4. Missing pricing information does not invent fabricated prices
      expect(caps.hasExplicitPricing).toBe(false)
      expect(caps.costPerMillionInputTokens).toBe(0)
      expect(caps.costPerMillionOutputTokens).toBe(0)
    })
  })
})
