import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { NuxtFlareRoomDO } from "../src/runtime/server/durable-objects/room"
import {
  defineRoomState,
  defineRealtimeHandler,
  getRealtimeHandlersForRoom,
  broadcastToRoom,
  getRoomPresence,
  getRoomHistory,
  clearRoomHistory,
  disconnectRoomUser,
  getRoomState,
  setRoomState,
  patchRoomState,
  assertSafeRoomName,
} from "../src/runtime/server/utils/realtime"

describe("Realtime Server Utilities & DO Hardening", () => {
  describe("defineRoomState", () => {
    it("creates a type-safe room state schema definition", () => {
      interface ChatState {
        topic: string
        locked: boolean
      }

      const schema = defineRoomState<ChatState>({
        name: "chat",
        initialState: { topic: "general", locked: false },
        validator: (s): s is ChatState =>
          typeof (s as any)?.topic === "string" && typeof (s as any)?.locked === "boolean",
      })

      expect(schema.name).toBe("chat")
      expect(schema.initialState).toEqual({ topic: "general", locked: false })
      expect(schema.validator?.({ topic: "announcements", locked: true })).toBe(true)
      expect(schema.validator?.({ topic: 123 })).toBe(false)
    })
  })

  describe("defineRealtimeHandler & getRealtimeHandlersForRoom", () => {
    it("registers and matches wildcard room patterns", () => {
      const connectFn = vi.fn()
      const messageFn = vi.fn()

      defineRealtimeHandler("chat:*", {
        connect: connectFn,
        message: messageFn,
      })

      const matchingHandlers = getRealtimeHandlersForRoom("chat:support")
      expect(matchingHandlers.length).toBeGreaterThan(0)
      expect(matchingHandlers.some((h) => h.connect === connectFn)).toBe(true)

      const nonMatchingHandlers = getRealtimeHandlersForRoom("doc:123")
      expect(nonMatchingHandlers.some((h) => h.connect === connectFn)).toBe(false)
    })

    it("matches universal wildcard pattern '*'", () => {
      const allRoomsHandler = vi.fn()
      defineRealtimeHandler("*", {
        connect: allRoomsHandler,
      })

      const handlers = getRealtimeHandlersForRoom("any-arbitrary-room-id")
      expect(handlers.some((h) => h.connect === allRoomsHandler)).toBe(true)
    })

    it("matches exact room pattern", () => {
      const lobbyHandler = vi.fn()
      defineRealtimeHandler("lobby", {
        connect: lobbyHandler,
      })

      expect(getRealtimeHandlersForRoom("lobby").some((h) => h.connect === lobbyHandler)).toBe(true)
      expect(getRealtimeHandlersForRoom("lobby:sub").some((h) => h.connect === lobbyHandler)).toBe(
        false,
      )
    })
  })

  describe("Durable Object Room Control Endpoint handling", () => {
    let mockStorage: Map<string, any>
    let mockCtx: any
    let roomDO: NuxtFlareRoomDO

    beforeEach(() => {
      mockStorage = new Map<string, any>()
      mockCtx = {
        storage: {
          get: vi.fn(async (key: string) => mockStorage.get(key)),
          put: vi.fn(async (key: string, val: any) => mockStorage.set(key, val)),
          delete: vi.fn(async (key: string) => mockStorage.delete(key)),
          setAlarm: vi.fn(async () => {}),
        },
        getWebSockets: vi.fn(() => []),
        acceptWebSocket: vi.fn(),
      }
      roomDO = new NuxtFlareRoomDO(mockCtx, { REALTIME_HISTORY_LIMIT: 5 })
    })

    it("handles /broadcast POST and records monotonic message history", async () => {
      const req = new Request("http://internal/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "chat:msg",
          payload: { text: "Hello NuxtFlare" },
          sender: "user_123",
        }),
      })

      const res = await roomDO.fetch(req)
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data).toEqual({ ok: true })

      // Check stored history
      const storedHistory = mockStorage.get("history")
      expect(storedHistory).toHaveLength(1)
      expect(storedHistory[0].event).toBe("chat:msg")
      expect(storedHistory[0].payload).toEqual({ text: "Hello NuxtFlare" })
      expect(storedHistory[0].seq).toBe(1)
    })

    it("records client WebSocket message into history exactly once (no double-record)", async () => {
      const mockWs = {
        send: vi.fn(),
        deserializeAttachment: () => ({ user: { id: "user_client", name: "Alice" } }),
      }
      mockCtx.getWebSockets = vi.fn(() => [mockWs])

      await roomDO.webSocketMessage(
        mockWs,
        JSON.stringify({
          type: "message",
          event: "chat:client_msg",
          payload: { text: "Hello from client WS" },
        }),
      )

      // Allow any microtasks from void this.recordHistory to flush
      await new Promise((resolve) => setTimeout(resolve, 10))

      const storedHistory = mockStorage.get("history")
      expect(storedHistory).toBeDefined()
      expect(storedHistory).toHaveLength(1)
      expect(storedHistory[0].event).toBe("chat:client_msg")
      expect(storedHistory[0].payload).toEqual({ text: "Hello from client WS" })
      expect(storedHistory[0].seq).toBe(1)
      expect(storedHistory[0].sender).toBe("user_client")
    })

    it("enforces custom REALTIME_HISTORY_LIMIT from env when history exceeds limit", async () => {
      const customDO = new NuxtFlareRoomDO(mockCtx, { REALTIME_HISTORY_LIMIT: 3 })
      for (let i = 1; i <= 5; i++) {
        await customDO.fetch(
          new Request("http://internal/broadcast", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              event: "chat:msg",
              payload: { index: i },
            }),
          }),
        )
      }

      const storedHistory = mockStorage.get("history")
      expect(storedHistory).toHaveLength(3)
      expect(storedHistory.map((m: any) => m.payload.index)).toEqual([3, 4, 5])
    })

    it("handles /state GET and POST with persistent storage", async () => {
      // 1. Initial state GET should be empty
      const getRes1 = await roomDO.fetch(new Request("http://internal/state"))
      expect(getRes1.status).toBe(200)
      const data1 = await getRes1.json()
      expect(data1.state).toEqual({})

      // 2. State replace POST
      const postRes = await roomDO.fetch(
        new Request("http://internal/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            state: { title: "Doc 1", version: 1 },
          }),
        }),
      )
      expect(postRes.status).toBe(200)
      const postData = await postRes.json()
      expect(postData.ok).toBe(true)
      expect(postData.state).toEqual({ title: "Doc 1", version: 1 })

      // 3. State patch POST
      const patchRes = await roomDO.fetch(
        new Request("http://internal/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            patch: { version: 2, locked: true },
          }),
        }),
      )
      expect(patchRes.status).toBe(200)
      const patchData = await patchRes.json()
      expect(patchData.state).toEqual({ title: "Doc 1", version: 2, locked: true })
      expect(mockStorage.get("room_state")).toEqual({ title: "Doc 1", version: 2, locked: true })
    })

    it("handles /history GET and DELETE", async () => {
      // Seed history in storage
      mockStorage.set("history", [
        { type: "message", id: "m1", seq: 1, event: "test", timestamp: 100 },
        { type: "message", id: "m2", seq: 2, event: "test", timestamp: 200 },
        { type: "message", id: "m3", seq: 3, event: "test", timestamp: 300 },
      ])
      mockStorage.set("last_seq", 3)

      // Query with sinceSeq
      const getRes = await roomDO.fetch(new Request("http://internal/history?sinceSeq=1"))
      expect(getRes.status).toBe(200)
      const data = await getRes.json()
      expect(data.history).toHaveLength(2)
      expect(data.history[0].id).toBe("m2")

      // Clear history
      const delRes = await roomDO.fetch(
        new Request("http://internal/history", { method: "DELETE" }),
      )
      expect(delRes.status).toBe(200)
      expect(mockStorage.has("history")).toBe(false)
    })

    it("handles /presence GET", async () => {
      const res = await roomDO.fetch(new Request("http://internal/presence"))
      expect(res.status).toBe(200)
      const data = await res.json()
      expect(data.presence).toEqual([])
      expect(data.count).toBe(0)
    })

    it("handles alarm cleanup for idle rooms", async () => {
      // Load some state and history
      mockStorage.set("room_state", { cached: true })
      await roomDO.fetch(new Request("http://internal/state"))

      // Fire alarm when no connections
      await roomDO.alarm()
      // Alarm executes cleanly
      expect(mockCtx.getWebSockets).toHaveBeenCalled()
    })

    describe("Security Hardening: Internal Secret Enforcement", () => {
      let securedDO: NuxtFlareRoomDO
      const SECRET = "super-secret-cluster-token-123"

      beforeEach(() => {
        securedDO = new NuxtFlareRoomDO(mockCtx, { REALTIME_ROOM_SECRET: SECRET })
      })

      it("rejects unauthorized /broadcast POST when REALTIME_ROOM_SECRET is set", async () => {
        // 1. Missing secret
        const noSecretReq = new Request("http://internal/broadcast", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: "ping", payload: {} }),
        })
        const res1 = await securedDO.fetch(noSecretReq)
        expect(res1.status).toBe(401)

        // 2. Invalid secret
        const wrongSecretReq = new Request("http://internal/broadcast", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-flare-room-secret": "wrong-token",
          },
          body: JSON.stringify({ event: "ping", payload: {} }),
        })
        const res2 = await securedDO.fetch(wrongSecretReq)
        expect(res2.status).toBe(401)

        // 3. Valid secret
        const validReq = new Request("http://internal/broadcast", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-flare-room-secret": SECRET,
          },
          body: JSON.stringify({ event: "ping", payload: {} }),
        })
        const res3 = await securedDO.fetch(validReq)
        expect(res3.status).toBe(200)
      })

      it("rejects unauthorized /state POST when REALTIME_ROOM_SECRET is set", async () => {
        const unauthReq = new Request("http://internal/state", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: { count: 1 } }),
        })
        const res = await securedDO.fetch(unauthReq)
        expect(res.status).toBe(401)

        const authReq = new Request("http://internal/state", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-flare-room-secret": SECRET,
          },
          body: JSON.stringify({ state: { count: 1 } }),
        })
        const resOk = await securedDO.fetch(authReq)
        expect(resOk.status).toBe(200)
      })

      it("rejects unauthorized /history DELETE and /disconnect POST when REALTIME_ROOM_SECRET is set", async () => {
        const delUnauth = await securedDO.fetch(
          new Request("http://internal/history", { method: "DELETE" }),
        )
        expect(delUnauth.status).toBe(401)

        const delAuth = await securedDO.fetch(
          new Request("http://internal/history", {
            method: "DELETE",
            headers: { "x-flare-room-secret": SECRET },
          }),
        )
        expect(delAuth.status).toBe(200)

        const dcUnauth = await securedDO.fetch(
          new Request("http://internal/disconnect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: "u1" }),
          }),
        )
        expect(dcUnauth.status).toBe(401)

        const dcAuth = await securedDO.fetch(
          new Request("http://internal/disconnect", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-flare-room-secret": SECRET,
            },
            body: JSON.stringify({ userId: "u1" }),
          }),
        )
        expect(dcAuth.status).toBe(200)
      })
    })

    describe("Security Hardening: WebSocket Presence & State Mutation", () => {
      it("closes socket with code 1009 if presence update exceeds 4KB cap", async () => {
        const mockWs = {
          send: vi.fn(),
          close: vi.fn(),
          deserializeAttachment: () => ({ user: { id: "user_1", presence: {} } }),
        }

        const largePresence = { payload: "a".repeat(5000) }
        await roomDO.webSocketMessage(
          mockWs,
          JSON.stringify({
            type: "presence:update",
            presence: largePresence,
          }),
        )

        expect(mockWs.close).toHaveBeenCalledWith(1009, "Presence payload too large")
      })

      it("enforces role-based authorization for state:patch when REALTIME_STATE_WRITE_ROLES is configured", async () => {
        const roleDO = new NuxtFlareRoomDO(mockCtx, {
          REALTIME_STATE_WRITE_ROLES: "admin,moderator",
        })

        // Viewer (unauthorized)
        const viewerWs = {
          send: vi.fn(),
          deserializeAttachment: () => ({
            user: { id: "user_viewer", metadata: { role: "viewer" } },
          }),
        }
        await roleDO.webSocketMessage(
          viewerWs,
          JSON.stringify({
            type: "state:patch",
            patch: { theme: "dark" },
          }),
        )

        expect(viewerWs.send).toHaveBeenCalledWith(expect.stringContaining('"code":"unauthorized"'))
        expect(mockStorage.get("room_state")).toBeUndefined()

        // Admin (authorized)
        const adminWs = {
          send: vi.fn(),
          deserializeAttachment: () => ({
            user: { id: "user_admin", metadata: { role: "admin" } },
          }),
        }
        await roleDO.webSocketMessage(
          adminWs,
          JSON.stringify({
            type: "state:patch",
            patch: { theme: "dark" },
          }),
        )

        expect(mockStorage.get("room_state")).toEqual({ theme: "dark" })
      })

      it("blocks anonymous users from mutating room state unless explicitly permitted", async () => {
        const defaultDO = new NuxtFlareRoomDO(mockCtx, {})

        const anonWs = {
          send: vi.fn(),
          deserializeAttachment: () => ({ user: { id: "user_anon", isAnonymous: true } }),
        }
        await defaultDO.webSocketMessage(
          anonWs,
          JSON.stringify({
            type: "state:set",
            state: { malicious: true },
          }),
        )

        expect(anonWs.send).toHaveBeenCalledWith(expect.stringContaining('"code":"unauthorized"'))
        expect(mockStorage.get("room_state")).toBeUndefined()
      })
    })
  })

  describe("Realtime server RPC stub wrappers", () => {
    let mockStub: any
    let mockEvent: any

    beforeEach(() => {
      mockStub = {
        fetch: vi.fn(async (url: string, init?: RequestInit) => {
          const parsed = new URL(url)
          if (parsed.pathname === "/broadcast") {
            return new Response(JSON.stringify({ ok: true }), { status: 200 })
          }
          if (parsed.pathname === "/presence") {
            return new Response(
              JSON.stringify({ presence: [{ id: "u1", name: "Alice", joinedAt: 1000 }] }),
              { status: 200 },
            )
          }
          if (parsed.pathname === "/state") {
            if (init?.method === "POST") {
              const body = JSON.parse(init.body as string)
              return new Response(JSON.stringify({ state: body.state || body.patch }), {
                status: 200,
              })
            }
            return new Response(JSON.stringify({ state: { status: "ready" } }), { status: 200 })
          }
          if (parsed.pathname === "/history") {
            if (init?.method === "DELETE") {
              return new Response(JSON.stringify({ ok: true, cleared: true }), { status: 200 })
            }
            return new Response(JSON.stringify({ history: [{ id: "msg_1", event: "ping" }] }), {
              status: 200,
            })
          }
          if (parsed.pathname === "/disconnect") {
            return new Response(JSON.stringify({ ok: true, disconnected: 1 }), { status: 200 })
          }
          return new Response("Not found", { status: 404 })
        }),
      }

      mockEvent = {
        context: {
          cloudflare: {
            env: {
              FLARE_ROOM_DO: {
                idFromName: vi.fn(() => "mock-do-id"),
                get: vi.fn(() => mockStub),
              },
            },
          },
        },
      }
    })

    it("broadcastToRoom sends payload to DO stub", async () => {
      const ok = await broadcastToRoom(mockEvent, "chat:1", "greeting", { text: "hi" })
      expect(ok).toBe(true)
      expect(mockStub.fetch).toHaveBeenCalledWith(
        "http://internal/broadcast",
        expect.objectContaining({ method: "POST" }),
      )
    })

    it("getRoomPresence returns users list from DO", async () => {
      const users = await getRoomPresence(mockEvent, "chat:1")
      expect(users).toHaveLength(1)
      expect(users[0].name).toBe("Alice")
    })

    it("getRoomState and setRoomState with typed schema", async () => {
      interface DocState {
        status: string
      }

      const state = await getRoomState<DocState>(mockEvent, "doc:1")
      expect(state.status).toBe("ready")

      const updated = await setRoomState<DocState>(mockEvent, "doc:1", { status: "saving" })
      expect(updated.status).toBe("saving")

      const patched = await patchRoomState<DocState>(mockEvent, "doc:1", { status: "saved" })
      expect(patched.status).toBe("saved")
    })

    it("getRoomHistory and clearRoomHistory", async () => {
      const history = await getRoomHistory(mockEvent, "chat:1")
      expect(history).toHaveLength(1)
      expect(history[0].id).toBe("msg_1")

      const cleared = await clearRoomHistory(mockEvent, "chat:1")
      expect(cleared).toBe(true)
    })

    it("disconnectRoomUser communicates with DO", async () => {
      const count = await disconnectRoomUser(mockEvent, "chat:1", "user_bad")
      expect(count).toBe(1)
    })
  })

  describe("Room Name Sanitization & Control-Plane Security", () => {
    it("assertSafeRoomName rejects empty, oversized, traversal, and control character room names", () => {
      expect(() => assertSafeRoomName("")).toThrow(/Room identifier is required/i)
      expect(() => assertSafeRoomName(null)).toThrow(/Room identifier is required/i)
      expect(() => assertSafeRoomName("a".repeat(129))).toThrow(/between 1 and 128 characters/i)
      expect(() => assertSafeRoomName("../secrets")).toThrow(
        /invalid characters or path traversal/i,
      )
      expect(() => assertSafeRoomName("room\0evil")).toThrow(
        /invalid characters or path traversal/i,
      )
      expect(() => assertSafeRoomName("room\nnewline")).toThrow(
        /invalid characters or path traversal/i,
      )
      expect(() => assertSafeRoomName("room\rcarriage")).toThrow(
        /invalid characters or path traversal/i,
      )
    })

    it("assertSafeRoomName allows safe room identifiers", () => {
      expect(assertSafeRoomName("general")).toBe("general")
      expect(assertSafeRoomName("chat:support")).toBe("chat:support")
      expect(assertSafeRoomName("doc-123_456")).toBe("doc-123_456")
      expect(assertSafeRoomName("tenant_1/room.alpha")).toBe("tenant_1/room.alpha")
    })
  })
})
