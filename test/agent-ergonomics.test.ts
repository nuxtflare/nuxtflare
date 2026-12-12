import { describe, expect, it, vi } from "vite-plus/test"

import {
  blobCapability,
  browserCapability,
  checkAgentBudget,
  dbCapability,
  discordChannel,
  githubChannel,
  kvCapability,
  resolveAgentTools,
  slackChannel,
  telegramChannel,
} from "../src/runtime/server/utils/agent-capabilities"

describe("Agent API ergonomics", () => {
  it("scopes kvCapability to read vs write and enforces key prefix", async () => {
    const readCap = kvCapability({ mode: "read", prefix: "agent:" })
    expect(Object.keys(readCap.tools)).toEqual(["kv_get"])

    const kvClient = {
      get: vi.fn(async (k: string) => `val:${k}`),
      set: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
    }

    expect(await readCap.tools.kv_get!.execute({ key: "agent:memo" }, { kv: kvClient })).toBe(
      "val:agent:memo",
    )
    await expect(
      readCap.tools.kv_get!.execute({ key: "secret:token" }, { kv: kvClient }),
    ).rejects.toThrow(/outside prefix/)

    const writeCap = kvCapability({ mode: "write", prefix: "agent:" })
    expect(Object.keys(writeCap.tools)).toEqual(["kv_get", "kv_set", "kv_delete"])
    await writeCap.tools.kv_set!.execute({ key: "agent:memo", value: "hi" }, { kv: kvClient })
    expect(kvClient.set).toHaveBeenCalledWith("agent:memo", "hi", undefined)
  })

  it("scopes blobCapability and exposes db/browser capabilities", () => {
    const blobRead = blobCapability({ mode: "read", prefix: "docs/" })
    expect(Object.keys(blobRead.tools)).toEqual(["blob_list", "blob_get"])

    const blobWrite = blobCapability({ mode: "write", prefix: "docs/" })
    expect(Object.keys(blobWrite.tools)).toEqual(["blob_list", "blob_get", "blob_delete"])

    const dbCap = dbCapability({ mode: "read", tables: ["post", "comment"] })
    expect(dbCap.tools.db_tables!.execute({})).toEqual({
      mode: "read",
      tables: ["post", "comment"],
    })

    const brCap = browserCapability()
    expect(Object.keys(brCap.tools)).toEqual(["browser_screenshot"])
  })

  it("merges explicit tools and capability tools via resolveAgentTools", () => {
    const customTool = {
      name: "searchDocs",
      description: "Search docs",
      execute: () => [],
    }
    const merged = resolveAgentTools({
      tools: [customTool],
      capabilities: [kvCapability({ mode: "read" }), browserCapability()],
    })
    expect(Object.keys(merged).sort()).toEqual(["browser_screenshot", "kv_get", "searchDocs"])
  })

  it("creates typed channel adapters for bots", () => {
    expect(githubChannel({ events: ["pull_request.opened"] })).toEqual({
      provider: "github",
      events: ["pull_request.opened"],
      secretEnv: undefined,
      handler: undefined,
    })
    expect(telegramChannel().provider).toBe("telegram")
    expect(slackChannel().provider).toBe("slack")
    expect(discordChannel().provider).toBe("discord")
  })

  it("enforces agent step and token budgets", () => {
    const budget = { maxSteps: 5, maxTotalTokens: 10_000, maxOutputTokens: 2_000 }
    expect(checkAgentBudget(budget, { steps: 3, totalTokens: 5_000, outputTokens: 1_000 })).toEqual(
      { allowed: true },
    )
    expect(checkAgentBudget(budget, { steps: 6 }).allowed).toBe(false)
    expect(checkAgentBudget(budget, { totalTokens: 10_001 }).allowed).toBe(false)
    expect(checkAgentBudget(budget, { outputTokens: 2_500 }).allowed).toBe(false)
    expect(checkAgentBudget(undefined, { steps: 999 })).toEqual({ allowed: true })
  })
})
