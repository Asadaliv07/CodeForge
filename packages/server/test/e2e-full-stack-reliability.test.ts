import { afterAll, beforeAll, describe, expect } from "bun:test"
import fs from "node:fs"
import http from "node:http"
import { Context, Effect, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Runtime } from "@opencode/core/local-models"
import { SessionEvent } from "@opencode/schema/session-event"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

const REAL_LLAMA_SERVER = "/opt/homebrew/bin/llama-server"
const REAL_GGUF_PATH = "/Users/asadalishaikh/.hermes/models/Qwen3.5-9B-Q4_K_M.gguf"
const HAS_REAL_LOCAL_LLM = fs.existsSync(REAL_LLAMA_SERVER) && fs.existsSync(REAL_GGUF_PATH)

describe("OpenForge Full-Stack End-to-End Reliability Tests (Server + Core + UI API)", () => {
  let mockServer: http.Server
  let mockPort = 0
  const mockState: {
    authHeaderSeen: string | undefined
    anthropicKeySeen: string | undefined
  } = {
    authHeaderSeen: undefined,
    anthropicKeySeen: undefined,
  }
  let nextResponseMode: "text" | "tool-call" | "unauthorized" = "text"
  const chatRequests: Array<{ url: string; body: any }> = []

  beforeAll(async () => {
    mockServer = http.createServer((req, res) => {
      const url = req.url ?? ""

      if (req.method === "GET" && (url === "/v1/models" || url === "/external/v1/models")) {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            object: "list",
            data: [{ id: "ext-local-qwen", object: "model", owned_by: "local" }],
          }),
        )
        return
      }

      if (req.method === "POST" && (url === "/v1/chat/completions" || url === "/external/v1/chat/completions")) {
        mockState.authHeaderSeen = typeof req.headers.authorization === "string" ? req.headers.authorization : undefined
        let raw = ""
        req.on("data", (chunk) => {
          raw += chunk
        })
        req.on("end", () => {
          const parsed = JSON.parse(raw || "{}")
          chatRequests.push({ url, body: parsed })

          if (nextResponseMode === "unauthorized") {
            res.writeHead(401, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ error: { message: "Invalid API key provided", code: "invalid_api_key" } }))
            return
          }

          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          })

          // Agent tool round-trip: first request with tools triggers write/echo check if configured; second returns text
          const hasToolResult = Array.isArray(parsed.messages) && parsed.messages.some((m: any) => m.role === "tool")
          if (nextResponseMode === "tool-call" && !hasToolResult) {
            res.write(
              `data: ${JSON.stringify({
                id: "chatcmpl-tool-1",
                choices: [
                  {
                    index: 0,
                    delta: {
                      role: "assistant",
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_1",
                          type: "function",
                          function: {
                            name: "write",
                            arguments: JSON.stringify({
                              path: "e2e-agent-output.txt",
                              content: "Verified agent tool execution",
                            }),
                          },
                        },
                      ],
                    },
                  },
                ],
              })}\n\n`,
            )
            res.write(
              `data: ${JSON.stringify({
                id: "chatcmpl-tool-1",
                choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
                usage: { prompt_tokens: 42, completion_tokens: 18, total_tokens: 60 },
              })}\n\n`,
            )
            res.write("data: [DONE]\n\n")
            res.end()
            return
          }

          const lastUser = [...(parsed.messages ?? [])].reverse().find((m: any) => m.role === "user")
          const replyText =
            typeof lastUser?.content === "string" && lastUser.content.includes("second turn")
              ? "Second turn acknowledged cleanly."
              : `Mocked stream OK for ${parsed.model}`

          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-1",
              choices: [{ index: 0, delta: { role: "assistant", content: "Mocked " } }],
            })}\n\n`,
          )
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-1",
              choices: [{ index: 0, delta: { content: replyText.replace(/^Mocked /, "") } }],
            })}\n\n`,
          )
          res.write(
            `data: ${JSON.stringify({
              id: "chatcmpl-1",
              choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
              usage: { prompt_tokens: 25, completion_tokens: 12, total_tokens: 37 },
            })}\n\n`,
          )
          res.write("data: [DONE]\n\n")
          res.end()
        })
        return
      }

      if (req.method === "POST" && url.startsWith("/anthropic/v1/messages")) {
        mockState.anthropicKeySeen = typeof req.headers["x-api-key"] === "string" ? req.headers["x-api-key"] : undefined
        req.resume()
        req.on("end", () => {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          })
          res.write(
            `event: message_start\ndata: ${JSON.stringify({
              type: "message_start",
              message: {
                id: "msg_1",
                type: "message",
                role: "assistant",
                model: "claude-mock",
                content: [],
                usage: { input_tokens: 10, output_tokens: 0 },
              },
            })}\n\n`,
          )
          res.write(
            `event: content_block_start\ndata: ${JSON.stringify({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } })}\n\n`,
          )
          res.write(
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Anthropic stream OK" } })}\n\n`,
          )
          res.write(`event: content_block_stop\ndata: ${JSON.stringify({ type: "content_block_stop", index: 0 })}\n\n`)
          res.write(
            `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } })}\n\n`,
          )
          res.write(`event: message_stop\ndata: ${JSON.stringify({ type: "message_stop" })}\n\n`)
          res.end()
        })
        return
      }

      console.error("UNHANDLED MOCK SERVER REQUEST:", req.method, url)
      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => {
      mockServer.listen(0, "127.0.0.1", () => {
        mockPort = (mockServer.address() as any).port
        resolve()
      })
    })
  })

  const createSessionHelpers = (app: { fetch: (input: string | URL, init?: RequestInit) => Promise<Response> }, dir: string) => {
    const callJson = async (method: string, route: string, body?: unknown) => {
      const url = new URL(route, "http://opencode.local")
      url.searchParams.set("location[directory]", dir)
      const response = await app.fetch(url, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const raw = await response.text()
      return {
        status: response.status,
        body: raw.length === 0 ? undefined : JSON.parse(raw),
      }
    }

    const promptAndWait = async (sessionID: string, text: string, model: { providerID: string; modelID: string }) => {
      const switchRes = await callJson("POST", `/api/session/${sessionID}/model`, {
        model: { providerID: model.providerID, id: model.modelID },
      })
      expect(switchRes.status).toBe(204)
      const promptRes = await callJson("POST", `/api/session/${sessionID}/prompt`, { text })
      expect(promptRes.status).toBe(200)
      const waitRes = await callJson("POST", `/api/experimental/session/${sessionID}/wait`)
      expect(waitRes.status).toBe(204)
      return callJson("GET", `/api/session/${sessionID}/message?order=asc`)
    }

    return { callJson, promptAndWait }
  }

  afterAll(() => {
    mockServer.close()
  })

  it.live(
    "[MOCKED HTTP] supports API key connection, OpenCode provider visibility, tight/unknown context windows, streaming, persistence, tool execution, error handling, and ExternalLocalProvider chat",
    () =>
      Effect.gen(function* () {
        chatRequests.length = 0
        mockState.authHeaderSeen = undefined
        mockState.anthropicKeySeen = undefined
        nextResponseMode = "text"

        const tmp = yield* tmpdirScoped("openforge-fullstack-")
        const app = yield* serveRoutes({
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
          config: {
            directory: tmp.path,
            project: false,
            content: JSON.stringify({
              permission: "allow",
              providers: {
                "custom-openai": {
                  name: "Custom OpenAI Provider",
                  package: "@opencode/ai/providers/openai-compatible",
                  settings: { baseURL: `http://127.0.0.1:${mockPort}/v1` },
                  models: {
                    "tight-8k": {
                      name: "Tight 8K Model",
                      capabilities: { tools: true },
                      limit: { context: 8_192, output: 4_096 },
                    },
                    "unknown-0k": {
                      name: "Unknown Context Model",
                      capabilities: { tools: true },
                      limit: { context: 0, output: 4_096 },
                    },
                  },
                },
                anthropic: {
                  settings: { baseURL: `http://127.0.0.1:${mockPort}/anthropic/v1` },
                },
              },
            }),
          },
        })

        const { callJson, promptAndWait } = createSessionHelpers(app, tmp.path)

        yield* app.pluginsLoaded(tmp.path)

        // 1. Verify restored OpenCode integration & providers appear via HTTP API
        const integrationsRes = yield* Effect.promise(() => callJson("GET", "/api/integration"))
        expect(integrationsRes.status).toBe(200)
        expect(integrationsRes.body.data.some((i: any) => i.id === "opencode")).toBe(true)

        // 2. Connect API keys for custom-openai and anthropic
        const connectCustom = yield* Effect.promise(() =>
          callJson("POST", "/api/integration/custom-openai/connect/key", { key: "sk-custom-e2e" }),
        )
        expect(connectCustom.status).toBe(204)

        const connectAnthropic = yield* Effect.promise(() =>
          callJson("POST", "/api/integration/anthropic/connect/key", { key: "sk-ant-e2e" }),
        )
        expect(connectAnthropic.status).toBe(204)

        // 3. Submit prompt on tight 8192-ctx / 4096-output model -> verifies ContextBudget regression fix!
        const createdTight = yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "Tight context test", location: { directory: tmp.path } }),
        )
        expect(createdTight.status).toBe(200)
        const tightSessionId = createdTight.body.data.id

        const deltas: string[] = []
        const bus = Context.get(app.context, Bus.Service)
        const streamSub = yield* bus
          .subscribe(SessionEvent.Text.Delta)
          .pipe(
            Stream.runForEach((e) =>
              Effect.sync(() => {
                if (e.data.sessionID === tightSessionId && e.data.delta) deltas.push(e.data.delta)
              }),
            ),
            Effect.forkScoped,
          )

        const tightMsgs = yield* Effect.promise(() =>
          promptAndWait(tightSessionId, "Hello tight model", { providerID: "custom-openai", modelID: "tight-8k" }),
        )
        const tightAssistant = tightMsgs.body.data.find((m: any) => m.type === "assistant")
        expect(tightAssistant?.error).toBeUndefined()
        expect(tightAssistant?.finish).toBe("stop")
        expect(deltas.join("")).toContain("Mocked stream OK for tight-8k")
        expect<string | undefined>(mockState.authHeaderSeen).toBe("Bearer sk-custom-e2e")

        // Follow-up turn persistence
        const msgsAfterTurn2 = yield* Effect.promise(() =>
          promptAndWait(tightSessionId, "This is the second turn", { providerID: "custom-openai", modelID: "tight-8k" }),
        )
        expect(msgsAfterTurn2.body.data.filter((m: any) => m.type === "assistant")).toHaveLength(2)

        // 4. Unknown context limit (limit.context = 0) works cleanly
        const unknownSess = (yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "Unknown ctx", location: { directory: tmp.path } }),
        )).body.data.id
        const unknownMsgs = yield* Effect.promise(() =>
          promptAndWait(unknownSess, "Hello unknown ctx", { providerID: "custom-openai", modelID: "unknown-0k" }),
        )
        expect(unknownMsgs.body.data.find((m: any) => m.type === "assistant")?.finish).toBe("stop")

        // 5. Anthropic API key & Messages protocol works cleanly
        const modelsRes = yield* Effect.promise(() => callJson("GET", "/api/model"))
        const anthropicModel = modelsRes.body.data.find((m: any) => m.providerID === "anthropic")
        expect(anthropicModel).toBeDefined()

        const antSess = (yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "Anthropic test", location: { directory: tmp.path } }),
        )).body.data.id
        const antMsgs = yield* Effect.promise(() =>
          promptAndWait(antSess, "Ping Anthropic", { providerID: "anthropic", modelID: anthropicModel.id }),
        )
        const antAssistant = antMsgs.body.data.find((m: any) => m.type === "assistant")
        expect(antAssistant?.finish).toBe("stop")
        expect<string | undefined>(mockState.anthropicKeySeen).toBe("sk-ant-e2e")

        // 6. Agent tool execution round-trip writes file to workspace
        nextResponseMode = "tool-call"
        const toolSess = (yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "Tool execution test", location: { directory: tmp.path } }),
        )).body.data.id
        yield* Effect.promise(() =>
          promptAndWait(toolSess, "Write e2e-agent-output.txt", { providerID: "custom-openai", modelID: "tight-8k" }),
        )
        expect(fs.existsSync(`${tmp.path}/e2e-agent-output.txt`)).toBe(true)
        expect(fs.readFileSync(`${tmp.path}/e2e-agent-output.txt`, "utf8")).toBe("Verified agent tool execution")

        // 7. Error handling: 401 unauthorized maps cleanly to provider.auth error without crash
        nextResponseMode = "unauthorized"
        const errSess = (yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "401 error test", location: { directory: tmp.path } }),
        )).body.data.id
        const errMsgs = yield* Effect.promise(() =>
          promptAndWait(errSess, "Trigger 401", { providerID: "custom-openai", modelID: "tight-8k" }),
        )
        expect(errMsgs.body.data.find((m: any) => m.type === "assistant")?.error?.type).toBe("provider.auth")

        // 8. ExternalLocalProvider ("generic-local") configures -> projects to Location Model.Service -> executes Session prompt!
        nextResponseMode = "text"
        const configured = yield* Effect.promise(() =>
          callJson("POST", "/api/external-local-provider/configure", {
            id: "generic-local",
            endpoint: `http://127.0.0.1:${mockPort}/external`,
            enabled: true,
            apiKey: "ext-local-secret",
          }),
        )
        expect(configured.status).toBe(200)
        expect(configured.body.models.some((m: any) => m.id === "ext-local-qwen")).toBe(true)

        // Wait briefly for Location plugin reactive sync
        let listedModels: any[] = []
        for (let i = 0; i < 20; i++) {
          listedModels = (yield* Effect.promise(() => callJson("GET", "/api/model"))).body.data
          if (listedModels.some((m) => m.providerID === "generic-local" && m.id === "ext-local-qwen")) break
          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 25)))
        }
        expect(listedModels.some((m) => m.providerID === "generic-local" && m.id === "ext-local-qwen")).toBe(true)

        const extSess = (yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "External local chat", location: { directory: tmp.path } }),
        )).body.data.id
        const extMsgs = yield* Effect.promise(() =>
          promptAndWait(extSess, "Hello generic local", { providerID: "generic-local", modelID: "ext-local-qwen" }),
        )
        expect(extMsgs.body.data.find((m: any) => m.type === "assistant")?.finish).toBe("stop")
        expect<string | undefined>(mockState.authHeaderSeen).toBe("Bearer ext-local-secret")

        void streamSub
      }),
    30_000,
  )

  const maybeLiveIt = HAS_REAL_LOCAL_LLM ? it.live : it.live.skip

  maybeLiveIt(
    "[LIVE LOCAL RUNTIME] registers real GGUF, discovers in Location Model.Service via OpenForgeLocalPlugin, executes real Session.prompt -> JIT llama-server -> SSE -> SQLite",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped("openforge-live-local-")
        const app = yield* serveRoutes({
          database: { path: ":memory:" },
          models: { fetch: false },
          fs: { filewatcher: false },
          config: { directory: tmp.path, project: false, content: JSON.stringify({ permission: "allow" }) },
        })

        const { callJson, promptAndWait } = createSessionHelpers(app, tmp.path)

        const supervisor = Context.get(app.context, Runtime.LocalInferenceSupervisor)
        yield* Effect.addFinalizer(() => supervisor.shutdown().pipe(Effect.ignore))
        yield* app.pluginsLoaded(tmp.path)

        // 1. Register real local GGUF model via HTTP API
        const previewRes = yield* Effect.promise(() =>
          callJson("POST", "/api/local-model/preview", { filePath: REAL_GGUF_PATH }),
        )
        expect(previewRes.status).toBe(200)
        const preview = previewRes.body

        const registerRes = yield* Effect.promise(() =>
          callJson("POST", "/api/local-model/register", {
            filePath: preview.canonicalPath,
            fileSizeBytes: preview.fileSizeBytes,
            fileHash: preview.fileHash,
            name: preview.suggestedName,
            architecture: preview.metadata.architecture.raw,
            parameterCount: preview.metadata.parameterCount.formatted,
            quantization: preview.metadata.quantization.tag,
            contextLength: preview.metadata.contextLength.native,
            capabilities: {
              tools: preview.metadata.capabilities.toolCalling.status === "detected",
              vision: preview.metadata.capabilities.vision.status === "detected",
              reasoning: preview.metadata.capabilities.reasoning.status === "detected",
            },
          }),
        )
        expect(registerRes.status).toBe(200)
        const modelId = registerRes.body.id

        // 2. Verify reactive Location catalog projection exposes openforge-local model with effective context <= 32768
        let localModelEntry: any
        for (let i = 0; i < 30; i++) {
          const listRes = yield* Effect.promise(() => callJson("GET", "/api/model"))
          localModelEntry = listRes.body.data.find(
            (m: any) => m.providerID === "openforge-local" && m.id === modelId,
          )
          if (localModelEntry) break
          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 50)))
        }
        expect(localModelEntry).toBeDefined()
        expect(localModelEntry.limit.context).toBeLessThanOrEqual(32_768)

        // 3. Create Session & submit prompt end-to-end through full SessionRunner + JIT llama-server!
        const created = yield* Effect.promise(() =>
          callJson("POST", "/api/session", { title: "Live Local Session", location: { directory: tmp.path } }),
        )
        expect(created.status).toBe(200)
        const sessionID = created.body.data.id

        const liveDeltas: string[] = []
        const bus = Context.get(app.context, Bus.Service)
        yield* bus
          .subscribe(SessionEvent.Text.Delta)
          .pipe(
            Stream.runForEach((e) =>
              Effect.sync(() => {
                if (e.data.sessionID === sessionID && e.data.delta) liveDeltas.push(e.data.delta)
              }),
            ),
            Effect.forkScoped,
          )

        const msgs = yield* Effect.promise(() =>
          promptAndWait(sessionID, "Reply with exactly one word: PONG", {
            providerID: "openforge-local",
            modelID: modelId,
          }),
        )

        const statusAfter = yield* Effect.promise(() => callJson("GET", "/api/local-model/runtime/status"))
        if (statusAfter.body.status !== "loaded") {
          throw new Error(`Expected loaded runtime, got status=${JSON.stringify(statusAfter.body)} msgs=${JSON.stringify(msgs.body)}`)
        }
        expect(statusAfter.body.status).toBe("loaded")
        expect(statusAfter.body.activeModelId).toBe(modelId)

        const assistant = msgs.body.data.find((m: any) => m.type === "assistant")
        if (!assistant) {
          throw new Error(`Expected assistant message, got: ${JSON.stringify(msgs.body)}`)
        }
        expect(assistant).toBeDefined()
        expect(assistant.error).toBeUndefined()
        expect(assistant.finish).toBe("stop")
        expect(liveDeltas.join("").trim().length).toBeGreaterThan(0)

        // 4. Clean unload
        const unloadRes = yield* Effect.promise(() => callJson("POST", "/api/local-model/runtime/unload"))
        expect(unloadRes.status).toBe(204)
      }),
    60_000,
  )
})
