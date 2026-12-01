import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import { Provider } from "../../src/provider.js"
import {
  ExternalLocalProviderService,
  externalLocalProviderLayer,
  projectExternalModelToModelInfo,
} from "../../src/local-providers/index.js"

describe("Milestone 6: External Local Provider Service Lifecycle & State", () => {
  it("initializes with the 3 supported provider candidates", async () => {
    const program = Effect.gen(function* () {
      const service = yield* ExternalLocalProviderService
      const list = yield* service.list()

      expect(list.length).toBe(3)
      const ids = list.map((p) => p.id)
      expect(ids).toContain(ExternalLocalProvider.ID.make("ollama"))
      expect(ids).toContain(ExternalLocalProvider.ID.make("lmstudio"))
      expect(ids).toContain(ExternalLocalProvider.ID.make("generic-local"))

      const ollama = list.find((p) => p.id === "ollama")!
      expect(ollama.defaultEndpoint).toBe("http://127.0.0.1:11434")
      expect(ollama.health).toBe("disconnected")
      expect(ollama.enabled).toBe(true)

      const lmstudio = list.find((p) => p.id === "lmstudio")!
      expect(lmstudio.defaultEndpoint).toBe("http://127.0.0.1:1234")
      expect(lmstudio.enabled).toBe(true)

      const generic = list.find((p) => p.id === "generic-local")!
      expect(generic.defaultEndpoint).toBe("http://127.0.0.1:8000/v1")
      expect(generic.enabled).toBe(false)
    })

    await Effect.runPromise(program.pipe(Effect.provide(externalLocalProviderLayer)))
  })

  it("updates provider configuration, masks secrets, and persists settings", async () => {
    const program = Effect.gen(function* () {
      const service = yield* ExternalLocalProviderService

      const configured = yield* service.configure({
        id: ExternalLocalProvider.ID.make("generic-local"),
        endpoint: "http://127.0.0.1:9000/v1",
        apiKey: "sk-my-secret-key-12345",
        enabled: true,
        customModelIds: ["custom-model-alpha", "custom-model-beta"],
      })

      expect(configured.endpoint).toBe("http://127.0.0.1:9000/v1")
      expect(configured.enabled).toBe(true)
      expect(configured.hasApiKey).toBe(true)
      expect(configured.customModelIds).toEqual(["custom-model-alpha", "custom-model-beta"])

      // Verify that API key is not stored directly on public ProviderRecord
      expect((configured as any).apiKey).toBeUndefined()

      // Verify internal secure API key storage
      const storedKey = yield* service.getApiKey("generic-local")
      expect(storedKey).toBe("sk-my-secret-key-12345")

      // Verify effective base URL
      const baseURL = yield* service.getEffectiveBaseURL("generic-local")
      expect(baseURL).toBe("http://127.0.0.1:9000/v1")
    })

    await Effect.runPromise(program.pipe(Effect.provide(externalLocalProviderLayer)))
  })

  it("correctly projects ExternalModel to Model.Info catalog format", () => {
    const extModel: ExternalLocalProvider.ExternalModel = {
      id: "qwen2.5:14b",
      name: "Qwen 2.5 14B",
      providerId: ExternalLocalProvider.ID.make("ollama"),
      family: "qwen2",
      parameterSize: "14.7B",
      quantization: "Q4_K_M",
      contextLength: 32768,
      capabilities: {
        tools: true,
        toolCallingLevel: "reported",
        vision: false,
        visionLevel: "unknown",
        reasoning: false,
        reasoningLevel: "unknown",
        embedding: false,
        embeddingLevel: "unknown",
      },
      isLoaded: true,
    }

    const projected = projectExternalModelToModelInfo(extModel, Provider.ID.make("ollama"))

    expect(projected.id as string).toBe("qwen2.5:14b")
    expect(projected.name).toBe("Qwen 2.5 14B")
    expect(projected.providerID as string).toBe("ollama")
    expect(projected.family as string).toBe("qwen2")
    expect(projected.capabilities.tools).toBe(true)
    expect(projected.capabilities.input).toEqual(["text"])
    expect(projected.limit.context).toBe(32768)
    expect(projected.cost).toEqual([]) // Free local model
    expect(projected.package).toBe("@opencode/ai/providers/openai-compatible")
  })
})
