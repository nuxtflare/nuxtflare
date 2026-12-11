import { mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, vi, beforeEach, afterEach } from "vite-plus/test"

// Mock virtual modules before any server imports
vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { defineQueueConsumer, defineQueue, queues } from "../src/runtime"
import { createMockQueue, createEdgeTestContext } from "../src/runtime/test-utils"
import { findQueueFiles } from "../src/utils/queue"

describe("Cloudflare Queue Consumer Runtime (defineQueueConsumer)", () => {
  let edge: ReturnType<typeof createEdgeTestContext>

  beforeEach(() => {
    edge = createEdgeTestContext()
  })

  afterEach(() => {
    edge.cleanup()
  })

  describe("createMockQueue & simulateBatch", () => {
    it("publishes messages and simulates batches", async () => {
      const q = createMockQueue<{ orderId: string }>("orders-queue")

      await q.send({ orderId: "ord_1" }, { delaySeconds: 10 })
      await q.sendBatch([{ body: { orderId: "ord_2" } }, { body: { orderId: "ord_3" } }])

      expect(q._messages.length).toBe(3)
      expect(q._messages[0].body).toEqual({ orderId: "ord_1" })
      expect(q._messages[0].options?.delaySeconds).toBe(10)
      expect(q._batches.length).toBe(1)

      const batch = q.simulateBatch({
        queue: "orders-queue",
        messages: [{ id: "m1", body: { orderId: "ord_1" } }],
      })

      expect(batch.queue).toBe("orders-queue")
      expect(batch.messages.length).toBe(1)
      expect(batch.messages[0].body).toEqual({ orderId: "ord_1" })
      expect(batch.messages[0].attempts).toBe(1)
    })
  })

  describe("Message-by-Message Handler with Automatic Acknowledgment", () => {
    it("processes messages and automatically calls ack() on success", async () => {
      const processed: string[] = []

      const consumer = defineQueueConsumer<{ task: string }>({
        async handler(msg, ctx) {
          processed.push(msg.body.task)
          expect(ctx.queue).toBe("test-queue")
          expect(typeof ctx.ack).toBe("function")
          expect(typeof ctx.retry).toBe("function")
        },
      })

      const batch = edge.queue.simulateBatch({
        queue: "test-queue",
        messages: [
          { id: "m1", body: { task: "email_welcome" } },
          { id: "m2", body: { task: "sync_stripe" } },
        ],
      })

      await consumer(batch, edge.env)

      expect(processed).toEqual(["email_welcome", "sync_stripe"])
      expect((batch.messages[0] as any)._isAcked).toBe(true)
      expect((batch.messages[1] as any)._isAcked).toBe(true)
      expect((batch.messages[0] as any)._isRetried).toBe(false)
    })

    it("respects manual ack() without duplicating acknowledgment", async () => {
      let manualAckCount = 0

      const consumer = defineQueueConsumer<{ id: number }>({
        async handler(msg, ctx) {
          ctx.ack()
          manualAckCount++
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [{ id: "m1", body: { id: 1 } }],
      })

      await consumer(batch, edge.env)
      expect(manualAckCount).toBe(1)
      expect((batch.messages[0] as any)._isAcked).toBe(true)
    })

    it("respects manual retry() and skips auto-ack", async () => {
      const consumer = defineQueueConsumer<{ id: number }>({
        async handler(msg, ctx) {
          ctx.retry({ delaySeconds: 30 })
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [{ id: "m1", body: { id: 1 } }],
      })

      await consumer(batch, edge.env)
      expect((batch.messages[0] as any)._isAcked).toBe(false)
      expect((batch.messages[0] as any)._isRetried).toBe(true)
      expect((batch.messages[0] as any)._retryOptions).toEqual({ delaySeconds: 30 })
    })
  })

  describe("Automatic Batch Chunking", () => {
    it("processes messages in controlled chunks according to batchSize", async () => {
      let activeConcurrent = 0
      let maxObservedConcurrent = 0

      const consumer = defineQueueConsumer<number>({
        batchSize: 2, // Concurrency limited to 2
        async handler() {
          activeConcurrent++
          maxObservedConcurrent = Math.max(maxObservedConcurrent, activeConcurrent)
          await new Promise((r) => setTimeout(r, 10))
          activeConcurrent--
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [
          { id: "1", body: 1 },
          { id: "2", body: 2 },
          { id: "3", body: 3 },
          { id: "4", body: 4 },
          { id: "5", body: 5 },
        ],
      })

      await consumer(batch, edge.env)
      expect(maxObservedConcurrent).toBeLessThanOrEqual(2)
      for (const m of batch.messages) {
        expect((m as any)._isAcked).toBe(true)
      }
    })
  })

  describe("Retry Tracking & Exponential Backoff", () => {
    it("automatically requests retry when handler throws and attempts < maxRetries", async () => {
      const consumer = defineQueueConsumer({
        maxRetries: 3,
        retryDelaySeconds: (attempt) => attempt * 15,
        async handler() {
          throw new Error("Temporary DB failure")
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [{ id: "err-1", body: {}, attempts: 1 }],
      })

      await consumer(batch, edge.env)

      const msg = batch.messages[0] as any
      expect(msg._isRetried).toBe(true)
      expect(msg._retryOptions).toEqual({ delaySeconds: 15 })
      expect(msg._isAcked).toBe(false)
    })

    it("uses fixed retryDelaySeconds if number is provided", async () => {
      const consumer = defineQueueConsumer({
        maxRetries: 3,
        retryDelaySeconds: 45,
        async handler() {
          throw new Error("Temporary rate limit")
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [{ id: "err-2", body: {}, attempts: 2 }],
      })

      await consumer(batch, edge.env)

      const msg = batch.messages[0] as any
      expect(msg._isRetried).toBe(true)
      expect(msg._retryOptions).toEqual({ delaySeconds: 45 })
    })
  })

  describe("Dead Letter Queue (DLQ) Routing", () => {
    it("routes message to deadLetterQueue and acks original message when attempts >= maxRetries", async () => {
      const dlqQueue = createMockQueue("ORDERS_DLQ")
      const testEdge = createEdgeTestContext({
        bindings: {
          ORDERS_DLQ: dlqQueue,
        },
      })

      const onDeadLetterSpy = vi.fn()

      const consumer = defineQueueConsumer({
        maxRetries: 3,
        deadLetterQueue: "ORDERS_DLQ",
        onDeadLetter: onDeadLetterSpy,
        async handler() {
          throw new Error("Corrupted payload")
        },
      })

      const batch = testEdge.queue.simulateBatch({
        queue: "ORDERS_QUEUE",
        messages: [
          {
            id: "dead-1",
            body: { orderId: "ord_failed" },
            attempts: 3, // Already reached maxRetries
          },
        ],
      })

      await consumer(batch, testEdge.env)

      const msg = batch.messages[0] as any
      // Must NOT retry
      expect(msg._isRetried).toBe(false)
      // Must acknowledge original message to remove it from incoming queue
      expect(msg._isAcked).toBe(true)

      // Must have sent to DLQ
      expect(dlqQueue._messages.length).toBe(1)
      expect(dlqQueue._messages[0].body).toMatchObject({
        originalId: "dead-1",
        queue: "ORDERS_QUEUE",
        body: { orderId: "ord_failed" },
        attempts: 3,
        reason: "Corrupted payload",
      })

      // onDeadLetter callback was invoked
      expect(onDeadLetterSpy).toHaveBeenCalledWith(
        expect.objectContaining({ id: "dead-1" }),
        expect.any(Error),
        expect.anything(),
      )

      testEdge.cleanup()
    })
  })

  describe("Batch Handler Mode", () => {
    it("delegates to batchHandler when provided", async () => {
      let batchHandled = false

      const consumer = defineQueueConsumer({
        async batchHandler(batch, _ctx) {
          expect(batch.messages.length).toBe(2)
          batch.ackAll()
          batchHandled = true
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [
          { id: "b1", body: {} },
          { id: "b2", body: {} },
        ],
      })

      await consumer(batch, edge.env)
      expect(batchHandled).toBe(true)
      expect((batch.messages[0] as any)._isAcked).toBe(true)
      expect((batch.messages[1] as any)._isAcked).toBe(true)
    })
  })

  describe("Queue Name Filtering & Execution Context", () => {
    it("ignores batch if consumer is configured for a different queue", async () => {
      let called = false

      const consumer = defineQueueConsumer({
        queue: "target-queue",
        async handler() {
          called = true
        },
      })

      const batch = edge.queue.simulateBatch({
        queue: "other-queue",
        messages: [{ id: "1", body: {} }],
      })

      await consumer(batch, edge.env)
      expect(called).toBe(false)
      expect((batch.messages[0] as any)._isAcked).toBe(false)
    })

    it("forwards ExecutionContext waitUntil calls", async () => {
      const waitUntilPromise = Promise.resolve("done")
      const mockCtx = {
        waitUntil: vi.fn(),
      }

      const consumer = defineQueueConsumer({
        async handler(_msg, ctx) {
          ctx.waitUntil(waitUntilPromise)
        },
      })

      const batch = edge.queue.simulateBatch({
        messages: [{ id: "1", body: {} }],
      })

      await consumer(batch, edge.env, mockCtx)
      expect(mockCtx.waitUntil).toHaveBeenCalledWith(waitUntilPromise)
    })
  })

  describe("queues dynamic proxy & defineQueue (Void Cloud parity)", () => {
    it("queues.<name>.send sends directly to the targeted queue binding", async () => {
      const emailQueue = createMockQueue("emails")
      edge.env["emails"] = emailQueue

      await queues.emails.send({ to: "alice@example.com", subject: "Welcome!" })
      expect(emailQueue._messages.length).toBe(1)
      expect(emailQueue._messages[0].body).toEqual({
        to: "alice@example.com",
        subject: "Welcome!",
      })
    })

    it("defineQueue supports (batch, env) function signature", async () => {
      const processed: string[] = []
      const consumer = defineQueue<string>(async (batch, env) => {
        for (const msg of batch.messages) {
          processed.push(msg.body)
          msg.ack()
        }
      })

      const batch = edge.queue.simulateBatch({
        messages: [
          { id: "1", body: "first" },
          { id: "2", body: "second" },
        ],
      })

      await consumer(batch, edge.env)
      expect(processed).toEqual(["first", "second"])
    })
  })

  describe("findQueueFiles Discovery Helper", () => {
    it("discovers server/queue.ts and server/queues/*.ts files", () => {
      const testDir = join(tmpdir(), `flare-queue-test-${Date.now()}`)
      const queuesDir = join(testDir, "server", "queues")
      mkdirSync(queuesDir, { recursive: true })

      writeFileSync(join(testDir, "server", "queue.ts"), "export default {}", "utf8")
      writeFileSync(join(queuesDir, "orders.ts"), "export default {}", "utf8")
      writeFileSync(join(queuesDir, "notifications.ts"), "export default {}", "utf8")

      try {
        const discovered = findQueueFiles([{ cwd: testDir }])
        expect(discovered.length).toBe(3)
        const fileNames = discovered.map((p) => p.split(/[\\/]/).pop())
        expect(fileNames).toContain("queue.ts")
        expect(fileNames).toContain("orders.ts")
        expect(fileNames).toContain("notifications.ts")
      } finally {
        if (existsSync(testDir)) {
          rmSync(testDir, { recursive: true, force: true })
        }
      }
    })
  })
})
