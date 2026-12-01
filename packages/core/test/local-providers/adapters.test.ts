import { describe, expect, it, beforeAll, afterAll } from "bun:test"
import http from "node:http"
import { OllamaAdapter } from "../../src/local-providers/adapters/ollama.js"
import { LMStudioAdapter } from "../../src/local-providers/adapters/lmstudio.js"
import { GenericOpenAIAdapter } from "../../src/local-providers/adapters/generic.js"

describe("Milestone 6: External Local Provider Adapters & Catalog Normalization", () => {
  let ollamaServer: http.Server
  let ollamaPort: number

  let lmstudioServer: http.Server
  let lmstudioPort: number

  let genericServer: http.Server
  let genericPort: number

  beforeAll(async () => {
    // 1. Mock Ollama Server
    ollamaServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/tags") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            models: [
              {
                name: "qwen2.5-coder:7b",
                model: "qwen2.5-coder:7b",
                details: {
                  family: "qwen2",
                  parameter_size: "7.6B",
                  quantization_level: "Q4_K_M",
                },
              },
              {
                name: "deepseek-r1:8b",
                model: "deepseek-r1:8b",
                details: {
                  family: "llama",
                  parameter_size: "8B",
                  quantization_level: "Q4_K_M",
                },
              },
            ],
          }),
        )
        return
      }

      if (req.method === "POST" && req.url === "/api/show") {
        let body = ""
        req.on("data", (chunk) => (body += chunk))
        req.on("end", () => {
          const parsed = JSON.parse(body || "{}")
          if (parsed.model?.includes("deepseek-r1")) {
            res.writeHead(200, { "Content-Type": "application/json" })
            res.end(
              JSON.stringify({
                capabilities: ["completion"],
                template: "<think>\n{{ .Prompt }}\n</think>",
                model_info: { "llama.context_length": 8192 },
              }),
            )
          } else {
            res.writeHead(200, { "Content-Type": "application/json" })
            res.end(
              JSON.stringify({
                capabilities: ["completion", "tools"],
                template: "{{ if .Tools }}...{{ end }}",
                model_info: { "qwen2.context_length": 32768 },
              }),
            )
          }
        })
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => {
      ollamaServer.listen(0, "127.0.0.1", () => {
        ollamaPort = (ollamaServer.address() as any).port
        resolve()
      })
    })

    // 2. Mock LM Studio Server
    lmstudioServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/api/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            models: [
              {
                key: "qwen2.5-14b-instruct",
                display_name: "Qwen 2.5 14B Instruct",
                architecture: "qwen2",
                max_context_length: 32768,
                loaded_instances: [{ config: { context_length: 16384 } }],
                capabilities: { trained_for_tool_use: true, vision: false },
              },
            ],
          }),
        )
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => {
      lmstudioServer.listen(0, "127.0.0.1", () => {
        lmstudioPort = (lmstudioServer.address() as any).port
        resolve()
      })
    })

    // 3. Mock Generic OpenAI Server
    genericServer = http.createServer((req, res) => {
      if (req.method === "GET" && (req.url === "/v1/models" || req.url === "/models")) {
        // Assert authorization if provided
        const auth = req.headers.authorization
        if (auth && auth !== "Bearer valid-test-token") {
          res.writeHead(401, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ error: { message: "Invalid API key" } }))
          return
        }

        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            data: [{ id: "llama-3.3-70b-instruct" }, { id: "pixtral-12b" }],
          }),
        )
        return
      }

      res.writeHead(404)
      res.end()
    })

    await new Promise<void>((resolve) => {
      genericServer.listen(0, "127.0.0.1", () => {
        genericPort = (genericServer.address() as any).port
        resolve()
      })
    })
  })

  afterAll(async () => {
    ollamaServer.close()
    lmstudioServer.close()
    genericServer.close()
  })

  describe("Ollama Adapter", () => {
    it("tests connection and returns model count and latency", async () => {
      const adapter = new OllamaAdapter()
      const result = await adapter.testConnection(`http://127.0.0.1:${ollamaPort}`)

      expect(result.success).toBe(true)
      expect(result.detectedModels).toBe(2)
      expect(result.message).toContain("Successfully connected to Ollama")
      expect(result.latencyMs).toBeGreaterThanOrEqual(0)
    })

    it("probes endpoint, queries /api/show, and normalizes capabilities", async () => {
      const adapter = new OllamaAdapter()
      const { models, error } = await adapter.probeAndDiscover(`http://127.0.0.1:${ollamaPort}`)

      expect(error).toBeUndefined()
      expect(models.length).toBe(2)

      const qwen = models.find((m) => m.id === "qwen2.5-coder:7b")!
      expect(qwen).toBeDefined()
      expect(qwen.family).toBe("qwen2")
      expect(qwen.contextLength).toBe(32768)
      expect(qwen.capabilities.tools).toBe(true)
      expect(qwen.capabilities.toolCallingLevel).toBe("reported")

      const deepseek = models.find((m) => m.id === "deepseek-r1:8b")!
      expect(deepseek).toBeDefined()
      expect(deepseek.capabilities.reasoning).toBe(true)
      expect(deepseek.capabilities.reasoningLevel).toBe("inferred")
    })

    it("handles connection failure gracefully when endpoint is down", async () => {
      const adapter = new OllamaAdapter()
      const result = await adapter.testConnection("http://127.0.0.1:49999")
      expect(result.success).toBe(false)
      expect(result.message).toContain("Could not connect to Ollama")
    })
  })

  describe("LM Studio Adapter", () => {
    it("tests connection and discovers models via /api/v1/models", async () => {
      const adapter = new LMStudioAdapter()
      const testRes = await adapter.testConnection(`http://127.0.0.1:${lmstudioPort}`)

      expect(testRes.success).toBe(true)
      expect(testRes.detectedModels).toBe(1)

      const { models, error } = await adapter.probeAndDiscover(`http://127.0.0.1:${lmstudioPort}`)
      expect(error).toBeUndefined()
      expect(models.length).toBe(1)

      const llama = models[0]
      expect(llama.id).toBe("qwen2.5-14b-instruct")
      expect(llama.name).toBe("Qwen 2.5 14B Instruct")
      expect(llama.contextLength).toBe(16384)
      expect(llama.capabilities.tools).toBe(true)
      expect(llama.capabilities.toolCallingLevel).toBe("reported")
      expect(llama.isLoaded).toBe(true)
    })
  })

  describe("Generic OpenAI-Compatible Adapter", () => {
    it("tests connection and authenticates with bearer token", async () => {
      const adapter = new GenericOpenAIAdapter()
      const testRes = await adapter.testConnection(`http://127.0.0.1:${genericPort}/v1`, "valid-test-token")

      expect(testRes.success).toBe(true)
      expect(testRes.detectedModels).toBe(2)
    })

    it("fails connection test on unauthorized token", async () => {
      const adapter = new GenericOpenAIAdapter()
      const testRes = await adapter.testConnection(`http://127.0.0.1:${genericPort}/v1`, "invalid-token")

      expect(testRes.success).toBe(false)
      expect(testRes.message).toContain("HTTP 401")
    })

    it("probes /v1/models and infers capabilities based on model naming heuristics", async () => {
      const adapter = new GenericOpenAIAdapter()
      const { models, error } = await adapter.probeAndDiscover(`http://127.0.0.1:${genericPort}/v1`, "valid-test-token")

      expect(error).toBeUndefined()
      expect(models.length).toBe(2)

      const llama = models.find((m) => m.id === "llama-3.3-70b-instruct")!
      expect(llama.capabilities.tools).toBe(true)
      expect(llama.capabilities.toolCallingLevel).toBe("inferred")

      const pixtral = models.find((m) => m.id === "pixtral-12b")!
      expect(pixtral.capabilities.vision).toBe(true)
      expect(pixtral.capabilities.visionLevel).toBe("inferred")
    })

    it("supports fallback to customModelIds when discovery is unavailable", async () => {
      const adapter = new GenericOpenAIAdapter()
      // Port 49999 has no running server, so /models fails, but customModelIds are supplied:
      const { models, error } = await adapter.probeAndDiscover("http://127.0.0.1:49999/v1", undefined, [
        "my-fine-tuned-qwen-7b",
        "deepseek-r1-local",
      ])

      expect(error).toBeUndefined()
      expect(models.length).toBe(2)
      expect(models[0].id).toBe("my-fine-tuned-qwen-7b")
      expect(models[0].capabilities.tools).toBe(true)
      expect(models[1].id).toBe("deepseek-r1-local")
      expect(models[1].capabilities.reasoning).toBe(true)
    })
  })
})
