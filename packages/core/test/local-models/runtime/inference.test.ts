import { describe, expect, it } from "bun:test"
import http from "node:http"
import { streamInference, generateText } from "../../../src/local-models/runtime/inference.js"
import { InferenceCancelledError, InferenceError } from "../../../src/local-models/runtime/errors.js"

describe("Local Runtime Inference Client", () => {
  it("streams SSE delta and usage events and completes cleanly", async () => {
    let receivedAuthHeader = ""
    let receivedBody = ""

    const server = http.createServer((req, res) => {
      receivedAuthHeader = req.headers["authorization"] ?? ""
      let body = ""
      req.on("data", (chunk) => {
        body += chunk
      })
      req.on("end", () => {
        receivedBody = body
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        })

        // Send streaming events
        res.write('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n')
        res.write('data: {"choices":[{"delta":{"content":" world!"}}]}\n\n')
        res.write(
          'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2,"total_tokens":7}}\n\n',
        )
        res.write("data: [DONE]\n\n")
        res.end()
      })
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as { port: number }
    const port = address.port

    try {
      const events = []
      for await (const event of streamInference(port, "test-secret-token", "test-model-id", {
        prompt: "Say hello",
        system: "You are a test assistant.",
        temperature: 0.7,
      })) {
        events.push(event)
      }

      expect(receivedAuthHeader).toBe("Bearer test-secret-token")
      const parsedBody = JSON.parse(receivedBody)
      expect(parsedBody.model).toBe("test-model-id")
      expect(parsedBody.stream).toBe(true)
      expect(parsedBody.messages[0]).toEqual({ role: "system", content: "You are a test assistant." })
      expect(parsedBody.messages[1]).toEqual({ role: "user", content: "Say hello" })

      // Verify event stream
      expect(events[0]).toEqual({ type: "start", modelId: "test-model-id" })
      expect(events[1]).toEqual({ type: "delta", text: "Hello" })
      expect(events[2]).toEqual({ type: "delta", text: " world!" })
      expect(events[3]).toEqual({
        type: "usage",
        promptTokens: 5,
        completionTokens: 2,
        totalTokens: 7,
      })

      const completionEvent = events.find((e) => e.type === "completion")
      expect(completionEvent).toBeDefined()
      if (completionEvent?.type === "completion") {
        expect(completionEvent.fullText).toBe("Hello world!")
        expect(completionEvent.tokensGenerated).toBe(2)
        expect(completionEvent.finishReason).toBe("stop")
      }
    } finally {
      server.close()
    }
  })

  it("handles non-streaming generateText helper", async () => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      res.write('data: {"choices":[{"delta":{"content":"OpenForge Local"}}]}\n\n')
      res.write("data: [DONE]\n\n")
      res.end()
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as { port: number }

    try {
      const result = await generateText(address.port, "dummy-token", "test-model", {
        prompt: "Ping",
      })

      expect(result.text).toBe("OpenForge Local")
      expect(result.tokensGenerated).toBe(1)
      expect(result.finishReason).toBe("stop")
      expect(result.durationMs).toBeGreaterThanOrEqual(0)
    } finally {
      server.close()
    }
  })

  it("handles HTTP error status codes from inference engine", async () => {
    const server = http.createServer((req, res) => {
      res.writeHead(500, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: "CUDA out of memory" }))
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as { port: number }

    try {
      let thrown: unknown = null
      try {
        for await (const _event of streamInference(address.port, "dummy", "test-model", {
          prompt: "Fail me",
        })) {
          // should throw
        }
      } catch (err) {
        thrown = err
      }

      expect(thrown).toBeInstanceOf(InferenceError)
      if (thrown instanceof InferenceError) {
        expect(thrown.statusCode).toBe(500)
        expect(thrown.message).toContain("CUDA out of memory")
      }
    } finally {
      server.close()
    }
  })

  it("supports cancellation via AbortSignal", async () => {
    const abortController = new AbortController()

    const server = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      res.write('data: {"choices":[{"delta":{"content":"First chunk"}}]}\n\n')
      // Hang without sending [DONE]
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address() as { port: number }

    try {
      let cancelled = false
      try {
        for await (const event of streamInference(address.port, "dummy", "test-model", {
          prompt: "Infinite stream",
          signal: abortController.signal,
        })) {
          if (event.type === "delta") {
            // Trigger abort immediately after first chunk
            abortController.abort()
          }
        }
      } catch (err) {
        if (err instanceof InferenceCancelledError) {
          cancelled = true
        }
      }

      expect(cancelled).toBe(true)
    } finally {
      server.close()
    }
  })
})
