import { afterAll, beforeAll, describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { FetchHttpClient } from "effect/http"
import { ai, ToolDefinition } from "@opencode/ai/effect"
import { LLMClient, RequestExecutor } from "@opencode/ai/route"
import { LLMGateway } from "../../src/gateway/index.js"
import { ModelResolver } from "../../src/model-resolver.js"
import { Provider } from "../../src/provider.js"
import { Model } from "../../src/model.js"
import { Credential } from "../../src/credential.js"
import { testEffect } from "../lib/effect.js"
import { PluginTestLayer } from "../plugin/fixture.js"
import type { CustomProviderConfig } from "../../src/gateway/types.js"

// Set up the full Location graph layer with real SQLite Database, Credential, Provider, Model, ModelResolver, and Gateway
const RuntimeIntegrationLayer = Layer.mergeAll(
  LLMGateway.layer,
  ModelResolver.layer,
  LLMClient.layer.pipe(Layer.provide(RequestExecutor.layer), Layer.provide(FetchHttpClient.layer)),
).pipe(Layer.provideMerge(PluginTestLayer))

const it = testEffect(RuntimeIntegrationLayer)

describe("OpenForge LLM Gateway - Production Runtime & HTTP Integration", () => {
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
    // Start a real local HTTP server on an ephemeral port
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
        if (url.pathname === "/v1/models") {
          return Response.json({
            object: "list",
            data: [
              {
                id: "custom-stream-model",
                object: "model",
                created: 1700000000,
                owned_by: "openforge-runtime-test",
              },
            ],
          })
        }

        // Chat completions endpoint
        if (url.pathname === "/v1/chat/completions") {
          // Verify Bearer authentication token
          const auth = headers["authorization"]
          if (!auth || !auth.startsWith("Bearer openforge-runtime-secret-key-999")) {
            return new Response(JSON.stringify({ error: { message: "Unauthorized: Invalid API Key" } }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            })
          }

          if (toolMode) {
            // Return OpenAI SSE stream with tool call
            const stream = new ReadableStream({
              start(controller) {
                const enc = new TextEncoder()
                const send = (data: string) => controller.enqueue(enc.encode(`data: ${data}\n\n`))

                send(
                  JSON.stringify({
                    id: "chatcmpl-tool-test",
                    object: "chat.completion.chunk",
                    choices: [
                      {
                        index: 0,
                        delta: {
                          role: "assistant",
                          content: null,
                          tool_calls: [
                            {
                              index: 0,
                              id: "call_read_file_456",
                              type: "function",
                              function: {
                                name: "read_file",
                                arguments: JSON.stringify({ path: "test.txt" }),
                              },
                            },
                          ],
                        },
                        finish_reason: null,
                      },
                    ],
                  }),
                )

                send(
                  JSON.stringify({
                    id: "chatcmpl-tool-test",
                    object: "chat.completion.chunk",
                    choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
                  }),
                )

                send("[DONE]")
                controller.close()
              },
            })

            return new Response(stream, {
              headers: {
                "Content-Type": "text/event-stream",
                "Cache-Control": "no-cache",
                Connection: "keep-alive",
              },
            })
          }

          // Return standard streaming text SSE
          const stream = new ReadableStream({
            start(controller) {
              const enc = new TextEncoder()
              const send = (data: string) => controller.enqueue(enc.encode(`data: ${data}\n\n`))

              send(
                JSON.stringify({
                  id: "chatcmpl-text-test",
                  object: "chat.completion.chunk",
                  choices: [
                    {
                      index: 0,
                      delta: { role: "assistant", content: "Hello from " },
                      finish_reason: null,
                    },
                  ],
                }),
              )

              send(
                JSON.stringify({
                  id: "chatcmpl-text-test",
                  object: "chat.completion.chunk",
                  choices: [
                    {
                      index: 0,
                      delta: { content: "OpenForge live HTTP streaming custom model!" },
                      finish_reason: null,
                    },
                  ],
                }),
              )

              send(
                JSON.stringify({
                  id: "chatcmpl-text-test",
                  object: "chat.completion.chunk",
                  choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
                }),
              )

              send("[DONE]")
              controller.close()
            },
          })

          return new Response(stream, {
            headers: {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            },
          })
        }

        return new Response("Not found", { status: 404 })
      },
    })

    serverPort = server.port
  })

  afterAll(() => {
    if (server) server.stop(true)
  })

  it.effect("executes complete lifecycle: config -> creds -> register -> resolve -> real HTTP streaming request", () =>
    Effect.gen(function* () {
      const gateway = yield* LLMGateway.Service
      const resolver = yield* ModelResolver.Service
      const providers = yield* Provider.Service
      const models = yield* Model.Service
      const credentials = yield* Credential.Service

      // 1. User Configuration
      const config: CustomProviderConfig = {
        id: "runtime-custom-provider",
        name: "Runtime Custom Provider",
        baseURL: `http://127.0.0.1:${serverPort}/v1`,
        apiKey: "openforge-runtime-secret-key-999",
      }

      // 2. Connection Testing & Model Discovery over real HTTP
      const conn = yield* gateway.testConnection(config)
      expect(conn.ok).toBe(true)
      expect(conn.statusCode).toBe(200)
      expect(conn.discoveredModels.length).toBeGreaterThan(0)
      expect(conn.discoveredModels[0].id).toBe("custom-stream-model")

      // 3. Provider & Model Registration + Credential Storage
      const regResult = yield* gateway.registerCustomProvider(config)
      expect(regResult.provider.id as string).toBe("runtime-custom-provider")
      expect(regResult.models.length).toBe(1)
      expect(regResult.models[0].id as string).toBe("custom-stream-model")

      // 4. Verify Provider is in Provider.Service
      const storedProvider = yield* providers.get(Provider.ID.make("runtime-custom-provider"))
      expect(storedProvider).toBeDefined()
      expect(storedProvider?.name).toBe("Runtime Custom Provider")

      // 5. Verify Model is in Model.Service
      const storedModel = yield* models.get(
        Provider.ID.make("runtime-custom-provider"),
        Model.ID.make("custom-stream-model"),
      )
      expect(storedModel).toBeDefined()
      expect(storedModel?.id as string).toBe("custom-stream-model")

      // 6. Verify Model is visible in models.available() (which feeds the UI model picker & CLI)
      const availableModels = yield* models.available()
      const foundInAvailable = availableModels.some(
        (m) => (m.providerID as string) === "runtime-custom-provider" && (m.id as string) === "custom-stream-model",
      )
      expect(foundInAvailable).toBe(true)

      // 7. Verify Credential Storage in SQLite Credential.Service
      const storedCreds = yield* credentials.all()
      const customCred = storedCreds.find((c) => c.integrationID === "runtime-custom-provider")
      expect(customCred).toBeDefined()
      expect(customCred?.label).toContain("Runtime Custom Provider")

      // 8. Model Resolution via ModelResolver.Service
      const resolved = yield* resolver.resolve({
        providerID: Provider.ID.make("runtime-custom-provider"),
        id: Model.ID.make("custom-stream-model"),
      })
      expect(resolved).toBeDefined()
      expect(resolved?.ref.providerID as string).toBe("runtime-custom-provider")
      expect(resolved?.ref.id as string).toBe("custom-stream-model")

      // 9. Actual HTTP Request with Real Streaming Response over local TCP loopback
      const request = ai.request({
        model: resolved!.model,
        prompt: "Say hello",
      })

      const response = yield* LLMClient.generate(request)

      // Verify response text
      expect(response.text).toBe("Hello from OpenForge live HTTP streaming custom model!")

      // Verify real HTTP request was received by the local server
      const chatRequests = recordedRequests.filter((r) => r.url === "/v1/chat/completions" && r.method === "POST")
      expect(chatRequests.length).toBeGreaterThan(0)
      const lastReq = chatRequests[chatRequests.length - 1]

      // Verify HTTP Headers (Authentication Bearer token transmitted securely)
      expect(lastReq.headers["authorization"]).toBe("Bearer openforge-runtime-secret-key-999")
      expect(lastReq.headers["content-type"]).toContain("application/json")

      // Verify HTTP Body
      expect(lastReq.body).toBeDefined()
      expect(Array.isArray(lastReq.body.messages)).toBe(true)
      expect(lastReq.body.messages.some((m: any) => JSON.stringify(m).includes("Say hello"))).toBe(true)
    }),
  )

  it.effect("executes tool calling lifecycle over real HTTP custom provider", () =>
    Effect.gen(function* () {
      toolMode = true

      const gateway = yield* LLMGateway.Service
      const resolver = yield* ModelResolver.Service

      const config: CustomProviderConfig = {
        id: "runtime-custom-provider",
        name: "Runtime Custom Provider",
        baseURL: `http://127.0.0.1:${serverPort}/v1`,
        apiKey: "openforge-runtime-secret-key-999",
      }
      yield* gateway.registerCustomProvider(config)

      const resolved = yield* resolver.resolve({
        providerID: Provider.ID.make("runtime-custom-provider"),
        id: Model.ID.make("custom-stream-model"),
      })
      expect(resolved).toBeDefined()

      const request = ai.request({
        model: resolved!.model,
        prompt: "Read file test.txt",
        tools: [
          ToolDefinition.make({
            name: "read_file",
            description: "Read a file from disk",
            inputSchema: {
              type: "object",
              properties: { path: { type: "string" } },
              required: ["path"],
            },
          }),
        ],
      })

      const response = yield* LLMClient.generate(request)

      // Verify tool call event was parsed and delivered
      expect(response.toolCalls.length).toBe(1)
      expect(response.toolCalls[0].name).toBe("read_file")
      expect(response.toolCalls[0].id).toBe("call_read_file_456")
      expect(response.toolCalls[0].input).toEqual({ path: "test.txt" })

      toolMode = false
    }),
  )
})
