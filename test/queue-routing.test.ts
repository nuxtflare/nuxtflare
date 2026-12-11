import { describe, it, expect, vi, beforeEach } from "vite-plus/test"

// Mock virtual modules required by the queue utils
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

// Mock Cloudflare bindings
vi.mock("../src/runtime/bindings", () => ({
  setCloudflareEnv: vi.fn(),
  getCloudflareEnv: vi.fn(() => ({})),
}))

// Track sent queue messages for assertions
const mockSentMessages: Record<string, any[]> = {}
const mockSentBatches: Record<string, any[][]> = {}

vi.mock("../src/runtime/queue", () => ({
  useQueue: vi.fn((name: string) => ({
    send: vi.fn(async (body: any) => {
      if (!mockSentMessages[name]) mockSentMessages[name] = []
      mockSentMessages[name].push(body)
    }),
    sendBatch: vi.fn(async (messages: any[]) => {
      if (!mockSentBatches[name]) mockSentBatches[name] = []
      mockSentBatches[name].push(messages)
    }),
  })),
}))

import {
  calculateRetryDelay,
  defineQueueConsumer,
  defineQueueRouter,
  FatalQueueError,
  NonRetryableError,
  replayDeadLetterQueue,
} from "../src/runtime/server/utils/queue"
import type { QueueMessageBatch, QueueMessage } from "../src/runtime/types/queue"

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeMessage<T>(body: T, overrides: Partial<QueueMessage<T>> = {}): QueueMessage<T> {
  return {
    id: `msg-${Math.random().toString(36).slice(2)}`,
    body,
    attempts: 1,
    timestamp: new Date(),
    ack: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  }
}

function makeBatch<T>(queue: string, messages: QueueMessage<T>[]): QueueMessageBatch<T> {
  return {
    queue,
    messages,
    ackAll: vi.fn(),
    retryAll: vi.fn(),
  }
}

// ── calculateRetryDelay ───────────────────────────────────────────────────────

describe("calculateRetryDelay", () => {
  it("returns undefined when config is undefined", () => {
    expect(calculateRetryDelay(1, undefined)).toBeUndefined()
  })

  it("returns a fixed number when config is a plain number", () => {
    expect(calculateRetryDelay(1, 30)).toBe(30)
    expect(calculateRetryDelay(5, 60)).toBe(60)
  })

  it("calls function strategy with attempt and error", () => {
    const fn = vi.fn((attempt: number) => attempt * 10)
    const result = calculateRetryDelay(3, fn)
    expect(fn).toHaveBeenCalledWith(3, undefined)
    expect(result).toBe(30)
  })

  it("fixed strategy always returns initialDelay", () => {
    const result1 = calculateRetryDelay(1, { strategy: "fixed", initialDelay: 10, jitter: false })
    const result2 = calculateRetryDelay(5, { strategy: "fixed", initialDelay: 10, jitter: false })
    expect(result1).toBe(10)
    expect(result2).toBe(10)
  })

  it("linear strategy scales with attempt", () => {
    // delay = initial * attempt
    const r1 = calculateRetryDelay(1, { strategy: "linear", initialDelay: 5, jitter: false })
    const r2 = calculateRetryDelay(3, { strategy: "linear", initialDelay: 5, jitter: false })
    expect(r1).toBe(5) // 5 * 1
    expect(r2).toBe(15) // 5 * 3
  })

  it("exponential strategy doubles each attempt (default factor=2)", () => {
    // delay = initial * factor^(attempt-1)
    const r1 = calculateRetryDelay(1, { strategy: "exponential", initialDelay: 5, jitter: false })
    const r2 = calculateRetryDelay(2, { strategy: "exponential", initialDelay: 5, jitter: false })
    const r3 = calculateRetryDelay(3, { strategy: "exponential", initialDelay: 5, jitter: false })
    expect(r1).toBe(5) // 5 * 2^0
    expect(r2).toBe(10) // 5 * 2^1
    expect(r3).toBe(20) // 5 * 2^2
  })

  it("respects maxDelay cap", () => {
    const result = calculateRetryDelay(10, {
      strategy: "exponential",
      initialDelay: 5,
      maxDelay: 100,
      jitter: false,
    })
    expect(result).toBe(100) // capped at maxDelay
  })

  it("adds jitter (result varies slightly from exact delay)", () => {
    // Run multiple times; with jitter results should not all be equal to the base
    const results = Array.from({ length: 20 }, () =>
      calculateRetryDelay(2, { strategy: "fixed", initialDelay: 100 }),
    )
    // Some should differ from 100 (jitter adds 0–25%)
    const unique = new Set(results)
    expect(unique.size).toBeGreaterThan(1)
  })

  it("shorthand string strategy treated as fixed with defaults", () => {
    // strategy string "exponential" without wrapping object
    const result = calculateRetryDelay(1, "exponential")
    expect(typeof result).toBe("number")
    expect(result).toBeGreaterThan(0)
  })
})

