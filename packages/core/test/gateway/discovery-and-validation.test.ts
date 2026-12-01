import { describe, expect, test } from "bun:test"
import { inferCapabilities, parseDiscoveredModels } from "../../src/gateway/discovery.js"
import { testConnection } from "../../src/gateway/validator.js"
import type { CustomProviderConfig } from "../../src/gateway/types.js"

describe("OpenForge LLM Gateway - Model Discovery & Capability Validation", () => {
  test("parses standard OpenAI /v1/models response payload", () => {
    const payload = {
      object: "list",
      data: [
        {
          id: "meta-llama/Llama-3.3-70B-Instruct",
          object: "model",
          context_length: 131072,
        },
        {
          id: "qwen/qwen-2.5-coder-32b-instruct",
          object: "model",
          max_model_len: 32768,
        },
        {
          id: "openai/gpt-4o-mini",
          object: "model",
          context_length: 128000,
        },
      ],
    }

    const models = parseDiscoveredModels(payload)
    expect(models.length).toBe(3)

    const llama = models.find((m) => m.id === "meta-llama/Llama-3.3-70B-Instruct")!
    expect(llama.family).toBe("llama")
    expect(llama.contextLength).toBe(131072)
    expect(llama.capabilities.tools).toBe(true)
    expect(llama.capabilities.streaming).toBe(true)

    const qwen = models.find((m) => m.id === "qwen/qwen-2.5-coder-32b-instruct")!
    expect(qwen.family).toBe("qwen")
    expect(qwen.contextLength).toBe(32768)
    expect(qwen.capabilities.tools).toBe(true)

    const gpt = models.find((m) => m.id === "openai/gpt-4o-mini")!
    expect(gpt.family).toBe("gpt")
    expect(gpt.capabilities.vision).toBe(true)
  })

  test("parses Ollama /api/tags response format", () => {
    const payload = {
      models: [
        {
          name: "deepseek-r1:14b",
          model: "deepseek-r1:14b",
          details: { family: "deepseek" },
        },
        {
          name: "llava:latest",
          model: "llava:latest",
          details: { family: "llama" },
        },
      ],
    }

    const models = parseDiscoveredModels(payload)
    expect(models.length).toBe(2)

    const deepseek = models.find((m) => m.id === "deepseek-r1:14b")!
    expect(deepseek.family).toBe("deepseek")
    expect(deepseek.capabilities.reasoning).toBe(true)

    const llava = models.find((m) => m.id === "llava:latest")!
    expect(llava.capabilities.vision).toBe(true)
  })

  test("honors manual capability overrides over heuristic inferences", () => {
    // Model ID suggests instruct/tools, but manual config explicitly declares tools: false
    const manualCaps = {
      tools: false,
      vision: true,
      streaming: false,
      reasoning: { supported: false },
    }

    const caps = inferCapabilities("my-llama-instruct-model", manualCaps)
    expect(caps.tools).toBe(false) // strictly honors manual false
    expect(caps.vision).toBe(true)
    expect(caps.streaming).toBe(false)
    expect(caps.reasoning).toBe(false)
  })

  test("never silently advertises unsupported capabilities", () => {
    // A legacy base completion model without instruct/tool training
    const baseModelCaps = inferCapabilities("text-curie-001")
    expect(baseModelCaps.tools).toBe(false)
    expect(baseModelCaps.vision).toBe(false)
    expect(baseModelCaps.reasoning).toBe(false)
  })

  test("performs connection testing with mocked HTTP 200 discovery response", async () => {
    const mockFetch: any = async (url: string) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({
            data: [{ id: "custom-coder-v1", context_length: 65536 }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )
      }
      return new Response("Not found", { status: 404 })
    }

    const config: CustomProviderConfig = {
      id: "mock-vllm",
      name: "Mock vLLM Endpoint",
      baseURL: "http://localhost:8000/v1",
      apiKey: "sk-test1234567890123456",
    }

    const result = await testConnection(config, { fetchFn: mockFetch })
    expect(result.ok).toBe(true)
    expect(result.statusCode).toBe(200)
    expect(result.discoveredModels.length).toBe(1)
    expect(result.discoveredModels[0]?.id).toBe("custom-coder-v1")
    expect(result.discoveredModels[0]?.contextLength).toBe(65536)
    expect(result.latencyMs).toBeGreaterThanOrEqual(0)
  })

  test("returns sanitized error when endpoint returns HTTP 401 Unauthorized", async () => {
    const mockFetch: any = async () => {
      return new Response(
        JSON.stringify({ error: { message: "Invalid API key provided: sk-secret-key-1234567890" } }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      )
    }

    const config: CustomProviderConfig = {
      id: "mock-auth-fail",
      name: "Mock Auth Fail",
      baseURL: "https://api.openai-mock.com/v1",
      apiKey: "sk-secret-key-1234567890",
    }

    const result = await testConnection(config, { fetchFn: mockFetch })
    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
    // Verify credential redaction in the sanitized error message
    expect(result.error?.message).not.toContain("sk-secret-key-1234567890")
  })

  test("falls back to manual models when discovery is unavailable but host responds to health check", async () => {
    const mockFetch: any = async (url: string) => {
      const urlStr = String(url)
      if (urlStr.endsWith("/models")) {
        return new Response("Discovery disabled", { status: 404 })
      }
      // Root or /health is ok
      return new Response("OK", { status: 200 })
    }

    const config: CustomProviderConfig = {
      id: "mock-no-discovery",
      name: "Mock No Discovery",
      baseURL: "http://localhost:9000/v1",
      models: [
        {
          id: "manual-enterprise-model",
          name: "Manual Enterprise Model",
          contextLength: 32768,
          capabilities: { tools: true },
        },
      ],
    }

    const result = await testConnection(config, { fetchFn: mockFetch })
    expect(result.ok).toBe(true)
    expect(result.discoveredModels.length).toBe(1)
    expect(result.discoveredModels[0]?.id).toBe("manual-enterprise-model")
    expect(result.discoveredModels[0]?.contextLength).toBe(32768)
  })

  test("handles endpoint timeouts gracefully with sanitized timeout diagnostics", async () => {
    const hangingFetch: any = async (_url: string, init: any) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted")
          err.name = "AbortError"
          reject(err)
        })
      })
    }

    const config: CustomProviderConfig = {
      id: "mock-timeout",
      name: "Mock Timeout",
      baseURL: "http://localhost:9999/v1",
      timeout: 50,
      headerTimeout: 50,
    }

    const result = await testConnection(config, { fetchFn: hangingFetch, timeoutMs: 50 })
    expect(result.ok).toBe(false)
    expect(result.error?.message).toContain("timed out")
  })
})
