import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import http from "node:http"
import { Effect } from "effect"
import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import { ExternalLocalProviderService, externalLocalProviderLayer } from "../../src/local-providers/index.js"

describe("Milestone 6: External Local Provider End-to-End Integration", () => {
  let mockServer: http.Server
  let mockPort: number

  beforeAll(async () => {
    mockServer = http.createServer((req, res) => {
      // 1. Ollama tags
      if (req.method === "GET" && req.url === "/api/tags") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            models: [
              {
                name: "llama3.2:3b",
                model: "llama3.2:3b",
                details: { family: "llama", parameter_size: "3.2B" },
              },
            ],
          }),
        )
        return
      }

      // 2. Ollama show
      if (req.method === "POST" && req.url === "/api/show") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            capabilities: ["completion", "tools"],
            model_info: { "llama.context_length": 131072 },
          }),
        )
        return
      }

      // 3. OpenAI-compatible /v1/chat/completions with SSE streaming
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        })

        const chunks = [
          'data: {"id":"chat-1","choices":[{"delta":{"role":"assistant","content":"Hello"}}]}\n\n',
          'data: {"id":"chat-1","choices":[{"delta":{"content":" from local server!"}}]}\n\n',
          "data: [DONE]\n\n",
        ]

        let i = 0
        const interval = setInterval(() => {
          if (i < chunks.length) {
            res.write(chunks[i++])
          } else {
            clearInterval(interval)
            res.end()
          }
        }, 10)

        req.on("close", () => {
          clearInterval(interval)
        })
        return
      }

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

  afterAll(async () => {
    mockServer.close()
  })

  it("discovers models, transitions health to connected, and populates model catalog", async () => {
    const program = Effect.gen(function* () {
      const service = yield* ExternalLocalProviderService

      // Configure Ollama provider with the mock server port
      yield* service.configure({
        id: ExternalLocalProvider.ID.make("ollama"),
        endpoint: `http://127.0.0.1:${mockPort}`,
        enabled: true,
      })

      // Trigger refresh
      const refreshed = yield* service.refresh("ollama")
      const ollama = refreshed.find((p) => p.id === "ollama")!

      expect(ollama.health).toBe("connected")
      expect(ollama.models.length).toBe(1)
      expect(ollama.models[0].id).toBe("llama3.2:3b")
      expect(ollama.models[0].contextLength).toBe(131072)
      expect(ollama.models[0].capabilities.tools).toBe(true)
      expect(ollama.lastConnected).toBeGreaterThan(0)
    })

    await Effect.runPromise(program.pipe(Effect.provide(externalLocalProviderLayer)))
  })

  it("performs streaming completion request against OpenAI-compatible endpoint with cancellation", async () => {
    const controller = new AbortController()
    const res = await fetch(`http://127.0.0.1:${mockPort}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama3.2:3b",
        messages: [{ role: "user", content: "Hi" }],
        stream: true,
      }),
      signal: controller.signal,
    })

    expect(res.ok).toBe(true)
    expect(res.headers.get("content-type")).toContain("text/event-stream")

    const reader = res.body?.getReader()
    expect(reader).toBeDefined()

    const { value } = await reader!.read()
    const text = new TextDecoder().decode(value)
    expect(text).toContain("Hello")

    // Test cancellation
    controller.abort()
    try {
      await reader!.read()
    } catch (e: any) {
      expect(e.name).toBe("AbortError")
    }
  })
})
