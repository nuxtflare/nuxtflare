import { describe, it, expect, afterEach } from "vite-plus/test"

import { testCommand } from "../src/cli/commands/test"
import { getCloudflareEnv } from "../src/runtime/bindings"
import {
  createEdgeTestContext,
  createMockD1Database,
  createMockKVNamespace,
  createMockR2Bucket,
} from "../src/runtime/test-utils"

describe("Automated Cloudflare Edge Test Harness & Mock Factory", () => {
  describe("createMockD1Database", () => {
    it("handles prepare, bind, run, first, and all", async () => {
      const db = createMockD1Database()
      const stmt = db.prepare("SELECT * FROM users WHERE id = ?").bind(42)

      const first = await stmt.first()
      expect(first).toBeNull()

      const all = await stmt.all()
      expect(all.success).toBe(true)
      expect(all.results).toEqual([])

      const run = await stmt.run()
      expect(run.success).toBe(true)
      expect(run.meta.changes).toBe(1)

      expect(db._queries).toContain("SELECT * FROM users WHERE id = ?")
    })

    it("handles batch and exec statements", async () => {
      const db = createMockD1Database()
      const stmt1 = db.prepare("INSERT INTO logs (msg) VALUES (?)").bind("hello")
      const stmt2 = db.prepare("INSERT INTO logs (msg) VALUES (?)").bind("world")

      const batchResults = await db.batch([stmt1, stmt2])
      expect(batchResults.length).toBe(2)

      const execResult = await db.exec("CREATE TABLE logs (id INT, msg TEXT);")
      expect(execResult.count).toBe(1)
    })
  })

  describe("createMockKVNamespace", () => {
    it("puts, gets, and deletes items with TTL support", async () => {
      const kv = createMockKVNamespace()

      await kv.put("session:123", { userId: "usr_alice" })
      const textVal = await kv.get("session:123")
      expect(typeof textVal).toBe("string")

      const jsonVal = await kv.get("session:123", "json")
      expect(jsonVal).toEqual({ userId: "usr_alice" })

      const meta = await kv.getWithMetadata("session:123")
      expect(meta.value).toBe(textVal)

      const list = await kv.list({ prefix: "session:" })
      expect(list.keys.length).toBe(1)
      expect(list.keys[0].name).toBe("session:123")

      await kv.delete("session:123")
      expect(await kv.get("session:123")).toBeNull()
    })
  })

  describe("createMockR2Bucket", () => {
    it("puts, gets, and lists binary objects", async () => {
      const r2 = createMockR2Bucket()
      const data = new TextEncoder().encode("Hello Cloudflare Edge")

      const putRes = await r2.put("files/hello.txt", data, {
        httpMetadata: { contentType: "text/plain" },
      })
      expect(putRes.key).toBe("files/hello.txt")
      expect(putRes.size).toBe(data.byteLength)

      const obj = await r2.get("files/hello.txt")
      expect(obj).toBeDefined()
      expect(await obj.text()).toBe("Hello Cloudflare Edge")

      const list = await r2.list({ prefix: "files/" })
      expect(list.objects.length).toBe(1)

      await r2.delete("files/hello.txt")
      expect(await r2.get("files/hello.txt")).toBeNull()
    })
  })

  describe("createEdgeTestContext", () => {
    let edge: ReturnType<typeof createEdgeTestContext>

    afterEach(() => {
      edge?.cleanup()
    })

    it("mounts simulated Cloudflare environment onto getCloudflareEnv()", async () => {
      edge = createEdgeTestContext()
      const env = getCloudflareEnv()

      expect(env.DB).toBeDefined()
      expect(env.KV).toBeDefined()
      expect(env.BLOB).toBeDefined()
      expect(env.AI).toBeDefined()

      await env.KV.put("edge:key", "edge:val")
      expect(await env.KV.get("edge:key")).toBe("edge:val")
    })

    it("generates mock RequestEvents with simulated Cloudflare environment", async () => {
      edge = createEdgeTestContext()
      const mockEvent = edge.createMockEvent({
        url: "http://localhost/api/test",
        method: "POST",
        body: { greeting: "hello edge" },
      })

      expect(mockEvent.context.cloudflare.env).toBe(edge.env)
      expect(await mockEvent.readBody()).toEqual({ greeting: "hello edge" })
    })
  })

  describe("CLI nf test command meta", () => {
    it("registers nf test with correct options and description", () => {
      const meta = testCommand.meta as any
      const args = testCommand.args as any
      expect(meta?.name).toBe("test")
      expect(meta?.description).toContain("simulated Cloudflare edge")
      expect(args?.edge).toBeDefined()
    })
  })
})
