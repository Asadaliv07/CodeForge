import { describe, expect, it } from "bun:test"
import { discoverEngine } from "../../../src/local-models/runtime/discovery.js"

describe("Local Runtime Engine Discovery", () => {
  it("discovers installed llama-server on the host system", () => {
    const result = discoverEngine()

    expect(result.available).toBe(true)
    expect(result.executablePath).toBeDefined()
    expect(result.executablePath).toContain("llama-server")
    expect(result.version).toBeDefined()
    expect(result.backend).toBeDefined()
    expect(result.diagnostic).toContain("Engine verified")
  })

  it("handles custom path verification correctly", () => {
    const validCustom = discoverEngine({ customPath: "/opt/homebrew/bin/llama-server" })
    expect(validCustom.available).toBe(true)

    const invalidCustom = discoverEngine({ customPath: "/invalid/path/to/llama-server" })
    expect(invalidCustom.available).toBe(false)
    expect(invalidCustom.diagnostic).toContain("Inference engine binary ('llama-server') not found")
  })
})
