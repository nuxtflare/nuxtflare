import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  createApiToken,
  listApiTokens,
  revokeApiToken,
} from "../src/runtime/server/utils/auth/impersonation"
import {
  inviteOrganizationMember,
  removeOrganizationMember,
} from "../src/runtime/server/utils/auth/organization"
import { verifyMagicLinkToken, verifyOtpCode } from "../src/runtime/server/utils/auth/passwordless"
import { hashSessionToken } from "../src/runtime/server/utils/auth/session"
import { createMockD1Database } from "../src/runtime/test-utils"

describe("Auth Security & Impersonation Boundaries", () => {
  const originalGetAuthSession = (globalThis as any).getAuthSession
  const originalSetAuthSession = (globalThis as any).setAuthSession
  const originalClearAuthSession = (globalThis as any).clearAuthSession

  let sessionState: any = null
  let db: ReturnType<typeof createMockD1Database>

  beforeEach(() => {
    db = createMockD1Database()
    setCloudflareEnv({ DB: db })
    sessionState = null
    ;(globalThis as any).getAuthSession = async (event: any) =>
      event?.context?._session || sessionState || {}
    ;(globalThis as any).setAuthSession = async (event: any, data: any) => {
      sessionState = data
      if (event?.context) event.context._session = data
      return data
    }
    ;(globalThis as any).clearAuthSession = async (event: any) => {
      sessionState = null
      if (event?.context) event.context._session = null
    }
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
    ;(globalThis as any).setAuthSession = originalSetAuthSession
    ;(globalThis as any).clearAuthSession = originalClearAuthSession
  })

  it("blocks creating, listing, or revoking API tokens while impersonating", async () => {
    const mockEvent = {
      context: {
        _session: {
          user: { id: "victim_1", email: "victim@example.com", role: "user" },
          impersonator: { id: "admin_1", email: "admin@example.com", role: "admin" },
        },
      },
    } as any

    await expect(
      createApiToken(mockEvent, { name: "backdoor", scopes: ["*"] }),
    ).rejects.toMatchObject({
      statusCode: 403,
      message: "Cannot create API tokens while impersonating another user",
    })

    await expect(listApiTokens(mockEvent)).rejects.toMatchObject({
      statusCode: 403,
      message: "Cannot access API tokens while impersonating another user",
    })

    await expect(revokeApiToken(mockEvent, "tok_1")).rejects.toMatchObject({
      statusCode: 403,
      message: "Cannot revoke API tokens while impersonating another user",
    })
  })

  it("rejects expired magic link tokens even if still stored in KV", async () => {
    const expectedKey = `magic:${await hashSessionToken("expired_tok")}`
    let deletedKey = ""
    const mockKV = {
      get: vi.fn(async (key: string) => {
        if (key === expectedKey) {
          return {
            email: "user@example.com",
            expiresAt: Date.now() - 5000, // expired 5 seconds ago
          }
        }
        return null
      }),
      delete: vi.fn(async (key: string) => {
        deletedKey = key
      }),
    }

    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            KV: mockKV,
          },
        },
      },
    } as any

    const res = await verifyMagicLinkToken(mockEvent, "expired_tok")
    expect(res.valid).toBe(false)
    expect(deletedKey).toBe(expectedKey)
  })

  it("rejects expired OTP codes even if still stored in KV", async () => {
    let deletedKey = ""
    const mockKV = {
      get: vi.fn(async (key: string) => {
        if (key === "otp:user@example.com") {
          return {
            codeHash: "somehash",
            attempts: 0,
            expiresAt: Date.now() - 10000, // expired 10 seconds ago
          }
        }
        return null
      }),
      delete: vi.fn(async (key: string) => {
        deletedKey = key
      }),
      put: vi.fn(async () => {}),
    }

    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            KV: mockKV,
          },
        },
      },
    } as any

    const res = await verifyOtpCode(mockEvent, "user@example.com", "123456")
    expect(res.valid).toBe(false)
    expect(res.reason).toBe("expired")
    expect(deletedKey).toBe("otp:user@example.com")
  })

  describe("Personal Access Token (PAT) Scope & Expiry Hardening", () => {
    it("rejects token creation with invalid expiresInDays", async () => {
      const mockEvent = {
        context: {
          _session: { user: { id: "usr_1", email: "user@example.com", role: "user" } },
        },
      } as any

      await expect(
        createApiToken(mockEvent, { name: "test", expiresInDays: -1 }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "expiresInDays must be a positive number between 1 and 365",
      })

      await expect(
        createApiToken(mockEvent, { name: "test", expiresInDays: 0 }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "expiresInDays must be a positive number between 1 and 365",
      })

      await expect(
        createApiToken(mockEvent, { name: "test", expiresInDays: 500 }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "expiresInDays must be a positive number between 1 and 365",
      })
    })

    it("rejects token creation with invalid scopes", async () => {
      const mockEvent = {
        context: {
          _session: { user: { id: "usr_1", email: "user@example.com", role: "user" } },
        },
      } as any

      await expect(
        createApiToken(mockEvent, { name: "test", scopes: "read" as any }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: "scopes must be an array of string identifiers",
      })

      await expect(
        createApiToken(mockEvent, { name: "test", scopes: ["valid", "evil<script>"] }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: 'Invalid scope identifier: "evil<script>"',
      })
    })

    it("allows valid scope identifiers and expiry", async () => {
      const mockEvent = {
        context: {
          _session: { user: { id: "usr_1", email: "user@example.com", role: "user" } },
        },
      } as any

      const res = await createApiToken(mockEvent, {
        name: "test-token",
        scopes: ["read:data", "write:posts", "custom-scope_1"],
        expiresInDays: 30,
      })

      expect(res.name).toBe("test-token")
      expect(res.scopes).toEqual(["read:data", "write:posts", "custom-scope_1"])
      expect(res.expiresAt).toBeGreaterThan(Date.now())
      expect(res.token.startsWith("qp_live_")).toBe(true)
    })
  })

  describe("Organization RBAC & Privilege Escalation Hardening", () => {
    const createMockOrgDb = (opts: { callerRole?: string; targetRole?: string }) => {
      return {
        prepare: (sql: string) => {
          let bound: any[] = []
          return {
            bind: (...args: any[]) => {
              bound = args
              return {
                first: async () => {
                  if (sql.includes("SELECT role FROM") || sql.includes("SELECT id, role FROM")) {
                    return opts.callerRole ? { id: "caller_mem", role: opts.callerRole } : null
                  }
                  if (sql.includes("SELECT id, user_id as userId, role FROM")) {
                    return opts.targetRole
                      ? {
                          id: bound[0] || "target_mem",
                          userId: "victim_user",
                          role: opts.targetRole,
                        }
                      : null
                  }
                  if (sql.includes("SELECT id, name, slug")) {
                    return {
                      id: "org_1",
                      name: "Test Org",
                      slug: "test-org",
                      createdAt: Date.now(),
                    }
                  }
                  return null
                },
                all: async () => ({ results: [], success: true, meta: {} }),
                run: async () => ({ success: true, meta: { changes: 1, last_row_id: 1 } }),
              }
            },
            first: async () => null,
            all: async () => ({ results: [], success: true, meta: {} }),
            run: async () => ({ success: true, meta: { changes: 1, last_row_id: 1 } }),
          }
        },
        batch: async () => [],
        exec: async () => ({ count: 0, duration: 0 }),
        dump: async () => new ArrayBuffer(0),
        _tables: new Map(),
        _queries: [],
      } as any
    }

    it("rejects invalid organization roles during invitation", async () => {
      const mockEvent = {
        node: { req: { method: "POST", headers: { host: "example.com" } } },
        context: {
          _session: { user: { id: "usr_admin", email: "admin@example.com" } },
        },
      } as any

      setCloudflareEnv({ DB: createMockOrgDb({ callerRole: "owner" }) })

      await expect(
        inviteOrganizationMember(mockEvent, {
          organizationId: "org_1",
          email: "new@example.com",
          role: "superadmin" as any,
        }),
      ).rejects.toMatchObject({
        statusCode: 400,
        message: 'Invalid role "superadmin". Allowed roles are: owner, admin, member',
      })
    })

    it("prevents organization admin from inviting an owner or another admin", async () => {
      const mockEvent = {
        node: { req: { method: "POST", headers: { host: "example.com" } } },
        context: {
          _session: { user: { id: "usr_admin", email: "admin@example.com" } },
        },
      } as any

      setCloudflareEnv({ DB: createMockOrgDb({ callerRole: "admin" }) })

      await expect(
        inviteOrganizationMember(mockEvent, {
          organizationId: "org_1",
          email: "new@example.com",
          role: "owner",
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only organization owners can invite new owners",
      })

      await expect(
        inviteOrganizationMember(mockEvent, {
          organizationId: "org_1",
          email: "new@example.com",
          role: "admin",
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Only organization owners can invite new admins",
      })
    })

    it("prevents organization admin from removing an owner or another admin", async () => {
      const mockEvent = {
        context: {
          _session: { user: { id: "usr_admin", email: "admin@example.com" } },
        },
      } as any

      // Admin trying to remove owner
      setCloudflareEnv({ DB: createMockOrgDb({ callerRole: "admin", targetRole: "owner" }) })
      await expect(
        removeOrganizationMember(mockEvent, {
          organizationId: "org_1",
          memberId: "target_owner_mem",
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Admins cannot remove organization owners",
      })

      // Admin trying to remove another admin
      setCloudflareEnv({ DB: createMockOrgDb({ callerRole: "admin", targetRole: "admin" }) })
      await expect(
        removeOrganizationMember(mockEvent, {
          organizationId: "org_1",
          memberId: "target_admin_mem",
        }),
      ).rejects.toMatchObject({
        statusCode: 403,
        message: "Admins cannot remove other organization admins",
      })
    })
  })
})
