import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import {
  revokeAllDeviceSessions,
  revokeOtherDeviceSessions,
  revokeDeviceSession,
  verifyKVSession,
} from "../src/runtime/server/utils/auth/session"

describe("Auth Session Invalidation & Revocation", () => {
  const originalGetAuthSession = (globalThis as any).getAuthSession
  const originalSetAuthSession = (globalThis as any).setAuthSession
  const originalClearAuthSession = (globalThis as any).clearAuthSession

  let sessionState: any = null
  let clearedSession = false

  beforeEach(() => {
    sessionState = null
    clearedSession = false
    ;(globalThis as any).getAuthSession = async (event: any) =>
      event?.context?._session || sessionState || {}
    ;(globalThis as any).setAuthSession = async (event: any, data: any) => {
      sessionState = data
      if (event?.context) event.context._session = data
      return data
    }
    ;(globalThis as any).clearAuthSession = async (event: any) => {
      clearedSession = true
      sessionState = null
      if (event?.context) event.context._session = null
    }
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
    ;(globalThis as any).setAuthSession = originalSetAuthSession
    ;(globalThis as any).clearAuthSession = originalClearAuthSession
  })

  it("revokeAllDeviceSessions purges all user sessions from both D1 and KV", async () => {
    const kvDeletedKeys: string[] = []
    let d1DeleteExecuted = false

    const mockD1 = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...args: any[]) => ({
          all: vi.fn(async () => ({
            results: [{ id: "s1" }, { id: "s2" }, { id: "s3" }],
          })),
          run: vi.fn(async () => {
            if (sql.includes("DELETE FROM session")) {
              d1DeleteExecuted = true
            }
            return { success: true }
          }),
        })),
      })),
    }

    const mockKV = {
      delete: vi.fn(async (key: string) => {
        kvDeletedKeys.push(key)
      }),
    }

    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            DB: mockD1,
            KV: mockKV,
          },
        },
      },
    }

    const ok = await revokeAllDeviceSessions(mockEvent as any, "user_xyz")
    expect(ok).toBe(true)
    expect(d1DeleteExecuted).toBe(true)
    expect(kvDeletedKeys).toEqual(["session:s1", "session:s2", "session:s3"])
  })

  it("revokeOtherDeviceSessions retains currentSessionId and purges remaining sessions", async () => {
    const kvDeletedKeys: string[] = []
    let d1SqlCalled = ""

    const mockD1 = {
      prepare: vi.fn((sql: string) => {
        d1SqlCalled = sql
        return {
          bind: vi.fn((...args: any[]) => ({
            all: vi.fn(async () => ({
              results: [{ id: "device_laptop" }, { id: "device_tablet" }],
            })),
            run: vi.fn(async () => ({ success: true })),
          })),
        }
      }),
    }

    const mockKV = {
      delete: vi.fn(async (key: string) => {
        kvDeletedKeys.push(key)
      }),
    }

    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            DB: mockD1,
            KV: mockKV,
          },
        },
      },
    }

    const ok = await revokeOtherDeviceSessions(mockEvent as any, "user_xyz", "device_mobile")
    expect(ok).toBe(true)
    expect(d1SqlCalled).toContain("id != ?")
    expect(kvDeletedKeys).toEqual(["session:device_laptop", "session:device_tablet"])
    expect(kvDeletedKeys).not.toContain("session:device_mobile")
  })

  it("revokeDeviceSession returns false when session does not exist", async () => {
    const mockD1 = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          run: vi.fn(async () => ({ success: true, meta: { changes: 0 } })),
        })),
      })),
    }
    const mockKV = {
      get: vi.fn(async () => null),
      delete: vi.fn(),
    }
    const mockEvent = {
      context: {
        cloudflare: {
          env: { DB: mockD1, KV: mockKV },
        },
      },
    }

    const ok = await revokeDeviceSession(mockEvent as any, "user_123", "nonexistent_sess")
    expect(ok).toBe(false)
  })

  it("verifyKVSession rejects expired sessions and cross-tenant reuse", async () => {
    const now = Date.now()
    const kvStore = new Map<string, any>()

    kvStore.set("session:active_tenant_a", {
      sessionId: "active_tenant_a",
      userId: "u1",
      tenantId: "tenant_a",
      expiresAt: now + 3600_000,
    })

    kvStore.set("session:expired", {
      sessionId: "expired",
      userId: "u1",
      expiresAt: now - 1000, // expired
    })

    const mockKV = {
      get: vi.fn(async (key: string) => kvStore.get(key) || null),
      delete: vi.fn(async (key: string) => kvStore.delete(key)),
    }

    // 1. Same tenant matches -> valid
    const validEvent = {
      context: {
        tenant: { id: "tenant_a" },
        cloudflare: { env: { KV: mockKV } },
      },
    }
    expect(await verifyKVSession(validEvent as any, "active_tenant_a")).toBe(true)

    // 2. Cross tenant -> rejected
    const crossTenantEvent = {
      context: {
        tenant: { id: "tenant_b" },
        cloudflare: { env: { KV: mockKV } },
      },
    }
    expect(await verifyKVSession(crossTenantEvent as any, "active_tenant_a")).toBe(false)

    // 3. Expired session -> rejected and deleted from KV
    expect(await verifyKVSession(validEvent as any, "expired")).toBe(false)
    expect(mockKV.delete).toHaveBeenCalledWith("session:expired")
  })
})