// ── FatalQueueError / NonRetryableError ───────────────────────────────────────

describe("FatalQueueError", () => {
  it("is an instance of Error", () => {
    const e = new FatalQueueError("boom")
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe("boom")
    expect(e.name).toBe("FatalQueueError")
    expect(e.isFatal).toBe(true)
  })

  it("accepts optional details", () => {
    const e = new FatalQueueError("bad payload", { field: "id" })
    expect(e.details).toEqual({ field: "id" })
  })

  it("NonRetryableError is an alias for FatalQueueError", () => {
    expect(NonRetryableError).toBe(FatalQueueError)
    const e = new NonRetryableError("alias")
    expect(e).toBeInstanceOf(FatalQueueError)
  })
})

// ── defineQueueConsumer with FatalQueueError ──────────────────────────────────

describe("defineQueueConsumer — FatalQueueError handling", () => {
  beforeEach(() => {
    Object.keys(mockSentMessages).forEach((k) => delete mockSentMessages[k])
    Object.keys(mockSentBatches).forEach((k) => delete mockSentBatches[k])
  })

  it("routes to DLQ immediately on FatalQueueError, skipping remaining retries", async () => {
    const onDeadLetter = vi.fn()
    const consumer = defineQueueConsumer({
      maxRetries: 5,
      deadLetterQueue: "FATAL_DLQ",
      async handler() {
        throw new FatalQueueError("Unrecoverable schema error")
      },
      onDeadLetter,
    })

    const msg = makeMessage({ order: 1 }, { attempts: 1 })
    const batch = makeBatch("orders", [msg])
    await consumer(batch)

    // Message must be acked (not retried)
    expect(msg.retry).not.toHaveBeenCalled()
    expect(msg.ack).toHaveBeenCalled()
    // DLQ should have received the message
    expect(mockSentMessages["FATAL_DLQ"]).toHaveLength(1)
    expect(mockSentMessages["FATAL_DLQ"]![0].reason).toContain("Unrecoverable schema error")
    // onDeadLetter hook must be called
    expect(onDeadLetter).toHaveBeenCalledOnce()
  })

  it("retries non-fatal errors until maxRetries, then DLQs", async () => {
    const consumer = defineQueueConsumer({
      maxRetries: 3,
      deadLetterQueue: "RETRY_DLQ",
      async handler() {
        throw new Error("Transient failure")
      },
    })

    // Simulate attempt 2 (below maxRetries=3) → should retry
    const msgRetry = makeMessage({ id: "a" }, { attempts: 2 })
    await consumer(makeBatch("q", [msgRetry]))
    expect(msgRetry.retry).toHaveBeenCalled()
    expect(msgRetry.ack).not.toHaveBeenCalled()

    // Simulate attempt 3 (at maxRetries=3) → should DLQ
    const msgDlq = makeMessage({ id: "b" }, { attempts: 3 })
    await consumer(makeBatch("q", [msgDlq]))
    expect(msgDlq.retry).not.toHaveBeenCalled()
    expect(msgDlq.ack).toHaveBeenCalled()
    expect(mockSentMessages["RETRY_DLQ"]).toBeDefined()
  })

  it("retryBackoff config is applied to retry delay", async () => {
    const consumer = defineQueueConsumer({
      maxRetries: 5,
      retryBackoff: { strategy: "exponential", initialDelay: 10, jitter: false },
      async handler() {
        throw new Error("backoff test")
      },
    })

    const msg = makeMessage({}, { attempts: 2 })
    await consumer(makeBatch("q", [msg]))

    // attempts=2, exponential with initial=10 → delay = 10 * 2^(2-1) = 20
    expect(msg.retry).toHaveBeenCalledWith({ delaySeconds: 20 })
  })
})

