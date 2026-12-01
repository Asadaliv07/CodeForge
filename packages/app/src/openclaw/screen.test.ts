import { describe, expect, test } from "bun:test"
import { preloadRoute } from "@/shell/routes/routes"

describe("OpenClaw UI route integration", () => {
  test("preloads /openclaw and /openclaw/:section routes cleanly", async () => {
    await expect(preloadRoute("/openclaw")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/permissions")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/gateway")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/agents")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/assistant")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/providers")).resolves.toBeUndefined()
    await expect(preloadRoute("/openclaw/automation")).resolves.toBeUndefined()
  })
})

