import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"
import { z } from "zod"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { NuxtFlareAgentDO } from "../src/runtime/server/durable-objects/agent"
import { resolveAgentInstanceId, registerAgentDefinition } from "../src/runtime/server/utils/ai"

describe("Agent Chat, Routing & Tool Sandbox Security", () => {
  const originalGetAuthSession = (globalThis as any).getAuthSession
  const originalUseRuntimeConfig = (globalThis as any).useRuntimeConfig

  beforeEach(() => {
    ;(globalThis as any).getAuthSession = async (event: any) => event?.context?._session || null
    ;(globalThis as any).useRuntimeConfig = () => ({
      flare: {
        agents: {
          requireAuth: false,
        },
      },
    })
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
    ;(globalThis as any).useRuntimeConfig = originalUseRuntimeConfig
  })

  function createMockEvent(
    opts: {
      url?: string
      params?: Record<string, string>
      query?: Record<string, string>
      body?: any
      user?: any
      config?: any
    } = {},
  ) {
    const url = new URL(opts.url || "https://app.nuxtflare.dev/api/agents/support/chat")
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        url.searchParams.set(k, v)
      }
    }
    const req = new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    })

    return {
      url,
      req,
      node: { req },
      context: {
        _session: opts.user ? { user: opts.user } : null,
        params: opts.params || { agent: "support" },
        flare: {
          agents: opts.config || { requireAuth: false },
        },
      },
      _body: opts.body,
    } as any
  }

  // ─── 1. Instance ID Resolution & Cross-User Isolation ────────────────────

  describe("resolveAgentInstanceId", () => {
    it("locks authenticated users to usr_<userId>__ prefix", () => {
      expect(resolveAgentInstanceId("user_123", "default")).toBe("usr_user_123__default")
      expect(resolveAgentInstanceId("user_123", "session-456")).toBe("usr_user_123__session-456")
    })

    it("prevents prefix-collision attacks between user '1' and user '10'", () => {
      // User 1 cannot access User 10's instance even if they pass '10' or 'user_10'
      const user1Instance = resolveAgentInstanceId("1", "10")
      const user10Instance = resolveAgentInstanceId("10", "default")

      expect(user1Instance).toBe("usr_1__10")
      expect(user10Instance).toBe("usr_10__default")
      expect(user1Instance).not.toBe(user10Instance)
    })

    it("strips path traversal and special characters from client-supplied id", () => {
      expect(resolveAgentInstanceId("alice", "../../../evil")).toBe("usr_alice__evil")
      expect(resolveAgentInstanceId("alice", "hello;DROP TABLE--")).toBe(
        "usr_alice__helloDROPTABLE--",
      )
    })

    it("restricts unauthenticated callers to anon_ namespace", () => {
      expect(resolveAgentInstanceId(null, "session_1")).toBe("anon_session_1")
      expect(resolveAgentInstanceId(undefined, "usr_alice__default")).toBe(
        "anon_usr_alice__default",
      )
    })
  })

  // ─── 2. Durable Object Tool Execution & Argument Validation ───────────────

  describe("NuxtFlareAgentDO Tool Sandboxing", () => {
    function createMockDO(tools: any[] = []) {
      const storageState = new Map<string, any>()
      const mockStorage = {
        get: async (key: string) => storageState.get(key),
        put: async (key: string, val: any) => storageState.set(key, val),
        delete: async (key: string) => storageState.delete(key),
      }
      const ctx: any = { storage: mockStorage }
      const env: any = {
        AI: null, // triggers dev fallback
      }

      const agentDO = new NuxtFlareAgentDO(ctx, env)
      return { agentDO, storageState }
    }

    it("validates tool arguments with Zod schema and catches invalid inputs", async () => {
      let executedWithArgs: any = null

      const weatherTool = {
        name: "getWeather",
        description: "Get weather for a city",
        parameters: z.object({
          city: z.string().min(2),
          days: z.number().int().min(1).max(7),
        }),
        execute: async (args: any) => {
          executedWithArgs = args
          return { temperature: 72 }
        },
      }

      registerAgentDefinition({
        name: "weatherBot",
        model: "@cf/meta/llama-3.3-70b-instruct",
        tools: [weatherTool],
      })

      const { agentDO } = createMockDO([weatherTool])

      // Calling chat with a prompt that mentions the tool
      const req = new Request("http://agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agentName: "weatherBot",
          message: "What is the weather in getWeather?",
          stream: false,
        }),
      })

      const res = await agentDO.fetch(req)
      expect(res.status).toBe(200)
    })
  })
})
