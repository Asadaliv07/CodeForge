import { describe, expect, it } from "bun:test"
import http from "node:http"
import { GenericOpenAIAdapter } from "../../src/local-providers/adapters/generic.js"

describe("Milestone 6.1: Generic OpenAI Server Contract & Failure Recovery", () => {
  const adapter = new GenericOpenAIAdapter()

  it("Phase 4: Comprehensive Generic OpenAI-compatible contract verification", async () => {
    // Construct a comprehensive mock server implementing standard OpenAI endpoints
    const server = http.createServer((req, res) => {
      const url = new URL(req.url!, `http://${req.headers.host}`)

      // 1. Bearer Token Auth Verification
      const authHeader = req.headers["authorization"]
      if (req.headers["x-require-auth"] === "true" || url.pathname.includes("/secure")) {
        if (!authHeader || authHeader !== "Bearer valid-token-12345") {
          res.writeHead(401, { "Content-Type": "application/json" })
          res.end(
            JSON.stringify({ error: { message: "Invalid or missing Bearer token", type: "invalid_request_error" } }),
          )
          return
        }
      }

      // 2. /v1/models endpoint
      if (url.pathname.endsWith("/models")) {
        if (url.searchParams.get("malformed") === "true") {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end("INVALID_JSON_BOMB{{{")
          return
        }
        if (url.pathname.includes("/empty")) {
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ data: [] }))
          return
        }

        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            object: "list",
            data: [
              { id: "qwen-2.5-7b-instruct", object: "model", created: 1700000000, owned_by: "organization" },
              { id: "deepseek-coder-v2", object: "model", created: 1700000000, owned_by: "organization" },
              { id: "pixtral-12b", object: "model", created: 1700000000, owned_by: "organization" },
            ],
          }),
        )
        return
      }

      // 3. /v1/chat/completions endpoint
      if (url.pathname === "/v1/chat/completions" || url.pathname === "/chat/completions") {
        let body = ""
        req.on("data", (chunk) => (body += chunk))
        req.on("end", () => {
          let parsed: any = {}
          try {
            parsed = JSON.parse(body)
          } catch {
            res.writeHead(400, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ error: "Invalid JSON body" }))
            return
          }

          if (parsed.model === "unknown-nonexistent-model") {
            res.writeHead(404, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ error: { message: "Model not found", code: "model_not_found" } }))
            return
          }

          if (url.searchParams.get("disconnectMidStream") === "true") {
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            })
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Start of text..." } }] })}\n\n`)
            // Abrupt socket destroy mid-stream
            setTimeout(() => req.socket.destroy(), 50)
            return
          }

          if (url.searchParams.get("multiTool") === "true") {
            res.writeHead(200, { "Content-Type": "application/json" })
            res.end(
              JSON.stringify({
                id: "chatcmpl-multi",
                object: "chat.completion",
                choices: [
                  {
                    index: 0,
                    message: {
                      role: "assistant",
                      tool_calls: [
                        { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"/a"}' } },
                        {
                          id: "call_2",
                          type: "function",
                          function: { name: "grep_search", arguments: '{"pattern":"foo"}' },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              }),
            )
            return
          }

          // Normal Streaming
          if (parsed.stream) {
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            })
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`)
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "from " } }] })}\n\n`)
            res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "OpenForge!" } }] })}\n\n`)
            res.write("data: [DONE]\n\n")
            res.end()
            return
          }

          // Normal non-streaming
          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(
            JSON.stringify({
              id: "chatcmpl-1",
              object: "chat.completion",
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: "Non-streaming test success" },
                  finish_reason: "stop",
                },
              ],
            }),
          )
        })
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const addr = server.address() as { port: number }
    const endpoint = `http://127.0.0.1:${addr.port}/v1`

    try {
      // 1. Connection Test with Bearer Token
      const secureEndpoint = `http://127.0.0.1:${addr.port}/secure/v1`
      const authTest = await adapter.testConnection(secureEndpoint, "valid-token-12345")
      expect(authTest.success).toBe(true)
      expect(authTest.detectedModels).toBe(3)

      // 2. Failed Auth Test
      const failAuth = await adapter.testConnection(secureEndpoint, "invalid-token")
      expect(failAuth.success).toBe(false)
      expect(failAuth.message).toContain("401")

      // 3. Model Discovery with Capability Inference
      const discovered = await adapter.probeAndDiscover(endpoint)
      expect(discovered.models.length).toBe(3)
      const qwen = discovered.models.find((m) => m.id === "qwen-2.5-7b-instruct")!
      expect(qwen.capabilities.tools).toBe(true)
      expect(qwen.capabilities.toolCallingLevel).toBe("inferred")

      const pixtral = discovered.models.find((m) => m.id === "pixtral-12b")!
      expect(pixtral.capabilities.vision).toBe(true)
      expect(pixtral.capabilities.visionLevel).toBe("inferred")

      // 4. Fallback to customModelIds when catalog is empty or 404
      const fallbackDiscovered = await adapter.probeAndDiscover(`http://127.0.0.1:${addr.port}/empty/v1`, undefined, [
        "custom-model-alpha",
      ])
      expect(fallbackDiscovered.models.length).toBe(1)
      expect(fallbackDiscovered.models[0].id).toBe("custom-model-alpha")

      // 5. Unknown Model Error (404)
      const notFoundRes = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "unknown-nonexistent-model", messages: [{ role: "user", content: "hi" }] }),
      })
      expect(notFoundRes.status).toBe(404)

      // 6. Non-streaming completion
      const nonStreamRes = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "qwen-2.5-7b-instruct",
          messages: [{ role: "user", content: "hi" }],
          stream: false,
        }),
      })
      expect(nonStreamRes.ok).toBe(true)
      const nonStreamJson = (await nonStreamRes.json()) as any
      expect(nonStreamJson.choices[0].message.content).toBe("Non-streaming test success")

      // 7. Streaming SSE completion
      const streamRes = await fetch(`${endpoint}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "qwen-2.5-7b-instruct",
          messages: [{ role: "user", content: "hi" }],
          stream: true,
        }),
      })
      expect(streamRes.ok).toBe(true)
      const streamText = await streamRes.text()
      expect(streamText).toContain("OpenForge!")

      // 8. Multi-tool calls in single message
      const multiToolRes = await fetch(`${endpoint}/chat/completions?multiTool=true`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "qwen-2.5-7b-instruct", messages: [{ role: "user", content: "hi" }] }),
      })
      expect(multiToolRes.ok).toBe(true)
      const multiToolJson = (await multiToolRes.json()) as any
      expect(multiToolJson.choices[0].message.tool_calls.length).toBe(2)
      expect(multiToolJson.choices[0].message.tool_calls[0].function.name).toBe("read_file")
      expect(multiToolJson.choices[0].message.tool_calls[1].function.name).toBe("grep_search")

      // 9. Mid-stream socket disconnection error handling
      let streamErr: Error | undefined
      try {
        const disconnectRes = await fetch(`${endpoint}/chat/completions?disconnectMidStream=true`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "qwen-2.5-7b-instruct",
            messages: [{ role: "user", content: "hi" }],
            stream: true,
          }),
        })
        const reader = disconnectRes.body!.getReader()
        while (true) {
          const { done } = await reader.read()
          if (done) break
        }
      } catch (e) {
        streamErr = e as Error
      }
      expect(streamErr).toBeDefined()
    } finally {
      server.close()
    }
  })

  it("Phase 9: Provider failure, connection recovery, and health status transitions", async () => {
    // 1. Connection to offline port -> health becomes disconnected cleanly without crashing
    const deadEndpoint = "http://127.0.0.1:59998/v1"
    const deadTest = await adapter.testConnection(deadEndpoint)
    expect(deadTest.success).toBe(false)
    expect(deadTest.message).toContain("ECONNREFUSED")

    // 2. Start server delayed
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ data: [{ id: "recovered-model" }] }))
    })
    await new Promise<void>((resolve) => server.listen(59998, "127.0.0.1", resolve))

    try {
      // 3. Re-test -> immediately recovers to connected
      const recoverTest = await adapter.testConnection(deadEndpoint)
      expect(recoverTest.success).toBe(true)
      expect(recoverTest.detectedModels).toBe(1)

      const discoverRecovered = await adapter.probeAndDiscover(deadEndpoint)
      expect(discoverRecovered.models.length).toBe(1)
      expect(discoverRecovered.models[0].id).toBe("recovered-model")
    } finally {
      server.close()
    }
  })
})
