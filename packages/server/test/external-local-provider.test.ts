import { expect } from "bun:test"
import { Effect } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { serveRoutes } from "./fixture/routes"

it.live("handles external-local-provider HTTP API lifecycle", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("openforge-ext-provider-test-")))

    // Set up a mock Ollama server on an ephemeral port
    const mockServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === "/api/version") {
          return new Response(JSON.stringify({ version: "0.4.0" }), {
            headers: { "Content-Type": "application/json" },
          })
        }
        if (url.pathname === "/api/tags") {
          return new Response(
            JSON.stringify({
              models: [
                {
                  name: "llama3.2:latest",
                  model: "llama3.2:latest",
                  size: 2000000000,
                  details: {
                    format: "gguf",
                    family: "llama",
                    parameter_size: "3.2B",
                    quantization_level: "Q4_K_M",
                  },
                },
              ],
            }),
            { headers: { "Content-Type": "application/json" } },
          )
        }
        if (url.pathname === "/api/show") {
          return new Response(
            JSON.stringify({
              template: "{{ .Prompt }}",
              parameters: "stop <|eot_id|>",
              model_info: {
                "llama.context_length": 8192,
              },
            }),
            { headers: { "Content-Type": "application/json" } },
          )
        }
        return new Response("Not Found", { status: 404 })
      },
    })

    const mockEndpoint = `http://127.0.0.1:${mockServer.port}`

    try {
      const server = yield* serveRoutes({
        database: { path: ":memory:" },
        config: { directory: tmp.path },
        fs: { filewatcher: false },
        models: { fetch: false },
      })

      // 1. GET /api/external-local-provider (list)
      const listRes = yield* Effect.promise(() =>
        server.fetch("http://openforge.local/api/external-local-provider", { method: "GET" }),
      )
      expect(listRes.status).toBe(200)
      const listBody: any = yield* Effect.promise(() => listRes.json())
      expect(Array.isArray(listBody)).toBe(true)
      expect(listBody.length).toBe(3)
      const ollama = listBody.find((p: any) => p.id === "ollama")
      const lmstudio = listBody.find((p: any) => p.id === "lmstudio")
      const generic = listBody.find((p: any) => p.id === "generic-local")
      expect(ollama).toBeDefined()
      expect(lmstudio).toBeDefined()
      expect(generic).toBeDefined()
      expect(ollama.type).toBe("ollama")
      expect(ollama.health).toBe("disconnected")

      // 2. GET /api/external-local-provider/ollama (get)
      const getRes = yield* Effect.promise(() =>
        server.fetch("http://openforge.local/api/external-local-provider/ollama", { method: "GET" }),
      )
      expect(getRes.status).toBe(200)
      const getBody: any = yield* Effect.promise(() => getRes.json())
      expect(getBody.id).toBe("ollama")
      expect(getBody.name).toBe("Ollama")

      // 3. POST /api/external-local-provider/test (connection test against mock server)
      const testRes = yield* Effect.promise(() =>
        server.fetch("http://openforge.local/api/external-local-provider/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "ollama",
            endpoint: mockEndpoint,
          }),
        }),
      )
      expect(testRes.status).toBe(200)
      const testBody: any = yield* Effect.promise(() => testRes.json())
      expect(testBody.success).toBe(true)
      expect(testBody.detectedModels).toBe(1)
      expect(testBody.latencyMs).toBeGreaterThanOrEqual(0)

      // 4. POST /api/external-local-provider/configure (reconfigure endpoint)
      const configRes = yield* Effect.promise(() =>
        server.fetch("http://openforge.local/api/external-local-provider/configure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: "ollama",
            endpoint: mockEndpoint,
            enabled: true,
          }),
        }),
      )
      expect(configRes.status).toBe(200)
      const configBody: any = yield* Effect.promise(() => configRes.json())
      expect(configBody.endpoint).toBe(mockEndpoint)
      expect(configBody.enabled).toBe(true)

      // 5. POST /api/external-local-provider/refresh (refresh catalog from configured mock endpoint)
      const refreshRes = yield* Effect.promise(() =>
        server.fetch("http://openforge.local/api/external-local-provider/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: "ollama",
          }),
        }),
      )
      expect(refreshRes.status).toBe(200)
      const refreshList: any = yield* Effect.promise(() => refreshRes.json())
      expect(Array.isArray(refreshList)).toBe(true)
      const refreshOllama = refreshList.find((p: any) => p.id === "ollama")
      expect(refreshOllama).toBeDefined()
      expect(refreshOllama.id).toBe("ollama")
      expect(refreshOllama.health).toBe("connected")
      expect(refreshOllama.models.length).toBe(1)
      expect(refreshOllama.models[0].id).toBe("llama3.2:latest")
      expect(refreshOllama.models[0].name).toBe("llama3.2:latest")
      expect(refreshOllama.models[0].parameterSize).toBe("3.2B")
      expect(refreshOllama.models[0].quantization).toBe("Q4_K_M")
      expect(refreshOllama.models[0].contextLength).toBe(8192)
    } finally {
      mockServer.stop(true)
    }
  }),
)
