import { describe, expect, it } from "bun:test"
import { ServerGroup } from "@opencode/protocol/groups/server"

describe("Pairing Elimination Audit", () => {
  it("does not expose server.pair endpoint in protocol", () => {
    const endpointKeys = Object.keys(ServerGroup.endpoints)
    expect(endpointKeys.includes("server.pair")).toBe(false)
    expect(endpointKeys.includes("server.connect")).toBe(false)
  })

  it("exposes server.info endpoint for local status", () => {
    const endpointKeys = Object.keys(ServerGroup.endpoints)
    expect(endpointKeys.includes("server.info")).toBe(true)
  })
})
