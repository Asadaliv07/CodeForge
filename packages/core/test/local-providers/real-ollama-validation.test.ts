import { describe, expect, it } from "bun:test"
import { OllamaAdapter } from "../../src/local-providers/adapters/ollama.js"
import { projectExternalModelToModelInfo } from "../../src/local-providers/service.js"
import { Provider } from "../../src/provider.js"
import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"

describe("Milestone 6.1: Real Ollama Provider Physical Validation", () => {
  const ollamaEndpoint = "http://127.0.0.1:11434"
  const adapter = new OllamaAdapter()

  // Test A: Discovery & Metadata Inspection
  it("Phase 2 Test A: Discovers real Ollama instance, tags, parameters, and capabilities", async () => {
    // 1. Connection test
    const connTest = await adapter.testConnection(ollamaEndpoint)
    expect(connTest.success).toBe(true)
    expect(connTest.detectedModels).toBeGreaterThanOrEqual(1)
    expect(connTest.latencyMs).toBeDefined()
    expect(connTest.latencyMs!).toBeLessThan(500)

    // 2. Model probe & discovery
    const discovery = await adapter.probeAndDiscover(ollamaEndpoint)
    expect(discovery.error).toBeUndefined()
    expect(discovery.models.length).toBeGreaterThanOrEqual(1)

    const qwen = discovery.models.find((m) => m.id.includes("openforge-qwen"))
    expect(qwen).toBeDefined()
    expect(qwen!.id).toBe("openforge-qwen:latest")
    expect(qwen!.parameterSize).toBe("9.0B")
    expect(qwen!.quantization).toBe("Q4_K_M")
    expect(qwen!.contextLength).toBeGreaterThanOrEqual(32768)
    expect(qwen!.capabilities.tools).toBe(true)
    expect(qwen!.capabilities.toolCallingLevel).toBe("reported")
    expect(qwen!.capabilities.reasoning).toBe(true)
    expect(qwen!.capabilities.reasoningLevel).toBe("reported")

    // 3. Project into Provider.Service Model.Info
    const providerId = Provider.ID.make("ollama")
    const projected = projectExternalModelToModelInfo(qwen!, providerId)
    expect(projected.id as string).toBe("openforge-qwen:latest")
    expect(projected.providerID as string).toBe("ollama")
    expect(projected.package).toBe("@opencode/ai/providers/openai-compatible")
    expect(projected.capabilities.tools).toBe(true)
    expect(projected.limit.context).toBe(qwen!.contextLength!)
    expect(projected.cost).toEqual([]) // Free local model
  })

  // Test B: Real Chat & Streaming SSE Inference
  it(
    "Phase 2 Test B: Streams real tokens from live Ollama model with TTFT metrics & conversation continuation",
    async () => {
      const start = Date.now()
      let ttft = 0
      let tokenDeltas = 0
      let fullResponse = ""

      const res = await fetch(`${ollamaEndpoint}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openforge-qwen:latest",
          messages: [{ role: "user", content: "Say 'OpenForge is ready' and nothing else." }],
          stream: true,
          temperature: 0.0,
        }),
      })

      expect(res.ok).toBe(true)
      expect(res.body).toBeDefined()

      const reader = res.body!.getReader()
      const decoder = new TextDecoder()
      let buffer = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed.startsWith("data: ")) continue
          const payload = trimmed.slice(6)
          if (payload === "[DONE]") continue

          try {
            const parsed = JSON.parse(payload)
            const delta = parsed.choices?.[0]?.delta?.content
            if (delta) {
              if (tokenDeltas === 0) {
                ttft = Date.now() - start
              }
              tokenDeltas++
              fullResponse += delta
            }
          } catch {
            // ignore keepalives
          }
        }
      }

      const totalDuration = Date.now() - start
      expect(totalDuration).toBeGreaterThan(0)
      expect(tokenDeltas).toBeGreaterThan(0)
      expect(ttft).toBeGreaterThan(0)
      expect(fullResponse.toLowerCase()).toContain("openforge")

      // Multi-turn conversation continuation
      const followUpRes = await fetch(`${ollamaEndpoint}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openforge-qwen:latest",
          messages: [
            { role: "user", content: "Say 'OpenForge is ready' and nothing else." },
            { role: "assistant", content: fullResponse },
            { role: "user", content: "Repeat the second word only." },
          ],
          stream: false,
          temperature: 0.0,
        }),
      })

      expect(followUpRes.ok).toBe(true)
      const followUpJson = (await followUpRes.json()) as any
      const followUpText = followUpJson.choices?.[0]?.message?.content ?? ""
      expect(followUpText.toLowerCase()).toContain("is")
    },
    { timeout: 60_000 },
  )

  // Test C: In-flight Cancellation via AbortSignal
  it(
    "Phase 2 Test C: Immediately aborts streaming inference via AbortController",
    async () => {
      const controller = new AbortController()
      let errorCaught: Error | undefined
      let receivedTokens = 0

      try {
        const res = await fetch(`${ollamaEndpoint}/v1/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model: "openforge-qwen:latest",
            messages: [{ role: "user", content: "Write a 500 word essay about compilers." }],
            stream: true,
          }),
          signal: controller.signal,
        })

        const reader = res.body!.getReader()
        const decoder = new TextDecoder()

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const text = decoder.decode(value)
          if (text.includes("data: ")) {
            receivedTokens++
            // Abort after first token arrives
            controller.abort()
          }
        }
      } catch (e) {
        errorCaught = e as Error
      }

      expect(errorCaught).toBeDefined()
      expect(errorCaught!.name).toBe("AbortError")
      expect(receivedTokens).toBeGreaterThanOrEqual(1)

      // Verify Ollama immediately recovers and accepts new requests
      const ping = await adapter.testConnection(ollamaEndpoint)
      expect(ping.success).toBe(true)
    },
    { timeout: 60_000 },
  )

  // Test D: Model & Provider Switching
  it("Phase 2 Test D: Switches cleanly between Ollama provider and mock cloud provider", () => {
    // Model 1: Ollama Qwen 3.5
    const ollamaModel = projectExternalModelToModelInfo(
      {
        id: "openforge-qwen:latest",
        name: "Qwen 3.5 9B",
        providerId: ExternalLocalProvider.ID.make("ollama"),
        parameterSize: "9.0B",
        quantization: "Q4_K_M",
        contextLength: 262144,
        capabilities: {
          tools: true,
          toolCallingLevel: "reported",
          vision: false,
          visionLevel: "unknown",
          reasoning: true,
          reasoningLevel: "reported",
          embedding: false,
          embeddingLevel: "unknown",
        },
        isLoaded: true,
      },
      Provider.ID.make("ollama"),
    )

    // Model 2: Cloud Anthropic Claude
    const cloudModel = {
      id: "claude-3-5-sonnet-20241022",
      providerID: "anthropic",
      name: "Claude 3.5 Sonnet",
      package: "@opencode/ai/providers/anthropic",
      capabilities: { tools: true, input: ["text", "image"], output: ["text"], temperature: true },
      limit: { context: 200000, output: 8192 },
      status: "active" as const,
      enabled: true,
      cost: [{ type: "token", direction: "input", amount: 0.003 }],
    }

    // Verify distinct identities, packages, and cost structures
    expect(ollamaModel.providerID as string).toBe("ollama")
    expect(cloudModel.providerID).toBe("anthropic")
    expect(ollamaModel.package).toBe("@opencode/ai/providers/openai-compatible")
    expect(cloudModel.package).toBe("@opencode/ai/providers/anthropic")
    expect(ollamaModel.cost).toEqual([]) // Free local inference
    expect(cloudModel.cost.length).toBeGreaterThan(0) // Paid cloud
  })
})
