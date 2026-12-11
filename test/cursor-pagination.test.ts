import { describe, expect, it } from "vite-plus/test"

import { resolveProjectName } from "../src/dev/wrangler"
import { buildCursorPage, decodeCursor, encodeCursor, paginateCursor } from "../src/runtime/db"

describe("cursor pagination helpers", () => {
  it("encodes and decodes object and string cursors safely", () => {
    const encodedObj = encodeCursor({ createdAt: 1700000000, id: "row_123" })
    expect(encodedObj).not.toContain("+")
    expect(encodedObj).not.toContain("/")
    expect(encodedObj).not.toContain("=")
    expect(decodeCursor(encodedObj)).toEqual({ createdAt: 1700000000, id: "row_123" })

    const encodedStr = encodeCursor("item-42")
    expect(decodeCursor<string>(encodedStr)).toBe("item-42")
    expect(decodeCursor("!!!invalid!!!")).toBeNull()
  })

  it("buildCursorPage detects hasMore and trims the lookahead row", () => {
    const rows = [{ id: "1" }, { id: "2" }, { id: "3" }]
    const page = buildCursorPage(rows, 2, (r) => r.id)
    expect(page.items).toEqual([{ id: "1" }, { id: "2" }])
    expect(page.hasMore).toBe(true)
    expect(page.nextCursor).toBe("2")

    const lastPage = buildCursorPage([{ id: "3" }], 2, (r) => r.id)
    expect(lastPage.items).toEqual([{ id: "3" }])
    expect(lastPage.hasMore).toBe(false)
    expect(lastPage.nextCursor).toBeNull()
  })

  it("paginateCursor clamps limit and passes fetchLimit = limit + 1", async () => {
    const dataset = Array.from({ length: 5 }, (_, i) => ({ id: `id_${i + 1}` }))

    const page1 = await paginateCursor(
      async ({ limit, fetchLimit, cursor }) => {
        expect(limit).toBe(2)
        expect(fetchLimit).toBe(3)
        expect(cursor).toBeNull()
        return dataset.slice(0, fetchLimit)
      },
      { limit: 2, getCursor: (r) => r.id },
    )
    expect(page1.items.map((i) => i.id)).toEqual(["id_1", "id_2"])
    expect(page1.hasMore).toBe(true)
    expect(page1.nextCursor).toBe("id_2")

    const clamped = await paginateCursor(
      async ({ limit, fetchLimit }) => {
        expect(limit).toBe(5)
        expect(fetchLimit).toBe(6)
        return []
      },
      { limit: 999, maxLimit: 5, getCursor: (r: { id: string }) => r.id },
    )
    expect(clamped.hasMore).toBe(false)
    expect(clamped.nextCursor).toBeNull()
  })
})

describe("resolveProjectName", () => {
  it("prefers options over nuxt.options.flare and sanitizes name", () => {
    const nuxt = {
      options: {
        rootDir: "F:\\nonexistent-dir",
        flare: { workerName: "From_NuxtFlare_Config" },
        site: { name: "Site Name" },
      },
    } as any

    expect(resolveProjectName(nuxt)).toBe("from-nuxtflare-config")
    expect(resolveProjectName(nuxt, { workerName: "@Scope/My_App!" } as any)).toBe("scope-my-app")
  })
})
