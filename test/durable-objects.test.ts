import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test"

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  defineDurableObject,
  useDurableObject,
  getDurableObjectNamespace,
  clearDurableObjectStore,
  registerDurableObject,
  InMemoryDurableObjectStorage,
  InMemoryDurableObjectState,
} from "../src/runtime/server/utils/durable-object"

describe("Modern Durable Objects RPC (defineDurableObject)", () => {
  beforeEach(() => {
    clearDurableObjectStore()
    setCloudflareEnv({})
  })

  afterEach(() => {
    clearDurableObjectStore()
    setCloudflareEnv({})
  })

  describe("InMemoryDurableObjectStorage", () => {
    it("handles get, put, and delete", async () => {
      const storage = new InMemoryDurableObjectStorage()

      expect(await storage.get("count")).toBeUndefined()
      await storage.put("count", 42)
      expect(await storage.get("count")).toBe(42)

      await storage.delete("count")
      expect(await storage.get("count")).toBeUndefined()
    })

    it("handles batch get, put, and delete", async () => {
      const storage = new InMemoryDurableObjectStorage()

      await storage.put({ a: 1, b: 2, c: 3 })
      const map = await storage.get<number>(["a", "b", "missing"])
      expect(map.get("a")).toBe(1)
      expect(map.get("b")).toBe(2)
      expect(map.has("missing")).toBe(false)

      const deleted = await storage.delete(["a", "b"])
      expect(deleted).toBe(2)
      expect(await storage.get("a")).toBeUndefined()
      expect(await storage.get("c")).toBe(3)
    })

    it("handles list with prefixes and limits", async () => {
      const storage = new InMemoryDurableObjectStorage()

      await storage.put({
        "user:1": { name: "Alice" },
        "user:2": { name: "Bob" },
        "user:3": { name: "Charlie" },
        "item:1": { name: "Book" },
      })

      const userList = await storage.list({ prefix: "user:" })
      expect(userList.size).toBe(3)

      const limited = await storage.list({ prefix: "user:", limit: 2 })
      expect(limited.size).toBe(2)
      expect(Array.from(limited.keys())).toEqual(["user:1", "user:2"])

      const reversed = await storage.list({ prefix: "user:", reverse: true })
      expect(Array.from(reversed.keys())).toEqual(["user:3", "user:2", "user:1"])
    })

    it("handles alarms", async () => {
      const storage = new InMemoryDurableObjectStorage()

      expect(await storage.getAlarm()).toBeNull()
      const future = Date.now() + 60000
      await storage.setAlarm(future)
      expect(await storage.getAlarm()).toBe(future)

      await storage.deleteAlarm()
      expect(await storage.getAlarm()).toBeNull()
    })

    it("handles transactions", async () => {
      const storage = new InMemoryDurableObjectStorage()
      await storage.put("balance", 100)

      const result = await storage.transaction(async (txn) => {
        const bal = (await txn.get<number>("balance")) || 0
        await txn.put("balance", bal + 50)
        return bal + 50
      })

      expect(result).toBe(150)
      expect(await storage.get("balance")).toBe(150)
    })
  })

  describe("defineDurableObject (Object-Literal Syntax)", () => {
    it("defines RPC methods with state and storage access", async () => {
      const CounterDO = defineDurableObject({
        name: "CounterDO",
        async increment(by: number = 1) {
          const current = (await this.storage.get<number>("count")) || 0
          const updated = current + by
          await this.storage.put("count", updated)
          return updated
        },
        async getCount() {
          return (await this.storage.get<number>("count")) || 0
        },
        async reset() {
          await this.storage.put("count", 0)
          return 0
        },
      })

      registerDurableObject("COUNTER", CounterDO)

      const counter = useDurableObject<{
        increment(by?: number): Promise<number>
        getCount(): Promise<number>
        reset(): Promise<number>
      }>("COUNTER", "user_1")

      expect(await counter.getCount()).toBe(0)
      expect(await counter.increment(5)).toBe(5)
      expect(await counter.increment(3)).toBe(8)
      expect(await counter.getCount()).toBe(8)
      expect(await counter.reset()).toBe(0)
      expect(await counter.getCount()).toBe(0)
    })

    it("maintains isolated state per instance ID", async () => {
      const CounterDO = defineDurableObject({
        name: "CounterDO",
        async increment(by: number = 1) {
          const current = (await this.storage.get<number>("count")) || 0
          const updated = current + by
          await this.storage.put("count", updated)
          return updated
        },
        async getCount() {
          return (await this.storage.get<number>("count")) || 0
        },
      })

      registerDurableObject("COUNTER", CounterDO)

      const user1 = useDurableObject<{
        increment(by?: number): Promise<number>
        getCount(): Promise<number>
      }>("COUNTER", "user_1")

      const user2 = useDurableObject<{
        increment(by?: number): Promise<number>
        getCount(): Promise<number>
      }>("COUNTER", "user_2")

      await user1.increment(10)
      await user2.increment(99)

      expect(await user1.getCount()).toBe(10)
      expect(await user2.getCount()).toBe(99)
    })
  })

  describe("defineDurableObject (Class-based Syntax)", () => {
    it("instantiates class-based Durable Object and exposes RPC methods", async () => {
      class BaseDocumentDO {
        constructor(
          public state: any,
          public env: any,
        ) {}

        async saveTitle(title: string) {
          await this.state.storage.put("title", title)
          return { success: true, title }
        }

        async getTitle() {
          return (await this.state.storage.get("title")) || "Untitled"
        }
      }

      const DocumentDO = defineDurableObject(BaseDocumentDO)
      registerDurableObject("DOCUMENT", DocumentDO)

      const doc = useDurableObject<{
        saveTitle(t: string): Promise<{ success: boolean; title: string }>
        getTitle(): Promise<string>
      }>("DOCUMENT", "doc_42")

      expect(await doc.getTitle()).toBe("Untitled")
      const saved = await doc.saveTitle("My Nuxt App")
      expect(saved).toEqual({ success: true, title: "My Nuxt App" })
      expect(await doc.getTitle()).toBe("My Nuxt App")
    })
  })

  describe("getDurableObjectNamespace", () => {
    it("supports getByName and idFromName", async () => {
      const KVStoreDO = defineDurableObject({
        name: "KVStoreDO",
        async setVal(k: string, v: any) {
          await this.storage.put(k, v)
          return true
        },
        async getVal(k: string) {
          return await this.storage.get(k)
        },
      })

      registerDurableObject("KV_STORE", KVStoreDO)

      const ns = getDurableObjectNamespace<{
        setVal(k: string, v: any): Promise<boolean>
        getVal(k: string): Promise<any>
      }>("KV_STORE")

      const stub1 = ns.getByName!("session_abc")
      await stub1.setVal("role", "admin")

      const id = ns.idFromName("session_abc")
      const stub2 = ns.get(id)
      expect(await stub2.getVal("role")).toBe("admin")
    })
  })

  describe("HTTP RPC Fallback (fetch)", () => {
    it("handles remote RPC invocation over HTTP fetch", async () => {
      const MathDO = defineDurableObject({
        name: "MathDO",
        async add(a: number, b: number) {
          return a + b
        },
        async multiply(a: number, b: number) {
          return a * b
        },
      })

      registerDurableObject("MATH", MathDO)

      const stub = useDurableObject("MATH", "calc")

      // Direct HTTP fetch to /__rpc/add
      const req = new Request("https://do.local/__rpc/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify([10, 25]),
      })

      const res = await stub.fetch(req)
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data).toEqual({ success: true, result: 35 })
    })

    it("returns 404 for non-existent methods", async () => {
      const EmptyDO = defineDurableObject({
        name: "EmptyDO",
      })

      registerDurableObject("EMPTY", EmptyDO)

      const stub = useDurableObject("EMPTY", "instance")
      const res = await stub.fetch(new Request("https://do.local/__rpc/nonExistent"))
      expect(res.status).toBe(404)
    })
  })

  describe("Native Cloudflare Environment Integration", () => {
    it("wraps native Cloudflare DO namespace and stub with RPC proxy", async () => {
      // Simulated native Cloudflare DO namespace
      const mockNativeStub = {
        id: { toString: () => "native_1" },
        name: "native_1",
        fetch: async (_req: Request) => new Response("Native Fetch"),
        // Native RPC method
        greet: async (name: string) => `Hello, ${name} from Native DO!`,
      }

      const mockNativeNs = {
        idFromName: (name: string) => ({ toString: () => name, name }),
        idFromString: (id: string) => ({ toString: () => id, name: id }),
        newUniqueId: () => ({ toString: () => "uid_99" }),
        get: (_id: any) => mockNativeStub,
      }

      setCloudflareEnv({
        NATIVE_DO: mockNativeNs,
      })

      const stub = useDurableObject<{
        greet(name: string): Promise<string>
      }>("NATIVE_DO", "room-alpha")

      const message = await stub.greet("Nuxt Edge")
      expect(message).toBe("Hello, Nuxt Edge from Native DO!")

      // Fetch still delegates to target.fetch
      const fetchRes = await stub.fetch("https://do.local")
      expect(await fetchRes.text()).toBe("Native Fetch")
    })
  })
})
