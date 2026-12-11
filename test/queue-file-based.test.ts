import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test"

import { defineQueueConfig } from "../src/runtime/queue"
import { discoverQueues } from "../src/utils/queue"

describe("File-Based Queues (flare/queues/)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-queues-test-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("returns empty array when flare/queues/ does not exist", () => {
    expect(discoverQueues([{ cwd: tmpDir }])).toEqual([])
  })

  it("discovers primary flare/queues/index.ts with default binding QUEUE", () => {
    mkdirSync(join(tmpDir, "flare/queues"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/queues/index.ts"),
      `export default defineQueueConfig({
        maxBatchSize: 25,
        maxRetries: 5,
        deadLetterQueue: "main-dlq",
      })`,
    )

    const result = discoverQueues([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "default",
      isPrimary: true,
      binding: "QUEUE",
      maxBatchSize: 25,
      maxRetries: 5,
      deadLetterQueue: "main-dlq",
    })
  })

  it("discovers secondary flare/queues/emails.ts with EMAILS_QUEUE binding", () => {
    mkdirSync(join(tmpDir, "flare/queues"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/queues/emails.ts"),
      `export default defineQueueConfig({
        queue: "transactional-emails",
        maxBatchSize: 50,
        maxBatchTimeout: 10,
        maxConcurrency: 4,
        retryDelay: 30,
        deliveryDelay: 5,
      })`,
    )

    const result = discoverQueues([{ cwd: tmpDir }])
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({
      name: "emails",
      isPrimary: false,
      binding: "EMAILS_QUEUE",
      queueName: "transactional-emails",
      maxBatchSize: 50,
      maxBatchTimeout: 10,
      maxConcurrency: 4,
      retryDelay: 30,
      deliveryDelay: 5,
    })
  })

  it("supports custom binding override in defineQueueConfig", () => {
    mkdirSync(join(tmpDir, "flare/queues"), { recursive: true })
    writeFileSync(
      join(tmpDir, "flare/queues/webhooks.ts"),
      `export default defineQueueConfig({
        binding: "CUSTOM_WEBHOOK_QUEUE",
      })`,
    )

    const result = discoverQueues([{ cwd: tmpDir }])
    expect(result[0]?.binding).toBe("CUSTOM_WEBHOOK_QUEUE")
    expect(result[0]?.queueName).toBe("webhooks")
  })

  it("defineQueueConfig is a typed identity passthrough", () => {
    const cfg = defineQueueConfig<{ id: string }>({ maxBatchSize: 20, maxRetries: 3 })
    expect(cfg).toEqual({ maxBatchSize: 20, maxRetries: 3 })
  })

  it("discovers queues from options.queue string[] and Record", () => {
    const fromArray = discoverQueues([{ cwd: tmpDir }], { queue: ["emails", "webhooks"] })
    expect(fromArray).toHaveLength(2)
    expect(fromArray.map((q) => q.binding)).toEqual(["EMAILS_QUEUE", "WEBHOOKS_QUEUE"])

    const fromRecord = discoverQueues([{ cwd: tmpDir }], {
      queue: {
        emails: { binding: "MAIL_Q", maxRetries: 7 },
      },
    })
    expect(fromRecord).toHaveLength(1)
    expect(fromRecord[0]?.binding).toBe("MAIL_Q")
    expect(fromRecord[0]?.maxRetries).toBe(7)
  })
})
