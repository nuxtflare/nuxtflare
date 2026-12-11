import { describe, it, expect, beforeEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import { createKV } from "../src/runtime/kv"
import { createMockKVNamespace } from "../src/runtime/test-utils"

describe("NuxtFlare KV & kv.map (Void Parity)", () => {
  let mockKV: ReturnType<typeof createMockKVNamespace>
  let kv: ReturnType<typeof createKV>

  beforeEach(() => {
    mockKV = createMockKVNamespace()
    setCloudflareEnv({ KV: mockKV })
    kv = createKV()
  })

  describe("Core KV Operations", () => {
    it("sets and gets JSON values with auto-serialization", async () => {
      await kv.set("user:1", { name: "Alice", age: 30 })
      const user = await kv.get<{ name: string; age: number }>("user:1")
      expect(user).toEqual({ name: "Alice", age: 30 })
    })

    it("supports put() as an alias to set() (Void parity)", async () => {
      await kv.put("user:2", { name: "Bob" }, { ttl: 3600 })
      const user = await kv.get<{ name: string }>("user:2")
      expect(user).toEqual({ name: "Bob" })
    })

    it("checks key existence with has()", async () => {
      await kv.set("flag:active", true)
      expect(await kv.has("flag:active")).toBe(true)
      expect(await kv.has("flag:nonexistent")).toBe(false)
    })

    it("deletes keys with delete() and del()", async () => {
      await kv.set("temp:1", "value1")
      await kv.set("temp:2", "value2")

      expect(await kv.delete("temp:1")).toBe(true)
      expect(await kv.get("temp:1")).toBeNull()

      expect(await kv.del("temp:2")).toBe(true)
      expect(await kv.get("temp:2")).toBeNull()
    })

    it("lists all keys matching prefix with auto-pagination", async () => {
      await kv.set("item:a", 1)
      await kv.set("item:b", 2)
      await kv.set("other:c", 3)

      const keys = await kv.keys("item:")
      expect(keys).toEqual(["item:a", "item:b"])
    })

    it("bulk deletes keys with clear()", async () => {
      await kv.set("cache:1", "a")
      await kv.set("cache:2", "b")
      await kv.set("preserve:1", "c")

      await kv.clear("cache:")
      expect(await kv.get("cache:1")).toBeNull()
      expect(await kv.get("cache:2")).toBeNull()
      expect(await kv.get("preserve:1")).toBe("c")
    })

    it("retrieves value and metadata with getWithMetadata()", async () => {
      await kv.set("doc:1", { title: "Report" }, { metadata: { author: "Admin" } })
      const res = await kv.getWithMetadata<{ title: string }, { author: string }>("doc:1")
      expect(res.value).toEqual({ title: "Report" })
      expect(res.metadata).toEqual({ author: "Admin" })
    })
  })

  describe("kv.map (Typed Scoped Sub-Collections)", () => {
    interface Session {
      userId: string
      token: string
      role: string
    }

    it("normalizes namespace prefix and stores keys with prefix", async () => {
      const sessions = kv.map<Session>("sessions")
      expect(sessions.prefix).toBe("sessions:")

      await sessions.put("abc", { userId: "u1", token: "tok1", role: "admin" }, { ttl: 3600 })

      // Underlying KV key should be "sessions:abc"
      const rawUser = await kv.get<Session>("sessions:abc")
      expect(rawUser).toEqual({ userId: "u1", token: "tok1", role: "admin" })
    })

    it("preserves trailing colon if already provided", () => {
      const tokens = kv.map("tokens:")
      expect(tokens.prefix).toBe("tokens:")
    })

    it("retrieves values transparently with get()", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("xyz", { userId: "u2", token: "tok2", role: "user" })

      const session = await sessions.get("xyz")
      expect(session).toEqual({ userId: "u2", token: "tok2", role: "user" })

      const missing = await sessions.get("not_found")
      expect(missing).toBeNull()
    })

    it("checks scoped key existence with has()", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("active", { userId: "u3", token: "t3", role: "user" })

      expect(await sessions.has("active")).toBe(true)
      expect(await sessions.has("inactive")).toBe(false)
    })

    it("lists keys with prefix automatically stripped", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("s1", { userId: "1", token: "a", role: "u" })
      await sessions.set("s2", { userId: "2", token: "b", role: "u" })
      await kv.set("other:key", "ignore")

      const keys = await sessions.keys()
      expect(keys.sort()).toEqual(["s1", "s2"])
    })

    it("paginated list() returns keys with prefix stripped", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("p1", { userId: "1", token: "a", role: "u" })
      await sessions.set("p2", { userId: "2", token: "b", role: "u" })

      const page = await sessions.list({ limit: 10 })
      const names = page.keys.map((k) => k.name)
      expect(names.sort()).toEqual(["p1", "p2"])
    })

    it("deletes single scoped key with delete() and del()", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("del1", { userId: "1", token: "a", role: "u" })
      await sessions.set("del2", { userId: "2", token: "b", role: "u" })

      expect(await sessions.delete("del1")).toBe(true)
      expect(await sessions.get("del1")).toBeNull()

      expect(await sessions.del("del2")).toBe(true)
      expect(await sessions.get("del2")).toBeNull()
    })

    it("clears all keys in map namespace without touching outside keys", async () => {
      const sessions = kv.map<Session>("sessions")
      await sessions.set("s1", { userId: "1", token: "a", role: "u" })
      await sessions.set("s2", { userId: "2", token: "b", role: "u" })
      await kv.set("global:key", "untouched")

      await sessions.clear()

      expect(await sessions.get("s1")).toBeNull()
      expect(await sessions.get("s2")).toBeNull()
      expect(await kv.get("global:key")).toBe("untouched")
    })

    it("retrieves value with metadata via map.getWithMetadata()", async () => {
      const docs = kv.map<{ text: string }>("docs")
      await docs.set("page1", { text: "hello" }, { metadata: { version: 2 } })

      const res = await docs.getWithMetadata<{ version: number }>("page1")
      expect(res.value).toEqual({ text: "hello" })
      expect(res.metadata).toEqual({ version: 2 })
    })
  })
})
