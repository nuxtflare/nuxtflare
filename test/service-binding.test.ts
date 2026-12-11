import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

// Mock virtual schema modules
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { useServiceBinding, getServiceBinding } from "../src/runtime/service"
import { createEdgeTestContext } from "../src/runtime/test-utils"

interface UserMicroservice {
  getUser(id: string): Promise<{ id: string; name: string }>
  calculateTotal(items: number[]): Promise<number>
}

describe("Worker-to-Worker Service Bindings (useServiceBinding)", () => {
  let edge: ReturnType<typeof createEdgeTestContext>

  beforeEach(() => {
    edge = createEdgeTestContext()
  })

  afterEach(() => {
    edge.cleanup()
  })

  describe("Binding resolution & error handling", () => {
    it("throws descriptive error when service binding is not configured", () => {
      expect(() => getServiceBinding("NON_EXISTENT_SERVICE")).toThrowError(
        /Cloudflare Service Binding "NON_EXISTENT_SERVICE"/,
      )
    })

    it("retrieves configured raw fetcher binding", () => {
      edge.createServiceBinding("AUTH_SERVICE")
      const raw = getServiceBinding("AUTH_SERVICE")
      expect(raw).toBeDefined()
      expect(typeof raw.fetch).toBe("function")
    })
  })

  describe("HTTP Request Helpers", () => {
    it("makes typed GET request with query params", async () => {
      edge.createServiceBinding("BILLING_SVC", async (req) => {
        const url = new URL(req.url)
        expect(req.method).toBe("GET")
        expect(url.pathname).toBe("/api/invoices")
        expect(url.searchParams.get("status")).toBe("paid")

        return new Response(JSON.stringify({ invoices: [{ id: 1, amount: 50 }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      })

      const client = useServiceBinding("BILLING_SVC")
      const res = await client.get("/api/invoices", { status: "paid" })
      expect(res).toEqual({ invoices: [{ id: 1, amount: 50 }] })
    })

    it("makes typed POST request with body", async () => {
      edge.createServiceBinding("NOTIFY_SVC", async (req) => {
        expect(req.method).toBe("POST")
        expect(req.headers.get("Content-Type")).toBe("application/json")
        const body = await req.json()
        expect(body).toEqual({ recipient: "user@example.com", template: "welcome" })

        return new Response(JSON.stringify({ sent: true, messageId: "msg_123" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      })

      const client = useServiceBinding("NOTIFY_SVC")
      const res = await client.post("/send", {
        recipient: "user@example.com",
        template: "welcome",
      })
      expect(res).toEqual({ sent: true, messageId: "msg_123" })
    })

    it("supports PUT, PATCH, DELETE shortcuts", async () => {
      const methodsUsed: string[] = []
      edge.createServiceBinding("CRUD_SVC", async (req) => {
        methodsUsed.push(req.method)
        return new Response(JSON.stringify({ success: true, method: req.method }), {
          headers: { "Content-Type": "application/json" },
        })
      })

      const client = useServiceBinding("CRUD_SVC")
      await client.put("/items/1", { name: "updated" })
      await client.patch("/items/1", { status: "active" })
      await client.delete("/items/1")

      expect(methodsUsed).toEqual(["PUT", "PATCH", "DELETE"])
    })

    it("handles error response statuses gracefully", async () => {
      edge.createServiceBinding("ERR_SVC", async () => {
        return new Response(JSON.stringify({ error: "Unauthorized access" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      })

      const client = useServiceBinding("ERR_SVC")
      await expect(client.get("/protected")).rejects.toThrow("Unauthorized access")
    })
  })

  describe("Workers RPC Interface (Zero-HTTP Overhead)", () => {
    it("invokes direct RPC methods exposed on the binding", async () => {
      edge.createServiceBinding("USERS_SVC", {
        getUser: async (id: string) => ({ id, name: "Alice Developer" }),
        calculateTotal: async (items: number[]) => items.reduce((acc, n) => acc + n, 0),
      })

      const client = useServiceBinding<UserMicroservice>("USERS_SVC")

      // Direct RPC call without HTTP overhead
      const user = await client.rpc.getUser("u_99")
      expect(user).toEqual({ id: "u_99", name: "Alice Developer" })

      const sum = await client.rpc.calculateTotal([10, 20, 30])
      expect(sum).toBe(60)
    })

    it("dispatches RPC via internal endpoint when method not on binding object directly", async () => {
      edge.createServiceBinding("REMOTE_SVC", async (req) => {
        const url = new URL(req.url)
        expect(url.pathname).toBe("/__rpc/computeScore")
        const payload = await req.json()
        expect(payload.args).toEqual(["test-data", 42])

        return new Response(JSON.stringify({ result: 99.5 }), {
          headers: { "Content-Type": "application/json" },
        })
      })

      const client = useServiceBinding<{ computeScore: (a: string, b: number) => Promise<number> }>(
        "REMOTE_SVC",
      )
      const score = await client.rpc.computeScore("test-data", 42)
      expect(score).toBe(99.5)
    })
  })
})
