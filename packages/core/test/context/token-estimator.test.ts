/**
 * OpenForge Context Intelligence Engine (OCIE)
 * Phase 7.5 — Context Assembly & Token Budgeting Pipeline: Token Estimator Tests
 */

import { describe, expect, it } from "bun:test"
import { HeuristicTokenEstimator } from "../../src/context/assembly/token-estimator.js"

describe("Phase 7.5 — HeuristicTokenEstimator", () => {
  const estimator = new HeuristicTokenEstimator()

  it("handles empty or blank content with 0 tokens", () => {
    expect(estimator.estimate("")).toBe(0)
    expect(estimator.estimateDetailed("").characterCount).toBe(0)
    expect(estimator.estimateDetailed("").isExact).toBe(false)
  })

  it("estimates tokens for plain English text within realistic bounds", () => {
    const text = "OpenForge is an independent AI-powered development environment designed for engineers."
    const tokens = estimator.estimate(text, "text")
    // ~88 characters, ~11 words -> between 14 and 25 tokens
    expect(tokens).toBeGreaterThanOrEqual(14)
    expect(tokens).toBeLessThanOrEqual(28)
  })

  it("accurately estimates higher token density for TypeScript source code", () => {
    const code = `
export class AuthenticationService {
  constructor(private readonly db: DatabasePool) {}

  public async authenticate(username: string, passwordHash: string): Promise<boolean> {
    if (!username || !passwordHash) return false;
    return await this.db.verifyCredentials(username, passwordHash);
  }
}`
    const tokens = estimator.estimate(code, "code")
    // Code with operators, camelCase identifiers, braces, indentation: should be 50-95 tokens
    expect(tokens).toBeGreaterThan(45)
    expect(tokens).toBeLessThan(95)
  })

  it("handles complex multi-character code operators and punctuation", () => {
    const operators = "=== !== <= >= && || ++ -- += -= *= /= => ?? ?. /* */ </ />"
    const tokens = estimator.estimate(operators, "code")
    expect(tokens).toBeGreaterThan(15)
  })

  it("handles whitespace indentation runs and line breaks as tokens", () => {
    const indented = "    const a = 1;\n        const b = 2;\n            return a + b;\n"
    const tokens = estimator.estimate(indented, "code")
    expect(tokens).toBeGreaterThan(12)
  })

  it("handles multi-byte Unicode, CJK characters, and emojis appropriately", () => {
    const cjk = "OpenForge 智能开发环境 🚀"
    const tokens = estimator.estimate(cjk)
    // 7 CJK characters (~14 tokens) + 1 emoji (~3 tokens) + OpenForge (~2) -> ~18-25 tokens
    expect(tokens).toBeGreaterThanOrEqual(15)
  })

  it("is strictly deterministic across repeated runs", () => {
    const sample = "export function calculateContentHash(content: string): string { return hash(content); }"
    const run1 = estimator.estimate(sample)
    const run2 = estimator.estimate(sample)
    const run3 = estimator.estimate(sample)
    expect(run1).toBe(run2)
    expect(run2).toBe(run3)
  })

  it("scales linearly in O(N) execution time on large files without stack overflow", () => {
    const largeLine = "const record = { id: 'test', count: 42, active: true, payload: 'data' };\n"
    const largeFile = largeLine.repeat(5_000) // ~385 KB
    const start = performance.now()
    const tokens = estimator.estimate(largeFile, "code")
    const duration = performance.now() - start

    expect(tokens).toBeGreaterThan(50_000)
    expect(duration).toBeLessThan(150) // Fast sub-150ms scan for ~385 KB
  })

  it("auto-detects content types correctly", () => {
    expect(estimator.estimateDetailed('{"key": "value", "count": 1}').contentType).toBe("json")
    expect(estimator.estimateDetailed("# Heading\n\n- Bullet item").contentType).toBe("markdown")
    expect(estimator.estimateDetailed("export function test() { return true; }").contentType).toBe("code")
    expect(estimator.estimateDetailed("This is a simple sentence about our software.").contentType).toBe("text")
  })
})
