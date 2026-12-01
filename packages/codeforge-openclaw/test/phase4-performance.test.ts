import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { CodeForgeOpenClawBridge, resolveDefaultUpstreamRoot } from "../src/index.js"

describe("Phase 4 Performance & Stability Measurements", () => {
  test("measures Gateway startup, concurrent RPC latency, restart time, and memory stability", async () => {
    const tempStateDir = mkdtempSync(join(tmpdir(), "openclaw-p4-perf-"))
    const port = 19500 + Math.floor(Math.random() * 200)
    const bridge = new CodeForgeOpenClawBridge({
      upstreamRoot: resolveDefaultUpstreamRoot(),
      port,
      bind: "loopback",
      autoRestart: false,
      stateDir: tempStateDir,
    })

    try {
      const startBegin = performance.now()
      const status = await bridge.gateway.start()
      const startupMs = Math.round(performance.now() - startBegin)
      expect(status.state).toBe("running")
      expect(status.connected).toBe(true)

      // 10 concurrent RPC calls
      const rpcBegin = performance.now()
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          i % 2 === 0 ? bridge.agents.listAgents() : bridge.channels.listChannels(),
        ),
      )
      const concurrentRpcMs = Math.round(performance.now() - rpcBegin)
      expect(results.length).toBe(10)

      // Gateway restart latency
      const restartBegin = performance.now()
      const restarted = await bridge.gateway.restart()
      const restartMs = Math.round(performance.now() - restartBegin)
      expect(restarted.state).toBe("running")
      expect(restarted.connected).toBe(true)

      const rssMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
      console.log(
        `[PHASE4_PERF] startupMs=${startupMs} concurrent10RpcMs=${concurrentRpcMs} restartMs=${restartMs} hostRssMb=${rssMb}`,
      )
    } finally {
      await bridge.gateway.stop()
      rmSync(tempStateDir, { recursive: true, force: true })
    }
  }, 45_000)
})

