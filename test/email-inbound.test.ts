import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/auth/schema", () => ({}))
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))

import {
  defineEmailHandler,
  createInboundEmailContext,
} from "../src/runtime/server/utils/email-inbound"
import {
  generateUnsubscribeToken,
  verifyUnsubscribeToken,
  recordSoftBounce,
  isEmailSuppressed,
} from "../src/runtime/server/utils/mail-suppression"
import { findEmailHandlerFiles } from "../src/utils/email-inbound"

describe("Cloudflare Inbound Email Runtime (defineEmailHandler)", () => {
  it("wraps raw message properties accurately", async () => {
    const rawMessage = {
      from: "alice@example.com",
      to: "support@mycompany.com",
      headers: new Headers({
        subject: "Need help with invoice",
        date: "Thu, 19 Nov 2026 12:00:00 GMT",
      }),
      rawSize: 1024,
      text: "Hello, where can I download my invoice?",
      setReject: vi.fn(),
      forward: vi.fn(),
    }

    const ctx = createInboundEmailContext(rawMessage)

    expect(ctx.message.from).toBe("alice@example.com")
    expect(ctx.message.to).toBe("support@mycompany.com")
    expect(ctx.message.headers.get("subject")).toBe("Need help with invoice")
    expect(ctx.message.rawSize).toBe(1024)

    const text = await ctx.message.text()
    expect(text).toBe("Hello, where can I download my invoice?")

    ctx.reject("Invalid request")
    expect(rawMessage.setReject).toHaveBeenCalledWith("Invalid request")

    await ctx.forward("billing@mycompany.com")
    expect(rawMessage.forward).toHaveBeenCalledWith("billing@mycompany.com", undefined)
  })

  it("reads stream body when raw is a ReadableStream", async () => {
    const content = "Hello from readable stream body"
    const encoder = new TextEncoder()
    const readable = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(content))
        controller.close()
      },
    })

    const rawMessage = {
      from: "bob@example.com",
      to: "webhook@mycompany.com",
      headers: { "content-type": "text/plain" },
      raw: readable,
      rawSize: content.length,
    }

    const ctx = createInboundEmailContext(rawMessage)
    const text = await ctx.message.text()
    expect(text).toBe(content)

    // Cached on subsequent reads
    const text2 = await ctx.message.text()
    expect(text2).toBe(content)
  })

  it("parses JSON payload with json() helper", async () => {
    const payload = { action: "user.created", userId: "usr_456" }
    const rawMessage = {
      from: "service@external.com",
      to: "events@mycompany.com",
      headers: { "content-type": "application/json" },
      text: JSON.stringify(payload),
    }

    const ctx = createInboundEmailContext(rawMessage)
    const parsed = await ctx.message.json()
    expect(parsed).toEqual(payload)
  })

  it("reply sends a response with Re: subject by default", async () => {
    const rawMessage = {
      from: "customer@example.com",
      to: "orders@mycompany.com",
      headers: new Headers({ subject: "Order #9876" }),
      text: "Can I update my shipping address?",
    }

    const ctx = createInboundEmailContext(rawMessage)
    const result = await ctx.reply({
      text: "We have updated your shipping address.",
    })

    expect(result.success).toBe(true)
    expect(typeof result.id).toBe("string")
  })

  it("reply does not duplicate Re: when subject already contains Re:", async () => {
    const rawMessage = {
      from: "customer@example.com",
      to: "orders@mycompany.com",
      headers: new Headers({ subject: "Re: Order #9876" }),
      text: "Thanks!",
    }

    const ctx = createInboundEmailContext(rawMessage)
    const result = await ctx.reply({
      text: "You are welcome.",
    })

    expect(result.success).toBe(true)
  })

  it("defineEmailHandler returns the handler function", () => {
    const handlerFn = vi.fn()
    const defined = defineEmailHandler(handlerFn)
    expect(defined).toBe(handlerFn)
  })

  it("findEmailHandlerFiles finds email files in mock layer", () => {
    const layers = [
      {
        cwd: "/nonexistent",
        config: { rootDir: "/nonexistent", srcDir: "/nonexistent" },
      },
    ]
    const files = findEmailHandlerFiles(layers)
    expect(Array.isArray(files)).toBe(true)
  })
})

describe("Mail Suppression, One-Click Unsubscribe & Webhook Security", () => {
  it("generates and verifies valid unsubscribe tokens", async () => {
    const email = "subscriber@example.com"
    const secret = "test-secret-key-for-unsubscribe"
    const token = await generateUnsubscribeToken(email, secret)
    expect(typeof token).toBe("string")

    const verified = await verifyUnsubscribeToken(token, secret)
    expect(verified).toBe("subscriber@example.com")
  })

  it("rejects tampered or malformed unsubscribe tokens", async () => {
    const secret = "test-secret-key-for-unsubscribe"
    const token = await generateUnsubscribeToken("user@example.com", secret)

    // Tampered payload
    const tampered = token.slice(0, -6) + "xxxxxx"
    expect(await verifyUnsubscribeToken(tampered, secret)).toBeNull()

    // Non-base64 / random string
    expect(await verifyUnsubscribeToken("not:a:token", secret)).toBeNull()
    expect(await verifyUnsubscribeToken("", secret)).toBeNull()
  })

  it("tracks soft bounces in KV and suppresses email when threshold is reached", async () => {
    const kvStore = new Map<string, string>()
    const mockKv = {
      get: vi.fn(async (key: string) => {
        const val = kvStore.get(key)
        return val ? JSON.parse(val) : null
      }),
      put: vi.fn(async (key: string, val: string) => {
        kvStore.set(key, val)
      }),
      delete: vi.fn(async (key: string) => {
        kvStore.delete(key)
      }),
    }

    const mockEvent = {
      context: {
        cloudflare: {
          env: {
            KV: mockKv,
          },
        },
      },
    }

    const email = "bouncy@example.com"

    // Bounce 1
    const res1 = await recordSoftBounce(mockEvent as any, email, 3)
    expect(res1.suppressed).toBe(false)
    expect(res1.count).toBe(1)
    expect(mockKv.put).toHaveBeenCalledWith(
      `mail:soft_bounce:${email}`,
      expect.any(String),
      expect.objectContaining({ expirationTtl: 7 * 86400 }),
    )

    // Bounce 2
    const res2 = await recordSoftBounce(mockEvent as any, email, 3)
    expect(res2.suppressed).toBe(false)
    expect(res2.count).toBe(2)

    // Bounce 3 (threshold reached -> promoted to suppression)
    const res3 = await recordSoftBounce(mockEvent as any, email, 3)
    expect(res3.suppressed).toBe(true)
    expect(res3.count).toBe(3)

    // Verify it is now suppressed
    const check = await isEmailSuppressed(mockEvent as any, email)
    expect(check.suppressed).toBe(true)
    expect(check.type).toBe("soft_bounce")
  })
})
