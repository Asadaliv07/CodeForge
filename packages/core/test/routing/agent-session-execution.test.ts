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
import { ModelRoutingEngine } from "../../src/routing/index.js"
import { OPENFORGE_AGENTS } from "../../src/intelligence/agent-definitions.js"
import { testEffect } from "../lib/effect.js"
import { promptLocationNode } from "../fixture/prompt-location.js"
import { globalProjectNode } from "../lib/project.js"
import { permissionLayer } from "../lib/permission.js"

describe("OpenForge Intelligent Model Routing — Real Agent Session Execution (Task 2)", () => {
  let server: any
  let serverPort: number
  const recordedRequests: Array<{
    method: string
    url: string
    headers: Record<string, string>
    body: any
  }> = []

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
              { id: "mock-lightweight", object: "model", created: 1700000000, owned_by: "openforge-test" },
              { id: "mock-reasoner", object: "model", created: 1700000000, owned_by: "openforge-test" },
              { id: "mock-longcontext", object: "model", created: 1700000000, owned_by: "openforge-test" },
            ],
          })
        }

        if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
          const modelUsed = body?.model ?? "unknown-model"
          const assistantText = `Acknowledged and executed by ${modelUsed}`

          const chunks = [
            `data: {"id":"chatcmpl-agent-test","object":"chat.completion.chunk","created":1700000000,"model":"${modelUsed}","choices":[{"index":0,"delta":{"role":"assistant","content":"${assistantText}"},"finish_reason":null}]}\n\n`,
            `data: {"id":"chatcmpl-agent-test","object":"chat.completion.chunk","created":1700000000,"model":"${modelUsed}","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n`,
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

  const agentSessionLayer = AppNodeBuilder.build(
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

  const it = testEffect(agentSessionLayer)

  const setupTestAgents = (agents: Agent.Interface) =>
    agents.transform((editor) => {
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

  it.effect(
    "1. Architect Agent: real session routes to reasoner, transmits system instructions, enforces read-only",
    () =>
      Effect.gen(function* () {
        recordedRequests.length = 0
        const gateway = yield* LLMGateway.Service
        const models = yield* Model.Service
        const sessions = yield* Session.Service
        const agents = yield* Agent.Service

        yield* setupTestAgents(agents)
        const providerConfig = getProviderConfig(serverPort)
        yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)

        const avail = yield* models.available()
        const engine = new ModelRoutingEngine({ mode: "smart" })

        // Routing verification
        const route = engine.route(avail, {
          agentId: Agent.ID.make("architect"),
          promptText: "Design scalable event-driven architecture and domain boundaries",
        })
        expect(route.selectedModel).toBe("mock-reasoner" as any)

        // Real session execution
        const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
        const session = yield* sessions.create({
          location,
          title: "Architect session: Event-driven architecture",
          agent: Agent.ID.make("architect"),
          model: Model.Ref.make({
            providerID: Provider.ID.make("local-forge"),
            id: Model.ID.make(route.selectedModel),
          }),
        })

        yield* sessions.prompt({
          sessionID: session.id,
          text: "Analyze and document the bounded contexts for the billing subsystem",
        })

        yield* sessions.wait(session.id)

        // Verify HTTP request received by local mock server
        const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
        expect(chatReqs.length).toBeGreaterThanOrEqual(1)
        const lastReq = chatReqs[chatReqs.length - 1]
        expect(lastReq.body.model).toBe("mock-reasoner")

        // Verify system instructions transmitted in payload
        const systemMsg = lastReq.body.messages?.find((m: any) => m.role === "system")
        expect(systemMsg).toBeDefined()
        expect(systemMsg.content).toContain("CodeForge Architect Agent")

        // Verify assistant response enters session history
        const msgs = yield* sessions.messages({ sessionID: session.id })
        expect(msgs.some((m) => m.type === "assistant")).toBe(true)

        // Verify strict read-only permissions
        const agentInfo = yield* agents.get(Agent.ID.make("architect"))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "edit", effect: "deny" }))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "write", effect: "deny" }))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "patch", effect: "deny" }))
      }),
  )

  it.effect(
    "2. Developer Agent: real session routes to tool-capable model, transmits developer system instructions, guards .env",
    () =>
      Effect.gen(function* () {
        recordedRequests.length = 0
        const gateway = yield* LLMGateway.Service
        const models = yield* Model.Service
        const sessions = yield* Session.Service
        const agents = yield* Agent.Service

        yield* setupTestAgents(agents)
        const providerConfig = getProviderConfig(serverPort)
        yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)

        const avail = yield* models.available()
        const engine = new ModelRoutingEngine({ mode: "smart" })

        // Developer requires tools
        const route = engine.route(avail, {
          agentId: Agent.ID.make("developer"),
          promptText: "Implement JWT verification middleware and token validation",
        })
        expect(route.selectedModel).not.toBe("mock-lightweight" as any)

        const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
        const session = yield* sessions.create({
          location,
          title: "Developer session: JWT middleware",
          agent: Agent.ID.make("developer"),
          model: Model.Ref.make({
            providerID: Provider.ID.make("local-forge"),
            id: Model.ID.make(route.selectedModel),
          }),
        })

        yield* sessions.prompt({
          sessionID: session.id,
          text: "Write the verifyToken function using jsonwebtoken library",
        })

        yield* sessions.wait(session.id)

        const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
        expect(chatReqs.length).toBeGreaterThanOrEqual(1)
        const lastReq = chatReqs[chatReqs.length - 1]

        const systemMsg = lastReq.body.messages?.find((m: any) => m.role === "system")
        expect(systemMsg).toBeDefined()
        expect(systemMsg.content).toContain("CodeForge Developer Agent")

        const msgs = yield* sessions.messages({ sessionID: session.id })
        expect(msgs.some((m) => m.type === "assistant")).toBe(true)

        // Verify .env ask protection invariant
        const agentInfo = yield* agents.get(Agent.ID.make("developer"))
        expect(agentInfo?.permissions).toContainEqual(
          expect.objectContaining({ action: "read", resource: "*.env", effect: "ask" }),
        )
      }),
  )

  it.effect("3. Debugger Agent: real session routes to reasoning+tools model, transmits debugger instructions", () =>
    Effect.gen(function* () {
      recordedRequests.length = 0
      const gateway = yield* LLMGateway.Service
      const models = yield* Model.Service
      const sessions = yield* Session.Service
      const agents = yield* Agent.Service

      yield* setupTestAgents(agents)
      const providerConfig = getProviderConfig(serverPort)
      yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)

      const avail = yield* models.available()
      const engine = new ModelRoutingEngine({ mode: "smart" })

      // Debugger requires both reasoning and tools
      const route = engine.route(avail, {
        agentId: Agent.ID.make("debugger"),
        promptText: "Diagnose stack trace: TypeError: Cannot read properties of undefined in processOrder",
      })
      expect(route.selectedModel).toBe("mock-reasoner" as any)

      const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
      const session = yield* sessions.create({
        location,
        title: "Debugger session: TypeError diagnosis",
        agent: Agent.ID.make("debugger"),
        model: Model.Ref.make({
          providerID: Provider.ID.make("local-forge"),
          id: Model.ID.make(route.selectedModel),
        }),
      })

      yield* sessions.prompt({
        sessionID: session.id,
        text: "Analyze root cause of TypeError at line 142 in order-processor.ts",
      })

      yield* sessions.wait(session.id)

      const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
      expect(chatReqs.length).toBeGreaterThanOrEqual(1)
      const lastReq = chatReqs[chatReqs.length - 1]
      expect(lastReq.body.model).toBe("mock-reasoner")

      const systemMsg = lastReq.body.messages?.find((m: any) => m.role === "system")
      expect(systemMsg).toBeDefined()
      expect(systemMsg.content).toContain("CodeForge Debugger Agent")

      const msgs = yield* sessions.messages({ sessionID: session.id })
      expect(msgs.some((m) => m.type === "assistant")).toBe(true)
    }),
  )

  it.effect(
    "4. Reviewer Agent: real session routes to comprehension model, transmits reviewer instructions, enforces read-only",
    () =>
      Effect.gen(function* () {
        recordedRequests.length = 0
        const gateway = yield* LLMGateway.Service
        const models = yield* Model.Service
        const sessions = yield* Session.Service
        const agents = yield* Agent.Service

        yield* setupTestAgents(agents)
        const providerConfig = getProviderConfig(serverPort)
        yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)

        const avail = yield* models.available()
        const engine = new ModelRoutingEngine({ mode: "smart" })

        // Reviewer requires code comprehension
        const route = engine.route(avail, {
          agentId: Agent.ID.make("reviewer"),
          promptText: "Audit pull request diff for SQL injection vulnerabilities and race conditions",
        })
        expect(route.selectedModel).toBeDefined()

        const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
        const session = yield* sessions.create({
          location,
          title: "Reviewer session: Security audit",
          agent: Agent.ID.make("reviewer"),
          model: Model.Ref.make({
            providerID: Provider.ID.make("local-forge"),
            id: Model.ID.make(route.selectedModel),
          }),
        })

        yield* sessions.prompt({
          sessionID: session.id,
          text: "Review auth/login.ts diff for credential leakage and timing attacks",
        })

        yield* sessions.wait(session.id)

        const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
        expect(chatReqs.length).toBeGreaterThanOrEqual(1)
        const lastReq = chatReqs[chatReqs.length - 1]

        const systemMsg = lastReq.body.messages?.find((m: any) => m.role === "system")
        expect(systemMsg).toBeDefined()
        expect(systemMsg.content).toContain("CodeForge Code Reviewer Agent")

        const msgs = yield* sessions.messages({ sessionID: session.id })
        expect(msgs.some((m) => m.type === "assistant")).toBe(true)

        // Strict read-only permissions invariant: edit, write, shell, patch all denied
        const agentInfo = yield* agents.get(Agent.ID.make("reviewer"))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "edit", effect: "deny" }))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "write", effect: "deny" }))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "shell", effect: "deny" }))
        expect(agentInfo?.permissions).toContainEqual(expect.objectContaining({ action: "patch", effect: "deny" }))
      }),
  )

  it.effect("5. Tester Agent: real session routes to tool-capable model, transmits tester instructions", () =>
    Effect.gen(function* () {
      recordedRequests.length = 0
      const gateway = yield* LLMGateway.Service
      const models = yield* Model.Service
      const sessions = yield* Session.Service
      const agents = yield* Agent.Service

      yield* setupTestAgents(agents)
      const providerConfig = getProviderConfig(serverPort)
      yield* gateway.registerCustomProvider(providerConfig, providerConfig.models)

      const avail = yield* models.available()
      const engine = new ModelRoutingEngine({ mode: "smart" })

      // Tester requires tools
      const route = engine.route(avail, {
        agentId: Agent.ID.make("tester"),
        promptText: "Generate comprehensive unit test suite covering edge cases for currency conversion",
      })
      expect(route.selectedModel).not.toBe("mock-lightweight" as any)

      const location = Location.Ref.make({ directory: AbsolutePath.make("/project") })
      const session = yield* sessions.create({
        location,
        title: "Tester session: Currency converter unit tests",
        agent: Agent.ID.make("tester"),
        model: Model.Ref.make({
          providerID: Provider.ID.make("local-forge"),
          id: Model.ID.make(route.selectedModel),
        }),
      })

      yield* sessions.prompt({
        sessionID: session.id,
        text: "Create test cases for negative rates, zero values, and floating point rounding errors",
      })

      yield* sessions.wait(session.id)

      const chatReqs = recordedRequests.filter((r) => r.url === "/v1/chat/completions")
      expect(chatReqs.length).toBeGreaterThanOrEqual(1)
      const lastReq = chatReqs[chatReqs.length - 1]

      const systemMsg = lastReq.body.messages?.find((m: any) => m.role === "system")
      expect(systemMsg).toBeDefined()
      expect(systemMsg.content).toContain("CodeForge Testing Agent")

      const msgs = yield* sessions.messages({ sessionID: session.id })
      expect(msgs.some((m) => m.type === "assistant")).toBe(true)
    }),
  )
})
