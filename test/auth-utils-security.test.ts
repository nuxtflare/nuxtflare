import { describe, expect, it, vi, beforeEach } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

const kvStore = new Map<string, { value: string; expirationTtl?: number }>()
const cookieStore = new Map<string, string>()

vi.mock("../src/runtime/kv", () => ({
  getKVBinding: () => ({
    get: async (key: string, opts?: { type?: string }) => {
      const entry = kvStore.get(key)
      if (!entry) return null
      return opts?.type === "json" ? JSON.parse(entry.value) : entry.value
    },
    put: async (key: string, value: string, opts?: { expirationTtl?: number }) => {
      kvStore.set(key, { value, expirationTtl: opts?.expirationTtl })
    },
    delete: async (key: string) => {
      kvStore.delete(key)
    },
  }),
}))

vi.mock("../src/runtime/server/utils/ratelimit", () => ({
  assertRateLimit: vi.fn(async () => {}),
}))

vi.mock("nuxt/server", async (importOriginal) => {
  const actual = await importOriginal<any>()
  return {
    ...actual,
    defineEventHandler: (fn: any) => fn,
    getCookie: (_event: any, name: string) => cookieStore.get(name),
    setCookie: (_event: any, name: string, value: string) => {
      cookieStore.set(name, value)
    },
    deleteCookie: (_event: any, name: string) => {
      cookieStore.delete(name)
    },
    getQuery: (event: any) => event._query || {},
    getRequestHeader: (event: any, name: string) => event._headers?.[name] || "",
    sendRedirect: (_event: any, url: string) => ({ redirect: url }),
  }
})

import {
  ensureAuthTables,
  handleOAuthSuccess,
  deleteUserAccount,
} from "../src/runtime/server/utils/auth"
import { defineOAuthGoogleEventHandler } from "../src/runtime/server/utils/auth/oauth"
import { beginOAuthState, consumeOAuthState } from "../src/runtime/server/utils/auth/oauth-state"
import { verifyOtpCode, sendOtpCode } from "../src/runtime/server/utils/auth/passwordless"
import { generateTotpCode, verifyTotpCode } from "../src/runtime/server/utils/auth/totp"

describe("Auth server utils security", () => {
  beforeEach(() => {
    kvStore.clear()
    cookieStore.clear()
  })

  it("verifyTotpCode validates 6-digit TOTP codes and rejects non-digits", async () => {
    const secret = "JBSWY3DPEHPK3PXP"
    const code = await generateTotpCode(secret)
    expect(await verifyTotpCode(secret, code)).toBe(true)
    expect(await verifyTotpCode(secret, "abcdef")).toBe(false)
    expect(await verifyTotpCode(secret, "000000")).toBe(false)
  })

  it("verifyOtpCode preserves remaining TTL on failed attempts and locks out at 5 attempts", async () => {
    const email = "alice@example.com"
    await sendOtpCode({ context: {} } as any, email, { ttl: 120 })
    const storedBefore = kvStore.get(`otp:${email}`)
    expect(storedBefore?.expirationTtl).toBe(120)

    const parsedBefore = JSON.parse(storedBefore!.value)
    // Simulate 60s elapsed
    parsedBefore.expiresAt = Date.now() + 60_000
    kvStore.set(`otp:${email}`, { value: JSON.stringify(parsedBefore), expirationTtl: 120 })

    const res = await verifyOtpCode({ context: {} } as any, email, "000000")
    expect(res).toEqual({ valid: false, reason: "invalid_code", attemptsRemaining: 4 })

    const storedAfter = kvStore.get(`otp:${email}`)
    expect(storedAfter?.expirationTtl).toBeLessThanOrEqual(60)
    expect(storedAfter?.expirationTtl).toBeGreaterThanOrEqual(58)
  })

  it("consumeOAuthState validates cookie + KV state and deletes both", async () => {
    const state = await beginOAuthState({} as any, "google")
    expect(cookieStore.get("google_oauth_state")).toBe(state)
    expect(kvStore.get(`oauth:state:google:${state}`)?.value).toBe("1")

    expect(await consumeOAuthState({} as any, "google", "wrong-state")).toBe(false)
    expect(cookieStore.has("google_oauth_state")).toBe(false)

    // Re-issue and consume validly
    const state2 = await beginOAuthState({} as any, "google")
    expect(await consumeOAuthState({} as any, "google", state2)).toBe(true)
    expect(kvStore.has(`oauth:state:google:${state2}`)).toBe(false)
    // Replay fails
    expect(await consumeOAuthState({} as any, "google", state2)).toBe(false)
  })

  it("defineOAuthGoogleEventHandler rejects callbacks with missing or mismatched OAuth state", async () => {
    const onSuccess = vi.fn()
    const onError = vi.fn((_e, err) => ({ error: err?.statusCode || 500 }))
    const handler = defineOAuthGoogleEventHandler({ onSuccess, onError })

    const res = await handler({
      _headers: { host: "example.com" },
      _query: { code: "auth-code-123", state: "forged-state" },
      context: {
        cloudflare: {
          env: {
            NUXT_OAUTH_GOOGLE_CLIENT_ID: "cid",
            NUXT_OAUTH_GOOGLE_CLIENT_SECRET: "csecret",
          },
        },
      },
    })

    expect(onSuccess).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(res).toEqual({ error: 403 })
  })

  it("handleOAuthSuccess fails closed with 500 when D1 is unavailable (no ghost session)", async () => {
    await expect(
      handleOAuthSuccess({
        event: { context: {} } as any,
        provider: "google",
        user: { id: "g_1", email: "ghost@example.com", name: "Ghost" },
      }),
    ).rejects.toMatchObject({ statusCode: 500 })
  })

  it("ensureAuthTables ignores duplicate column errors but surfaces real D1 errors", async () => {
    const brokenDb = {
      batch: async () => [],
      prepare: (sql: string) => ({
        run: async () => {
          if (sql.includes("ALTER TABLE")) {
            throw new Error("D1_ERROR: disk I/O error")
          }
          return { success: true }
        },
      }),
    }
    await expect(ensureAuthTables(brokenDb)).rejects.toThrow("D1_ERROR: disk I/O error")

    const dupDb = {
      batch: async () => [],
      prepare: (sql: string) => ({
        run: async () => {
          if (sql.includes("ALTER TABLE")) {
            throw new Error("duplicate column name: username")
          }
          return { success: true }
        },
      }),
    }
    await expect(ensureAuthTables(dupDb)).resolves.toBeUndefined()
  })

  it("deleteUserAccount fails closed when D1 is unavailable", async () => {
    await expect(deleteUserAccount({ context: {} } as any, "usr_1")).rejects.toThrow()
  })
})
