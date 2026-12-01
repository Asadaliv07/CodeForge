import { describe, expect, it } from "bun:test"
import { ManagedInferenceProcess } from "../../../src/local-models/runtime/process.js"
import { redactSecret } from "../../../src/local-models/runtime/config.js"

describe("Managed Subprocess Supervision & Isolation", () => {
  const dummyConfig = {
    modelPath: "/models/test-model.gguf",
    modelId: "test-model-1",
    port: 52419,
    apiKey: "secret-token-abcdef1234567890",
    contextLength: 4096,
    gpuLayers: 999,
    threads: 8,
    flashAttention: true,
    idleTimeoutMinutes: 10,
  }

  it("constructs structured CLI arguments without shell interpolation", () => {
    const proc = new ManagedInferenceProcess("/usr/local/bin/llama-server", dummyConfig)
    const args = proc.buildArgs()

    expect(args).toContain("-m")
    expect(args).toContain("/models/test-model.gguf")
    expect(args).toContain("--host")
    expect(args).toContain("127.0.0.1")
    expect(args).toContain("--port")
    expect(args).toContain("52419")
    expect(args).toContain("--api-key")
    expect(args).toContain("secret-token-abcdef1234567890")
    expect(args).toContain("-c")
    expect(args).toContain("4096")
    expect(args).toContain("-ngl")
    expect(args).toContain("999")
    expect(args).toContain("-t")
    expect(args).toContain("8")
    expect(args).toContain("--flash-attn")
  })

  it("redacts secret bearer tokens from process log output", () => {
    const rawStderr = "llama_server: listening on 127.0.0.1:52419 with api-key secret-token-abcdef1234567890 ready"
    const redacted = redactSecret(rawStderr, dummyConfig.apiKey)

    expect(redacted).not.toContain("secret-token-abcdef1234567890")
    expect(redacted).toContain("[REDACTED_TOKEN]")
    expect(redacted).toBe("llama_server: listening on 127.0.0.1:52419 with api-key [REDACTED_TOKEN] ready")
  })
})