// ── defineQueueConsumer — ctx.reject() ───────────────────────────────────────

describe("defineQueueConsumer — ctx.reject()", () => {
  beforeEach(() => {
    Object.keys(mockSentMessages).forEach((k) => delete mockSentMessages[k])
  })

  it("ctx.reject() sends to DLQ, acks original, calls onDeadLetter", async () => {
    const onDeadLetter = vi.fn()
    const consumer = defineQueueConsumer({
      deadLetterQueue: "REJECTED_DLQ",
      onDeadLetter,
      async handler(_msg, ctx) {
        await ctx.reject("Invalid payload structure")
      },
    })

    const msg = makeMessage({ data: null })
    await consumer(makeBatch("q", [msg]))

    expect(msg.ack).toHaveBeenCalled()
    expect(msg.retry).not.toHaveBeenCalled()
    expect(mockSentMessages["REJECTED_DLQ"]).toHaveLength(1)
    expect(mockSentMessages["REJECTED_DLQ"]![0].reason).toBe("Invalid payload structure")
    expect(onDeadLetter).toHaveBeenCalledOnce()
  })

  it("ctx.reject() without DLQ calls dlqFallback hook", async () => {
    const dlqFallback = vi.fn()
    const consumer = defineQueueConsumer({
      dlqFallback,
      async handler(_msg, ctx) {
        await ctx.reject("No DLQ configured")
      },
    })

    await consumer(makeBatch("q", [makeMessage({})]))
    expect(dlqFallback).toHaveBeenCalledOnce()
    expect(dlqFallback.mock.calls[0]![0].reason).toBe("No DLQ configured")
  })
})

// ── defineQueueRouter ─────────────────────────────────────────────────────────

