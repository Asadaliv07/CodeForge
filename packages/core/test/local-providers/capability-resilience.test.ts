import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { ExternalLocalProvider } from "@opencode/schema/external-local-provider"
import { Provider } from "../../src/provider.js"
import {
  ExternalLocalProviderService,
  externalLocalProviderLayer,
  projectExternalModelToModelInfo,
} from "../../src/local-providers/index.js"

describe("Milestone 6.1: Capability Accuracy, Evidence Levels & User Overrides", () => {
  it("strictly disables tools in Model.Info when tool-calling capability is unknown or false", () => {
    const unknownModel: ExternalLocalProvider.ExternalModel = {
      id: "raw-base-model-7b",
      name: "Raw Base Model 7B",
      providerId: ExternalLocalProvider.ID.make("generic-local"),
      contextLength: 4096,
      capabilities: {
        tools: false,
        toolCallingLevel: "unknown",
        vision: false,
        visionLevel: "unknown",
        reasoning: false,
        reasoningLevel: "unknown",
        embedding: false,
        embeddingLevel: "unknown",
      },
      isLoaded: true,
    }

    const projected = projectExternalModelToModelInfo(unknownModel, Provider.ID.make("generic-local"))
    // Invariant: Tools MUST NEVER be exposed to a model whose tool capability is unknown or false
    expect(projected.capabilities.tools).toBe(false)
  })

  it("exposes tools only when evidence is reported, confirmed, or reliably inferred", () => {
    const reportedModel: ExternalLocalProvider.ExternalModel = {
      id: "qwen-reported",
      name: "Qwen Reported",
      providerId: ExternalLocalProvider.ID.make("ollama"),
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

    const projected = projectExternalModelToModelInfo(reportedModel, Provider.ID.make("ollama"))
    expect(projected.capabilities.tools).toBe(true)
  })

  it("supports explicit, persisted, and reversible user capability overrides", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* ExternalLocalProviderService

        // 1. Configure user model override for generic provider: enable tools on base model
        const updated = yield* service.configure({
          id: ExternalLocalProvider.ID.make("generic-local"),
          enabled: true,
          customModelIds: ["custom-finetuned-llama"],
          modelOverrides: [
            {
              modelId: "custom-finetuned-llama",
              tools: true,
              vision: false,
              reasoning: true,
            },
          ],
        })

        expect(updated.modelOverrides).toBeDefined()
        expect(updated.modelOverrides?.length).toBe(1)
        expect(updated.modelOverrides?.[0].modelId).toBe("custom-finetuned-llama")
        expect(updated.modelOverrides?.[0].tools).toBe(true)

        const configuredRecord = yield* service.get("generic-local")
        expect(configuredRecord?.modelOverrides?.length).toBe(1)

        // 2. Reverse override: disable tools explicitly
        const reversed = yield* service.configure({
          id: ExternalLocalProvider.ID.make("generic-local"),
          modelOverrides: [
            {
              modelId: "custom-finetuned-llama",
              tools: false,
            },
          ],
        })

        expect(reversed.modelOverrides?.[0].tools).toBe(false)
      }).pipe(Effect.provide(externalLocalProviderLayer)),
    )
  })
})
