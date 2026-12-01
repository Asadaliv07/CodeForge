import { describe, expect, it } from "bun:test"
import {
  HuggingFaceAdapter,
  OllamaLibraryAdapter,
  ModelDiscoveryService,
} from "../../src/model-library/index.js"

describe("Milestone 6.2: Model Discovery & Source Adapters", () => {
  describe("HuggingFaceAdapter", () => {
    it("provides adapter metadata", () => {
      const adapter = new HuggingFaceAdapter()
      expect(adapter.id).toBe("huggingface")
      expect(adapter.name).toBe("Hugging Face")
      expect(adapter.description).toBeDefined()
    })

    it("searches curated models with empty query", async () => {
      const adapter = new HuggingFaceAdapter()
      const result = await adapter.search({
        query: "",
        limit: 10,
        offset: 0,
      })

      expect(result.source).toBe("huggingface")
      expect(result.models.length).toBeGreaterThan(0)
      for (const model of result.models) {
        expect(model.source).toBe("huggingface")
        expect(model.id).toBeDefined()
        expect(model.name).toBeDefined()
        expect(model.publisher).toBeDefined()
        expect(model.capabilities).toBeDefined()
      }
    })

    it("filters models by text search query", async () => {
      const adapter = new HuggingFaceAdapter()
      const result = await adapter.search({
        query: "qwen",
        limit: 10,
        offset: 0,
      })

      expect(result.models.length).toBeGreaterThan(0)
      const found = result.models.some(
        (m) => m.name.toLowerCase().includes("qwen") || m.id.toLowerCase().includes("qwen"),
      )
      expect(found).toBe(true)
    })

    it("retrieves model detail with quantization variants and inferred capabilities", async () => {
      const adapter = new HuggingFaceAdapter()
      const detail = await adapter.getModel("Qwen/Qwen2.5-Coder-7B-Instruct-GGUF")

      expect(detail).not.toBeNull()
      if (detail) {
        expect(detail.summary.id).toBe("Qwen/Qwen2.5-Coder-7B-Instruct-GGUF")
        expect(detail.summary.source).toBe("huggingface")
        expect(detail.summary.variants.length).toBeGreaterThan(0)
        expect(detail.summary.capabilities.tools).toBe(true)

        const q4 = detail.summary.variants.find((v) => v.quantization === "Q4_K_M")
        expect(q4).toBeDefined()
        if (q4) {
          expect(q4.sizeBytes).toBeGreaterThan(500_000_000)
          expect(q4.downloadUrl).toContain("https://huggingface.co/")
        }
      }
    })
  })

  describe("OllamaLibraryAdapter", () => {
    it("provides adapter metadata", () => {
      const adapter = new OllamaLibraryAdapter()
      expect(adapter.id).toBe("ollama")
      expect(adapter.name).toBe("Ollama Library")
    })

    it("searches curated library models", async () => {
      const adapter = new OllamaLibraryAdapter()
      const result = await adapter.search({
        query: "llama",
        limit: 10,
        offset: 0,
      })

      expect(result.source).toBe("ollama")
      expect(result.models.length).toBeGreaterThan(0)
      const found = result.models.some((m) => m.name.toLowerCase().includes("llama"))
      expect(found).toBe(true)
    })

    it("retrieves model detail for known Ollama model", async () => {
      const adapter = new OllamaLibraryAdapter()
      const detail = await adapter.getModel("deepseek-r1")

      expect(detail).not.toBeNull()
      if (detail) {
        expect(detail.summary.id).toBe("deepseek-r1")
        expect(detail.summary.source).toBe("ollama")
        expect(detail.summary.capabilities.reasoning).toBe(true)
        expect(detail.summary.variants.length).toBeGreaterThan(0)
      }
    })
  })

  describe("ModelDiscoveryService", () => {
    it("aggregates discovery results across all sources", async () => {
      const service = new ModelDiscoveryService()
      const sources = service.listSources()
      expect(sources.length).toBe(2)

      const result = await service.search({
        query: "",
        source: "all",
        limit: 20,
        offset: 0,
      })

      expect(result.models.length).toBeGreaterThan(0)
      const hasHf = result.models.some((m) => m.source === "huggingface")
      const hasOllama = result.models.some((m) => m.source === "ollama")
      expect(hasHf).toBe(true)
      expect(hasOllama).toBe(true)
    })

    it("filters models by parameter size category", async () => {
      const service = new ModelDiscoveryService()
      const smallModels = await service.search({
        query: "",
        parameterSize: "small",
        limit: 20,
        offset: 0,
      })

      expect(smallModels.models.length).toBeGreaterThan(0)
      for (const m of smallModels.models) {
        const num = parseFloat(m.parameterCount?.replace(/[^0-9.]/g, "") || "0")
        expect(num).toBeLessThanOrEqual(4)
      }
    })

    it("filters models by capability flags", async () => {
      const service = new ModelDiscoveryService()
      const reasoningModels = await service.search({
        query: "",
        reasoning: true,
        limit: 20,
        offset: 0,
      })

      expect(reasoningModels.models.length).toBeGreaterThan(0)
      for (const m of reasoningModels.models) {
        expect(m.capabilities.reasoning).toBe(true)
      }
    })

    it("supports sorting and pagination", async () => {
      const service = new ModelDiscoveryService()
      const page1 = await service.search({
        query: "",
        sort: "downloads",
        limit: 3,
        offset: 0,
      })

      const page2 = await service.search({
        query: "",
        sort: "downloads",
        limit: 3,
        offset: 3,
      })

      expect(page1.models.length).toBe(3)
      expect(page2.models.length).toBe(3)
      // Items in page 1 should have downloads >= items in page 2
      expect(page1.models[0].downloads).toBeGreaterThanOrEqual(page2.models[0].downloads)
      // IDs across pages should not overlap
      const ids1 = new Set(page1.models.map((m) => m.id))
      const ids2 = new Set(page2.models.map((m) => m.id))
      for (const id of ids2) {
        expect(ids1.has(id)).toBe(false)
      }
    })
  })
})
