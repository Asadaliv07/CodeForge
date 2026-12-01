import { describe, expect, test } from "bun:test"
import { CodeForgeOpenClawBridge, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Failure Scenarios & Dual-Engine Isolation", () => {
  test("reports clean error when Gateway is stopped/unavailable", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19995,
      autoRestart: false,
    })
    expect(bridge.gateway.getStatus().state).toBe("stopped")
    await expect(bridge.agents.listAgents()).rejects.toThrow(/not running/i)
    await expect(bridge.channels.listChannels()).rejects.toThrow(/not running/i)
  })

  test("handles missing CodeForge executor gracefully without crashing OpenClaw bridge", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19996,
      autoRestart: false,
    })
    const res = await bridge.unified.delegateCodingTask({
      requestId: "req-missing-exec",
      openclawSessionKey: "telegram:99:main",
      openclawAgentId: "main",
      workspaceDir: "/tmp/nonexistent",
      prompt: "Run task",
    })
    expect(res.status).toBe("failed")
    expect(res.error).toContain("unavailable")
  })

  test("supports cancellation of active Unified Mode coding delegation", async () => {
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port: 19997,
      autoRestart: false,
    })
    bridge.unified.registerCodingExecutor(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("Delegation aborted")))
        }),
    )

    const promise = bridge.unified.delegateCodingTask({
      requestId: "req-cancel-1",
      openclawSessionKey: "discord:77:main",
      openclawAgentId: "main",
      workspaceDir: "/tmp/repo",
      prompt: "Long task",
    })

    setTimeout(() => {
      expect(bridge.unified.cancelDelegation("req-cancel-1")).toBe(true)
    }, 20)

    const res = await promise
    expect(res.status).toBe("cancelled")
  })
})
