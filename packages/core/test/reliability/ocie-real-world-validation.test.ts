/**
 * OpenForge Phase 14.6 — OCIE Real-World Development Task Validation
 *
 * Validates context retrieval against a real isolated development project:
 * /tmp/openforge-closed-beta-sandbox (@acme/commerce-checkout-engine)
 *
 * Verifies:
 * 1. Architecture questions
 * 2. Symbol retrieval
 * 3. File retrieval
 * 4. Dependency understanding
 * 5. Feature implementation
 * 6. Bug investigation
 * 7. Code review
 * 8. Test generation
 */

import { describe, expect, it } from "bun:test"
import { Effect } from "effect"
import { contextDatabaseLayer, ContextDatabaseService } from "../../src/context/persistence/database.js"
import { getProjectIdForRoot, IncrementalIndexer } from "../../src/context/persistence/incremental-indexer.js"
import { PersistentQueryEngine } from "../../src/context/persistence/persistent-query-engine.js"
import { RetrievalEngine } from "../../src/context/retrieval/retrieval-engine.js"
import { scanProjectTopology, clearTopologyCache } from "../../src/context/workspace-topology.js"
import { ContextAssembler } from "../../src/context/assembly/context-assembler.js"

describe("Phase 14.6 — OCIE Real-World Development Task Validation", () => {
  const sandboxRoot = "/tmp/openforge-closed-beta-sandbox"

  it("1. Indexes sandbox project and verifies topology & symbol extraction", async () => {
    clearTopologyCache()
    const topology = await scanProjectTopology(sandboxRoot)
    expect(topology.root.rootPath).toBe(sandboxRoot)
    expect(topology.files.length).toBeGreaterThanOrEqual(4)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      const projectId = getProjectIdForRoot(sandboxRoot)

      const result = yield* indexer.indexProject(topology)
      expect(result.filesExamined).toBeGreaterThanOrEqual(4)

      const queryEngine = new PersistentQueryEngine(dbService.db)
      const symbols = yield* queryEngine.querySymbols(projectId, { namePrefix: "PricingEngine" })
      expect(symbols.length).toBeGreaterThan(0)
      expect(symbols.some((s) => s.name.includes("PricingEngine"))).toBe(true)

      return { projectId, symbolsCount: symbols.length }
    })

    const run = await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
    expect(run.symbolsCount).toBeGreaterThan(0)
  })

  it("2. Validates Architecture questions context retrieval", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const retrievalEngine = new RetrievalEngine(dbService.db)

      // Query architectural flow between checkout and pricing
      const res = yield* retrievalEngine.search({
        projectId,
        query: "CheckoutCoordinator processCheckout PricingEngine calculateSubtotal",
        limit: 5,
      })

      expect(res.results.length).toBeGreaterThan(0)
      const topPaths = res.results.map((r) => r.candidate.filePath)
      expect(topPaths.some((p) => p.includes("checkout.ts"))).toBe(true)
      expect(topPaths.some((p) => p.includes("pricing.ts"))).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("3. Validates exact Symbol retrieval", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const queryEngine = new PersistentQueryEngine(dbService.db)
      const symbols = yield* queryEngine.querySymbols(projectId, { name: "calculateTax" })

      expect(symbols.length).toBeGreaterThanOrEqual(1)
      expect(symbols[0].location.filePath).toContain("pricing.ts")
      expect(symbols[0].qualifiedName).toContain("PricingEngine")
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("4. Validates File retrieval for domain models", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const retrievalEngine = new RetrievalEngine(dbService.db)

      const res = yield* retrievalEngine.search({
        projectId,
        query: "Cart CartItem CheckoutReceipt customer tier",
        limit: 4,
      })

      expect(res.results.length).toBeGreaterThan(0)
      expect(res.results.some((r) => r.candidate.filePath.includes("cart.ts"))).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("5. Validates Dependency understanding context retrieval", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const queryEngine = new PersistentQueryEngine(dbService.db)
      const checkoutFile = yield* queryEngine.getFile(projectId, "src/checkout.ts")
      expect(checkoutFile).toBeDefined()

      // CheckoutCoordinator depends on pricing, inventory, cart
      const retrievalEngine = new RetrievalEngine(dbService.db)
      const res = yield* retrievalEngine.search({
        projectId,
        query: "inventory checkAvailability reserveStock InventoryService",
        limit: 3,
      })

      expect(res.results.some((r) => r.candidate.filePath.includes("inventory.ts"))).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("6. Validates Feature implementation context assembly", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const retrievalEngine = new RetrievalEngine(dbService.db)

      const res = yield* retrievalEngine.search({
        projectId,
        query: "calculateCustomerDiscount discount subtotal tier CheckoutCoordinator",
        limit: 5,
      })

      const assembler = new ContextAssembler()

      const assembled = assembler.assemble({
        role: "developer",
        userRequest: "calculateCustomerDiscount discount subtotal tier CheckoutCoordinator",
        retrievalResult: res,
      })

      expect(assembled.itemsIncluded.length).toBeGreaterThan(0)
      expect(assembled.totalEstimatedTokens).toBeGreaterThan(0)
      expect(assembled.formattedContext).toContain("pricing.ts")
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("7. Validates Bug investigation context retrieval", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const retrievalEngine = new RetrievalEngine(dbService.db)

      // Query investigating calculateCustomerDiscount duplicate in pricing.ts
      const res = yield* retrievalEngine.search({
        projectId,
        query: "calculateCustomerDiscount duplicate PricingEngine",
        limit: 3,
      })

      expect(res.results.length).toBeGreaterThan(0)
      expect(res.results.some((r) => r.candidate.filePath.includes("pricing.ts"))).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })

  it("8. Validates Code review and Test generation context retrieval", async () => {
    const topology = await scanProjectTopology(sandboxRoot)
    const projectId = getProjectIdForRoot(sandboxRoot)

    const program = Effect.gen(function* () {
      const dbService = yield* ContextDatabaseService
      const indexer = new IncrementalIndexer(dbService.db)
      yield* indexer.indexProject(topology)

      const retrievalEngine = new RetrievalEngine(dbService.db)

      // Query for testing and reviewing checkout logic
      const res = yield* retrievalEngine.search({
        projectId,
        query: "test checkout processCheckout empty cart out of stock",
        limit: 4,
      })

      expect(res.results.length).toBeGreaterThan(0)
      const matched = res.results.map((r) => r.candidate.filePath)
      expect(matched.some((p) => p.includes("checkout.test.ts") || p.includes("checkout.ts"))).toBe(true)
    })

    await Effect.runPromise(program.pipe(Effect.provide(contextDatabaseLayer())))
  })
})