describe("defineQueueRouter", () => {
  beforeEach(() => {
    Object.keys(mockSentMessages).forEach((k) => delete mockSentMessages[k])
    Object.keys(mockSentBatches).forEach((k) => delete mockSentBatches[k])
  })

  it("routes by exact queue name", async () => {
    const ordersHandler = vi.fn(async () => {})
    const emailsHandler = vi.fn(async () => {})

    const router = defineQueueRouter({
      orders: defineQueueConsumer({ batchHandler: ordersHandler }),
      emails: defineQueueConsumer({ batchHandler: emailsHandler }),
    })

    await router(makeBatch("orders", [makeMessage({})]))
    expect(ordersHandler).toHaveBeenCalledOnce()
    expect(emailsHandler).not.toHaveBeenCalled()
  })

  it("routes by wildcard queue name pattern", async () => {
    const emailsHandler = vi.fn(async () => {})

    const router = defineQueueRouter({
      "emails-*": defineQueueConsumer({ batchHandler: emailsHandler }),
    })

    await router(makeBatch("emails-transactional", [makeMessage({})]))
    expect(emailsHandler).toHaveBeenCalledOnce()

    await router(makeBatch("emails-marketing", [makeMessage({})]))
    expect(emailsHandler).toHaveBeenCalledTimes(2)

    // Should NOT match unrelated queue
    await router(makeBatch("orders", [makeMessage({})]))
    expect(emailsHandler).toHaveBeenCalledTimes(2)
  })

  it("content-based routing — function predicate", async () => {
    const checkoutHandler = vi.fn()
    const paymentHandler = vi.fn()

    const router = defineQueueRouter({
      routes: [
        {
          match: (msg) => msg.body?.event === "checkout.completed",
          handler: checkoutHandler,
        },
        {
          match: (msg) => msg.body?.event === "payment.received",
          handler: paymentHandler,
        },
      ],
    })

    const checkoutMsg = makeMessage({ event: "checkout.completed", orderId: "123" })
    await router(makeBatch("events", [checkoutMsg]))
    expect(checkoutHandler).toHaveBeenCalledWith(checkoutMsg, expect.any(Object))
    expect(paymentHandler).not.toHaveBeenCalled()
  })

  it("content-based routing — object predicate (match by field)", async () => {
    const paymentHandler = vi.fn()

    const router = defineQueueRouter({
      routes: [{ match: { type: "payment" }, handler: paymentHandler }],
    })

    const matched = makeMessage({ type: "payment", amount: 99 })
    const unmatched = makeMessage({ type: "refund", amount: 10 })

    await router(makeBatch("tx", [matched, unmatched]))
    expect(paymentHandler).toHaveBeenCalledOnce()
  })

  it("falls back to default handler for unmatched messages", async () => {
    const defaultHandler = vi.fn(async (_batch: any) => {})

    const router = defineQueueRouter({
      routes: [{ match: { type: "payment" }, handler: vi.fn() }],
      default: defineQueueConsumer({ batchHandler: defaultHandler }),
    })

    const unmatched = makeMessage({ type: "unknown" })
    await router(makeBatch("tx", [unmatched]))
    expect(defaultHandler).toHaveBeenCalledOnce()
  })

  it("routes unmatched messages to DLQ when no default is set", async () => {
    const router = defineQueueRouter({
      routes: [{ match: { type: "payment" }, handler: vi.fn() }],
      deadLetterQueue: "UNROUTED_DLQ",
    })

    const unmatched = makeMessage({ type: "unknown-event" })
    await router(makeBatch("tx", [unmatched]))

    expect(mockSentBatches["UNROUTED_DLQ"]).toBeDefined()
    const dlqBatch = mockSentBatches["UNROUTED_DLQ"]![0]!
    expect(dlqBatch[0].body.reason).toContain("No matching route")
    expect(unmatched.ack).toHaveBeenCalled()
  })

  it("routes entire unrecognized queue to DLQ when no default or wildcard matches", async () => {
    const router = defineQueueRouter({
      "known-queue": defineQueueConsumer({ batchHandler: vi.fn() }),
      deadLetterQueue: "GLOBAL_DLQ",
    })

    const msg = makeMessage({ data: "orphan" })
    const batch = makeBatch("unknown-queue", [msg])
    await router(batch)

    expect(mockSentBatches["GLOBAL_DLQ"]).toBeDefined()
    expect(batch.ackAll).toHaveBeenCalled()
  })

  it("acks all when no route, no default, no DLQ (safe no-op)", async () => {
    const router = defineQueueRouter({
      "some-queue": defineQueueConsumer({ batchHandler: vi.fn() }),
    })

    const batch = makeBatch("other-queue", [makeMessage({})])
    await router(batch)
    expect(batch.ackAll).toHaveBeenCalled()
  })

  it("has __isQueueConsumer flag and wildcard options", () => {
    const router = defineQueueRouter({})
    expect((router as any).__isQueueConsumer).toBe(true)
    expect(router.options.queue).toBe("*")
  })
})

// ── replayDeadLetterQueue ─────────────────────────────────────────────────────

