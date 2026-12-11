import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

import { revalidate, revalidatePath, useEdgeCache } from "../src/runtime/cache"
import {
  parseDurationSeconds,
  defineCachedFunction,
  rememberCache,
  setCacheItem,
  getCacheItem,
  hasCacheItem,
  removeCacheItem,
  purgeCache,
  purgeCacheTag,
} from "../src/runtime/server/utils/cache"

// Mock nitro/storage in-memory store
const memoryStore = new Map<string, any>()
vi.mock("nitro/storage", () => ({
  useStorage: vi.fn(() => ({
    getItem: vi.fn(async (key: string) => memoryStore.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: any) => {
      memoryStore.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      memoryStore.delete(key)
    }),
    hasItem: vi.fn(async (key: string) => memoryStore.has(key)),
    getKeys: vi.fn(async () => Array.from(memoryStore.keys())),
    clear: vi.fn(async () => {
      memoryStore.clear()
    }),
  })),
}))

describe("Multi-Region Edge Cache & SWR Optimization", () => {
  beforeEach(async () => {
    memoryStore.clear()
    await purgeCache()
    vi.clearAllMocks()
  })

  it("parseDurationSeconds correctly converts human durations to seconds", () => {
    expect(parseDurationSeconds(60)).toBe(60)
    expect(parseDurationSeconds("30s")).toBe(30)
    expect(parseDurationSeconds("15m")).toBe(900)
    expect(parseDurationSeconds("2h")).toBe(7200)
    expect(parseDurationSeconds("1d")).toBe(86400)
    expect(parseDurationSeconds("1w")).toBe(604800)
  })

  it("rememberCache caches items and returns cached value on subsequent calls", async () => {
    const fetcher = vi.fn().mockResolvedValue({ id: 1, name: "Alpha" })

    const res1 = await rememberCache("test:item", "1m", fetcher)
    expect(res1).toEqual({ id: 1, name: "Alpha" })
    expect(fetcher).toHaveBeenCalledTimes(1)

    // Second call before expiry should return cached item without calling fetcher
    const res2 = await rememberCache("test:item", "1m", fetcher)
    expect(res2).toEqual({ id: 1, name: "Alpha" })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("rememberCache factory pattern works like defineCachedFunction", async () => {
    let callCount = 0
    const fetchStats = vi.fn().mockImplementation(async () => {
      callCount++
      return { totalUsers: 42, calls: callCount }
    })

    const getStats = rememberCache(fetchStats, {
      key: "dashboard:stats",
      maxAge: 60 * 5,
    })

    const r1 = await getStats()
    expect(r1).toEqual({ totalUsers: 42, calls: 1 })
    expect(fetchStats).toHaveBeenCalledTimes(1)

    // Second call uses cached result
    const r2 = await getStats()
    expect(r2).toEqual({ totalUsers: 42, calls: 1 })
    expect(fetchStats).toHaveBeenCalledTimes(1)
  })

  it("defineCachedFunction factory pattern works like Nitro standard", async () => {
    let callCount = 0
    const fetchStats = vi.fn().mockImplementation(async () => {
      callCount++
      return { totalUsers: 42, calls: callCount }
    })

    const getStats = defineCachedFunction(fetchStats, {
      key: "dashboard:stats",
      maxAge: 60 * 5,
    })

    const r1 = await getStats()
    expect(r1).toEqual({ totalUsers: 42, calls: 1 })
    expect(fetchStats).toHaveBeenCalledTimes(1)

    // Second call uses cached result
    const r2 = await getStats()
    expect(r2).toEqual({ totalUsers: 42, calls: 1 })
    expect(fetchStats).toHaveBeenCalledTimes(1)
  })

  it("rememberCache supports inline execution with (key, options, fetcher) and (key, fetcher, options)", async () => {
    const fetchA = vi.fn().mockResolvedValue("Result A")
    const fetchB = vi.fn().mockResolvedValue("Result B")

    // Inline style 1: key, options, fetcher
    const resA1 = await rememberCache("inline:a", { maxAge: "5m" }, fetchA)
    expect(resA1).toBe("Result A")
    expect(fetchA).toHaveBeenCalledTimes(1)

    const resA2 = await rememberCache("inline:a", { maxAge: "5m" }, fetchA)
    expect(resA2).toBe("Result A")
    expect(fetchA).toHaveBeenCalledTimes(1)

    // Inline style 2: key, fetcher, options
    const resB1 = await rememberCache("inline:b", fetchB, { maxAge: "5m" })
    expect(resB1).toBe("Result B")
    expect(fetchB).toHaveBeenCalledTimes(1)

    const resB2 = await rememberCache("inline:b", fetchB, { maxAge: "5m" })
    expect(resB2).toBe("Result B")
    expect(fetchB).toHaveBeenCalledTimes(1)
  })

  it("rememberCache supports directly awaiting fetcher-first pattern", async () => {
    const fetchFn = vi.fn().mockResolvedValue({ status: "ok" })

    const res = await rememberCache(fetchFn, { key: "await:test", maxAge: "5m" })
    expect(res).toEqual({ status: "ok" })
    expect(fetchFn).toHaveBeenCalledTimes(1)

    // Second call returns cached value
    const resCached = await rememberCache(fetchFn, { key: "await:test", maxAge: "5m" })
    expect(resCached).toEqual({ status: "ok" })
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it("rememberCache factory handles arguments with getKey and dynamic tags", async () => {
    const fetchUser = vi.fn().mockImplementation(async (id: number) => ({
      id,
      name: `User-${id}`,
    }))

    const getUser = rememberCache(fetchUser, {
      name: "user",
      getKey: (id: number) => `id:${id}`,
      maxAge: "10m",
      tags: (id: number) => ["users", `user:${id}`],
    })

    const u1 = await getUser(1)
    expect(u1).toEqual({ id: 1, name: "User-1" })
    expect(fetchUser).toHaveBeenCalledTimes(1)

    // Cached call for id 1
    const u1Cached = await getUser(1)
    expect(u1Cached).toEqual({ id: 1, name: "User-1" })
    expect(fetchUser).toHaveBeenCalledTimes(1)

    // Different argument produces separate cache entry
    const u2 = await getUser(2)
    expect(u2).toEqual({ id: 2, name: "User-2" })
    expect(fetchUser).toHaveBeenCalledTimes(2)

    // Invalidate user 1 via tag
    await purgeCacheTag("user:1")
    expect(await getCacheItem("user:id:1")).toBeNull()
    expect(await getCacheItem("user:id:2")).not.toBeNull()
  })

  it("rememberCache serves stale content during SWR window and triggers background revalidation", async () => {
    let callCount = 0
    const fetcher = vi.fn().mockImplementation(async () => {
      callCount++
      return { count: callCount }
    })

    // Initial populate with 10ms TTL and 5000ms SWR window
    const first = await rememberCache("swr:item", { ttl: 0.01, swr: 5 }, fetcher)
    expect(first).toEqual({ count: 1 })
    expect(fetcher).toHaveBeenCalledTimes(1)

    // Wait 20ms so TTL expires but within SWR window
    await new Promise((r) => setTimeout(r, 20))

    // Second call should return stale value immediately while revalidating
    const stale = await rememberCache("swr:item", { ttl: 0.01, swr: 5 }, fetcher)
    expect(stale).toEqual({ count: 1 }) // Serves stale immediately

    // Wait a brief moment for background promise to finish updating cache
    await new Promise((r) => setTimeout(r, 30))

    // Third call retrieves the revalidated value
    const fresh = await getCacheItem("swr:item")
    expect(fresh).toEqual({ count: 2 })
  })

  it("purgeCacheTag purges all keys tagged with a semantic tag", async () => {
    await setCacheItem(
      "post:1",
      { title: "Post 1" },
      { ttl: "1h", tags: ["posts", "author:alice"] },
    )
    await setCacheItem("post:2", { title: "Post 2" }, { ttl: "1h", tags: ["posts", "author:bob"] })
    await setCacheItem(
      "profile:alice",
      { name: "Alice" },
      { ttl: "1h", tags: ["users", "author:alice"] },
    )

    expect(await hasCacheItem("post:1")).toBe(true)
    expect(await hasCacheItem("post:2")).toBe(true)
    expect(await hasCacheItem("profile:alice")).toBe(true)

    // Invalidate all entries tagged with "author:alice"
    const purged = await purgeCacheTag("author:alice")
    expect(purged).toContain("post:1")
    expect(purged).toContain("profile:alice")

    expect(await getCacheItem("post:1")).toBeNull()
    expect(await getCacheItem("profile:alice")).toBeNull()
    // post:2 should remain untouched
    expect(await getCacheItem("post:2")).toEqual({ title: "Post 2" })
  })

  it("purgeCache supports key deletion, pattern matching and complete clear", async () => {
    await setCacheItem("users:1", "User 1")
    await setCacheItem("users:2", "User 2")
    await setCacheItem("settings", "Site Settings")

    // Specific key
    await removeCacheItem("settings")
    expect(await hasCacheItem("settings")).toBe(false)

    // Wildcard purge
    const purgedUsers = await purgeCache("users:*")
    expect(purgedUsers).toContain("users:1")
    expect(purgedUsers).toContain("users:2")
    expect(await hasCacheItem("users:1")).toBe(false)
  })

  describe("revalidate / revalidatePath (Void Cloud Parity)", () => {
    it("revalidates relative path and absolute URLs", async () => {
      const res = await revalidate("/api/products")
      expect(res.success).toBe(true)
      expect(res.purged).toEqual(["/api/products"])

      const resMultiple = await revalidatePath(["/blog/post-1", "https://example.com/about"])
      expect(resMultiple.success).toBe(true)
      expect(resMultiple.purged).toEqual(["/blog/post-1", "https://example.com/about"])
    })

    it("interacts with useEdgeCache when Cloudflare caches global is available", async () => {
      const deletedUrls: string[] = []
      ;(globalThis as any).caches = {
        default: {
          delete: vi.fn(async (req: Request) => {
            deletedUrls.push(req.url)
            return true
          }),
          match: vi.fn(),
          put: vi.fn(),
        },
      }

      try {
        const edgeCache = useEdgeCache()
        expect(edgeCache).toBeDefined()

        await revalidate("/docs/storage", { req: { url: "https://my-app.com/api/revalidate" } })
        expect(deletedUrls).toContain("https://my-app.com/docs/storage")
      } finally {
        delete (globalThis as any).caches
      }
    })
  })
})
