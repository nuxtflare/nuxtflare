import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

import {
  checkRateLimit,
  assertRateLimit,
  defineRateLimitedEventHandler,
  getClientIp,
  parseRateLimitWindow,
} from "../src/runtime/server/utils/ratelimit"

describe("Edge Rate Limiting & defineRateLimitedEventHandler", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  describe("parseRateLimitWindow", () => {
    it("parses various duration formats into seconds", () => {
      expect(parseRateLimitWindow(10)).toBe(10)
      expect(parseRateLimitWindow("30s")).toBe(30)
      expect(parseRateLimitWindow("2m")).toBe(120)
      expect(parseRateLimitWindow("1h")).toBe(3600)
      expect(parseRateLimitWindow("1d")).toBe(86400)
      expect(parseRateLimitWindow(undefined, 60)).toBe(60)
    })
  })

  describe("getClientIp", () => {
    it("extracts IP from cf-connecting-ip header first", () => {
      const mockEvent = {
        headers: new Headers({
          "cf-connecting-ip": "203.0.113.195",
          "x-forwarded-for": "198.51.100.1",
        }),
      }
      expect(getClientIp(mockEvent)).toBe("203.0.113.195")
    })

    it("falls back to x-forwarded-for first entry", () => {
      const mockEvent = {
        headers: new Headers({
          "x-forwarded-for": "198.51.100.1, 10.0.0.1",
        }),
      }
      expect(getClientIp(mockEvent)).toBe("198.51.100.1")
    })

    it("defaults to 127.0.0.1 when no headers present", () => {
      expect(getClientIp({})).toBe("127.0.0.1")
      expect(getClientIp(undefined)).toBe("127.0.0.1")
    })
  })

  describe("checkRateLimit (in-memory backend)", () => {
    it("permits requests within max limit and tracks remaining quota", async () => {
      const testKey = `test-user-${Date.now()}`
      const opts = { max: 3, window: "10s", key: testKey, backend: "memory" as const }

      const res1 = await checkRateLimit(testKey, opts)
      expect(res1.success).toBe(true)
      expect(res1.limit).toBe(3)
      expect(res1.remaining).toBe(2)

      const res2 = await checkRateLimit(testKey, opts)
      expect(res2.success).toBe(true)
      expect(res2.remaining).toBe(1)

      const res3 = await checkRateLimit(testKey, opts)
      expect(res3.success).toBe(true)
      expect(res3.remaining).toBe(0)

      // 4th request exceeds max
      const res4 = await checkRateLimit(testKey, opts)
      expect(res4.success).toBe(false)
      expect(res4.remaining).toBe(0)
      expect(res4.reset).toBeGreaterThan(0)
    })
  })

  describe("assertRateLimit", () => {
    it("sets headers on event and throws 429 when rate limit exceeded", async () => {
      const headersMap: Record<string, string> = {}
      const mockEvent = {
        node: {
          res: {
            setHeader: (name: string, value: string) => {
              headersMap[name.toLowerCase()] = value
            },
          },
        },
      }

      const testKey = `assert-test-${Date.now()}`
      const opts = { max: 1, window: "5s", key: testKey, backend: "memory" as const }

      // 1st request succeeds
      const res1 = await assertRateLimit(mockEvent, opts)
      expect(res1.success).toBe(true)
      expect(headersMap["x-ratelimit-limit"]).toBe("1")
      expect(headersMap["x-ratelimit-remaining"]).toBe("0")

      // 2nd request throws 429
      await expect(assertRateLimit(mockEvent, opts)).rejects.toMatchObject({
        statusCode: 429,
        statusMessage: "Too Many Requests",
      })

      expect(headersMap["retry-after"]).toBeDefined()
    })
  })

  describe("defineRateLimitedEventHandler", () => {
    it("executes handler successfully when within quota", async () => {
      const headersMap: Record<string, string> = {}
      const mockEvent: any = {
        node: {
          res: {
            setHeader: (name: string, value: string) => {
              headersMap[name.toLowerCase()] = value
            },
          },
        },
      }

      const handler = defineRateLimitedEventHandler(
        {
          max: 5,
          window: "1m",
          key: `route-key-${Date.now()}`,
          backend: "memory",
        },
        async () => {
          return { data: "success" }
        },
      )

      const response = await handler(mockEvent)
      expect(response).toEqual({ data: "success" })
      expect(headersMap["x-ratelimit-limit"]).toBe("5")
      expect(headersMap["x-ratelimit-remaining"]).toBe("4")
    })

    it("triggers onRateLimited hook and throws 429 on quota exhaustion", async () => {
      const headersMap: Record<string, string> = {}
      const mockEvent: any = {
        node: {
          res: {
            setHeader: (name: string, value: string) => {
              headersMap[name.toLowerCase()] = value
            },
          },
        },
      }

      const onRateLimitedSpy = vi.fn()
      const testKey = `handler-exhaust-${Date.now()}`

      const handler = defineRateLimitedEventHandler(
        {
          max: 1,
          window: "10s",
          key: testKey,
          backend: "memory",
          onRateLimited: onRateLimitedSpy,
          message: "Rate limit reached for test endpoint",
        },
        async () => {
          return { message: "ok" }
        },
      )

      // First call passes
      await handler(mockEvent)

      // Second call fails with 429
      await expect(handler(mockEvent)).rejects.toMatchObject({
        statusCode: 429,
        message: "Rate limit reached for test endpoint",
      })

      expect(onRateLimitedSpy).toHaveBeenCalledTimes(1)
      expect(headersMap["retry-after"]).toBeDefined()
    })

    it("supports custom getKey extractor function", async () => {
      const mockEvent: any = {
        user: { id: "user_42" },
      }

      const customKey = `custom-user-${Date.now()}`
      const getKeySpy = vi.fn().mockResolvedValue(customKey)

      const handler = defineRateLimitedEventHandler(
        {
          max: 2,
          window: "10s",
          getKey: getKeySpy,
          backend: "memory",
        },
        async () => ({ ok: true }),
      )

      await handler(mockEvent)
      expect(getKeySpy).toHaveBeenCalledWith(mockEvent)
    })
  })
})