describe("replayDeadLetterQueue", () => {
  beforeEach(() => {
    Object.keys(mockSentMessages).forEach((k) => delete mockSentMessages[k])
  })

  it("replays messages from DLQ to target queue", async () => {
    const original = { orderId: "abc", amount: 100 }
    const dlqPayload = {
      originalId: "msg-1",
      queue: "orders",
      body: original,
      attempts: 3,
      reason: "Timeout",
      failedAt: Date.now(),
    }
    const msg = makeMessage(dlqPayload)

    const result = await replayDeadLetterQueue({
      dlq: "ORDERS_DLQ",
      target: "ORDERS",
      messages: [msg],
    })

    expect(result.replayed).toBe(1)
    expect(result.skipped).toBe(0)
    expect(result.failed).toBe(0)
    expect(msg.ack).toHaveBeenCalled()
    // Should unwrap the DLQ payload and re-send the original body
    expect(mockSentMessages["ORDERS"]).toHaveLength(1)
    expect(mockSentMessages["ORDERS"]![0]).toEqual(original)
  })

  it("skips messages that don't pass the filter", async () => {
    const msg1 = makeMessage({
      originalId: "m1",
      queue: "q",
      body: { v: 1 },
      attempts: 10,
      reason: "",
      failedAt: 0,
    })
    const msg2 = makeMessage({
      originalId: "m2",
      queue: "q",
      body: { v: 2 },
      attempts: 2,
      reason: "",
      failedAt: 0,
    })

    const result = await replayDeadLetterQueue({
      dlq: "DLQ",
      target: "TARGET",
      messages: [msg1, msg2],
      filter: (payload: any) => (payload.attempts ?? (payload as any).attempts) < 5,
    })

    expect(result.replayed).toBe(1)
    expect(result.skipped).toBe(1)
    expect(mockSentMessages["TARGET"]).toHaveLength(1)
    expect(msg1.ack).not.toHaveBeenCalled()
    expect(msg2.ack).toHaveBeenCalled()
  })

  it("acknowledges skipped messages when ackSkipped is true", async () => {
    const msg1 = makeMessage({ attempts: 10 })
    const msg2 = makeMessage({ attempts: 2 })

    const result = await replayDeadLetterQueue({
      dlq: "DLQ",
      target: "TARGET",
      messages: [msg1, msg2],
      filter: (payload: any) => payload.attempts < 5,
      ackSkipped: true,
    })

    expect(result.replayed).toBe(1)
    expect(result.skipped).toBe(1)
    expect(msg1.ack).toHaveBeenCalled()
    expect(msg2.ack).toHaveBeenCalled()
  })

  it("guarantees message acknowledgment even if routing to DLQ throws", async () => {
    const { useQueue } = await import("../src/runtime/queue")
    vi.mocked(useQueue).mockReturnValueOnce({
      send: vi.fn(async () => {
        throw new Error("DLQ unavailable")
      }),
      sendBatch: vi.fn(),
    } as any)

    const consumer = defineQueueConsumer({
      deadLetterQueue: "BROKEN_DLQ",
      maxRetries: 1,
      async handler() {
        throw new FatalQueueError("Fatal failure")
      },
    })

    const msg = makeMessage({ test: "data" })
    await consumer({ queue: "main", messages: [msg], ackAll: vi.fn(), retryAll: vi.fn() })

    expect(msg.ack).toHaveBeenCalled()
  })

  it("transforms the body before redelivery", async () => {
    const dlqMsg = makeMessage({
      originalId: "x",
      queue: "q",
      body: { type: "order", status: "failed" },
      attempts: 1,
      reason: "",
      failedAt: 0,
    })

    await replayDeadLetterQueue({
      dlq: "DLQ",
      target: "TARGET",
      messages: [dlqMsg],
      transform: (body: any) => ({ ...body, status: "pending", replayed: true }),
    })

    expect(mockSentMessages["TARGET"]![0]).toMatchObject({ status: "pending", replayed: true })
  })

  it("counts failed sends in result.failed", async () => {
    const { useQueue } = await import("../src/runtime/queue")
    vi.mocked(useQueue).mockReturnValueOnce({
      send: vi.fn(async () => {
        throw new Error("Queue send failed")
      }),
      sendBatch: vi.fn(),
    } as any)

    const result = await replayDeadLetterQueue({
      dlq: "DLQ",
      target: "TARGET",
      messages: [makeMessage({ foo: "bar" })],
    })

    expect(result.failed).toBe(1)
    expect(result.replayed).toBe(0)
  })

  it("returns zero counts for empty messages array", async () => {
    const result = await replayDeadLetterQueue({ dlq: "DLQ", target: "TARGET", messages: [] })
    expect(result).toEqual({ replayed: 0, skipped: 0, failed: 0 })
  })
})
