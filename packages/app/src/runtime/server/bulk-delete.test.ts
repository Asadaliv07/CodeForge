import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData, type CreateDataInput } from "@opencode/client/solid"
import { OpenCode, type SessionInfo } from "@opencode/client/promise"
import { createDesktopData } from "./data"

function makeSession(id: string): SessionInfo {
  return {
    id,
    projectID: "project",
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1000, updated: 1000 },
    location: { directory: "/project" },
  }
}

function setup(options: {
  removeMany?: (ids: readonly string[]) => Promise<{ deletedIDs: string[]; failed: { sessionID: string; message: string }[] }>
  removeAll?: () => Promise<{ deletedIDs: string[]; total: number; failed: { sessionID: string; message: string }[] }>
}) {
  return createRoot((dispose) => {
    const api = OpenCode.make({
      baseUrl: "http://opencode.local",
      fetch: Object.assign(async () => new Response("{}"), { preconnect: () => {} }),
    })
    const events: CreateDataInput["event"] = {
      on: () => () => {},
      listen: () => () => {},
    }
    const data = createDesktopData({
      data: createData({
        api: () => api,
        directory: "/project",
        connection: { status: () => "connected" },
        event: events,
      }),
      remove: async () => {},
      removeMany: options.removeMany,
      removeAll: options.removeAll,
    })
    return { data, dispose }
  })
}

test("removeMany hides deleted sessions immediately and leaves failed ones visible", async () => {
  const ctx = setup({
    removeMany: async () => ({
      deletedIDs: ["ses_1", "ses_2"],
      failed: [{ sessionID: "ses_3", message: "db locked" }],
    }),
  })
  try {
    const sessions = [makeSession("ses_1"), makeSession("ses_2"), makeSession("ses_3")]
    sessions.forEach((s) => ctx.data.session.remember(s))

    const res = await ctx.data.session.removeMany(["ses_1", "ses_2", "ses_3"])
    expect(res.deletedIDs).toEqual(["ses_1", "ses_2"])
    expect(res.failed).toHaveLength(1)
    expect(ctx.data.session.apply(sessions).map((s) => s.id)).toEqual(["ses_3"])
    expect(ctx.data.session.get("ses_1")).toBeUndefined()
    expect(ctx.data.session.get("ses_3")?.id).toBe("ses_3")
  } finally {
    ctx.dispose()
  }
})

test("removeAll clears all sessions from desktop store", async () => {
  const ctx = setup({
    removeAll: async () => ({
      deletedIDs: ["ses_1", "ses_2"],
      total: 2,
      failed: [],
    }),
  })
  try {
    const sessions = [makeSession("ses_1"), makeSession("ses_2")]
    sessions.forEach((s) => ctx.data.session.remember(s))

    const res = await ctx.data.session.removeAll()
    expect(res.total).toBe(2)
    expect(res.deletedIDs).toEqual(["ses_1", "ses_2"])
    expect(ctx.data.session.apply(sessions)).toEqual([])
  } finally {
    ctx.dispose()
  }
})
