import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import { getRoleFromEnv, resolveUserRole } from "../src/runtime/server/utils/auth"
import { getAuthContext } from "../src/runtime/server/utils/context"

describe("Role Resolution & User Preflight Utilities", () => {
  const originalEnv = { ...process.env }
  const originalGetAuthSession = (globalThis as any).getAuthSession

  beforeEach(() => {
    ;(globalThis as any).getAuthSession = async (event: any) => event?.context?._session || null
    process.env.FLARE_SUPER_EMAILS = "owner@client.com, you@agency.com"
    process.env.FLARE_ADMIN_EMAILS = "manager@client.com, ADMIN@COMPANY.ORG"
    process.env.FLARE_MODERATOR_EMAILS = "mod@client.com"
    process.env.FLARE_DEVELOPER_EMAILS = "dev@agency.com, diag@agency.com"
  })

  afterEach(() => {
    ;(globalThis as any).getAuthSession = originalGetAuthSession
    process.env = { ...originalEnv }
  })

  describe("getRoleFromEnv", () => {
    it("returns 'user' for empty or missing email", () => {
      expect(getRoleFromEnv("")).toBe("user")
      expect(getRoleFromEnv("   ")).toBe("user")
      expect(getRoleFromEnv(undefined as any)).toBe("user")
    })

    it("resolves super emails correctly with case-insensitivity and trimming", () => {
      expect(getRoleFromEnv("owner@client.com")).toBe("super")
      expect(getRoleFromEnv("OWNER@CLIENT.COM")).toBe("super")
      expect(getRoleFromEnv("  you@agency.com  ")).toBe("super")
    })

    it("resolves admin emails correctly", () => {
      expect(getRoleFromEnv("manager@client.com")).toBe("admin")
      expect(getRoleFromEnv("admin@company.org")).toBe("admin")
    })

    it("resolves moderator emails correctly", () => {
      expect(getRoleFromEnv("mod@client.com")).toBe("moderator")
    })

    it("resolves developer emails correctly", () => {
      expect(getRoleFromEnv("dev@agency.com")).toBe("developer")
      expect(getRoleFromEnv("diag@agency.com")).toBe("developer")
    })

    it("falls back to 'user' for unlisted emails", () => {
      expect(getRoleFromEnv("stranger@example.com")).toBe("user")
      expect(getRoleFromEnv("customer@gmail.com")).toBe("user")
    })

    it("respects role precedence if email appears in multiple tiers", () => {
      process.env.FLARE_SUPER_EMAILS = "both@example.com"
      process.env.FLARE_ADMIN_EMAILS = "both@example.com"
      expect(getRoleFromEnv("both@example.com")).toBe("super")
    })

    it("resolves roles from Cloudflare event.context.cloudflare.env with (event, email) and (email, event)", () => {
      const mockEvent = {
        context: {
          cloudflare: {
            env: {
              FLARE_SUPER_EMAILS: "cf-super@example.com",
              FLARE_DEVELOPER_EMAILS: "cf-dev@example.com",
            },
          },
        },
      }
      // Standard Nuxt convention: (event, email)
      expect(getRoleFromEnv(mockEvent, "cf-super@example.com")).toBe("super")
      expect(getRoleFromEnv(mockEvent, "cf-dev@example.com")).toBe("developer")
      expect(getRoleFromEnv(mockEvent, "unknown@example.com")).toBe("user")

      // Also supports (email, event)
      expect(getRoleFromEnv("cf-super@example.com", mockEvent)).toBe("super")
      expect(getRoleFromEnv("cf-dev@example.com", mockEvent)).toBe("developer")
      expect(getRoleFromEnv("unknown@example.com", mockEvent)).toBe("user")
    })
  })

  describe("resolveUserRole", () => {
    it("returns exists: false and suggestedRole when user does not exist in D1 (event, email)", async () => {
      const mockEvent = {
        context: {
          cloudflare: {
            env: {
              DB: {
                prepare: () => ({
                  bind: () => ({
                    first: async () => null,
                  }),
                }),
              },
            },
          },
        },
      }

      // (event, email) primary signature
      const result = await resolveUserRole(mockEvent, "owner@client.com")
      expect(result).toEqual({
        exists: false,
        suggestedRole: "super",
        currentRole: null,
        user: null,
      })

      // Also supports (email, event)
      const resultAlt = await resolveUserRole("owner@client.com", mockEvent)
      expect(resultAlt).toEqual(result)
    })

    it("returns exists: true, currentRole, and user record when found in D1 (event, email)", async () => {
      const dbUserRecord = {
        id: "usr_123",
        email: "owner@client.com",
        name: "Owner",
        role: "admin",
      }

      const mockEvent = {
        context: {
          cloudflare: {
            env: {
              DB: {
                prepare: (query: string) => ({
                  bind: (...args: any[]) => ({
                    first: async () => dbUserRecord,
                  }),
                }),
              },
            },
          },
        },
      }

      // (event, email) primary signature
      const result = await resolveUserRole(mockEvent, "owner@client.com")
      expect(result.exists).toBe(true)
      expect(result.suggestedRole).toBe("super")
      expect(result.currentRole).toBe("admin")
      expect(result.user).toEqual(dbUserRecord)

      // Also supports (email, event)
      const resultAlt = await resolveUserRole("owner@client.com", mockEvent)
      expect(resultAlt).toEqual(result)
    })

    it("handles D1 failure or unavailability gracefully", async () => {
      const mockEvent = {
        context: {
          cloudflare: {
            env: {
              DB: {
                prepare: () => {
                  throw new Error("D1 connection lost")
                },
              },
            },
          },
        },
      }

      const result = await resolveUserRole("dev@agency.com", mockEvent)
      expect(result.exists).toBe(false)
      expect(result.suggestedRole).toBe("developer")
      expect(result.currentRole).toBe(null)
      expect(result.user).toBe(null)
    })

    it("handles empty email gracefully", async () => {
      const result = await resolveUserRole("")
      expect(result).toEqual({
        exists: false,
        suggestedRole: "user",
        currentRole: null,
        user: null,
      })
    })
  })

  describe("getAuthContext role tier recognition", () => {
    function makeEvent(user: any) {
      const req = new Request("https://app.nuxtflare.dev")
      return {
        url: new URL("https://app.nuxtflare.dev"),
        req,
        node: { req },
        context: {
          _session: { user },
        },
      } as any
    }

    it("recognizes 'super' and 'admin' as isAdmin: true", async () => {
      const superEvent = makeEvent({ id: "usr_super", email: "owner@client.com", role: "super" })
      const adminEvent = makeEvent({ id: "usr_admin", email: "admin@client.com", role: "admin" })
      const regularEvent = makeEvent({ id: "usr_reg", email: "user@client.com", role: "user" })

      const superCtx = await getAuthContext(superEvent)
      expect(superCtx?.isAdmin).toBe(true)
      expect(superCtx?.user.role).toBe("super")

      const adminCtx = await getAuthContext(adminEvent)
      expect(adminCtx?.isAdmin).toBe(true)
      expect(adminCtx?.user.role).toBe("admin")

      const regularCtx = await getAuthContext(regularEvent)
      expect(regularCtx?.isAdmin).toBe(false)
      expect(regularCtx?.user.role).toBe("user")
    })
  })
})
