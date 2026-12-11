import { describe, it, expect, beforeEach, vi } from "vite-plus/test"

import { setCloudflareEnv } from "../src/runtime/bindings"
import {
  acquireLock,
  releaseLock,
  withLock,
  clearLockStore,
  LockConflictError,
} from "../src/runtime/server/utils/lock"
import { defineScheduledTask } from "../src/runtime/server/utils/scheduled-task"

describe("Edge Cron Distributed Locks & Overlap Prevention", () => {
  beforeEach(() => {
    clearLockStore()
    setCloudflareEnv({})
  })

  // ── 1. acquireLock & releaseLock ──────────────────────────────────────────────

  describe("acquireLock and releaseLock", () => {
    it("acquires a lock and returns a valid handle", async () => {
      const handle = await acquireLock("resource:orders", { ttl: "1 minute" })
      expect(handle).not.toBeNull()
      expect(handle?.key).toBe("resource:orders")
      expect(handle?.token).toBeDefined()
      expect(handle?.expiresAt).toBeGreaterThan(Date.now())
    })

    it("prevents acquiring the same lock while held", async () => {
      const handle1 = await acquireLock("resource:billing", { ttl: "1 minute" })
      expect(handle1).not.toBeNull()

      // Second attempt while held should return null
      const handle2 = await acquireLock("resource:billing", { ttl: "1 minute" })
      expect(handle2).toBeNull()
    })

    it("throws LockConflictError when onConflict: 'throw'", async () => {
      await acquireLock("resource:critical", { ttl: "1 minute" })

      await expect(acquireLock("resource:critical", { onConflict: "throw" })).rejects.toThrow(
        LockConflictError,
      )
    })

    it("allows re-acquiring after releaseLock", async () => {
      const handle = await acquireLock("resource:sync", { ttl: "1 minute" })
      expect(handle).not.toBeNull()

      const released = await releaseLock("resource:sync", handle!.token)
      expect(released).toBe(true)

      const handle2 = await acquireLock("resource:sync", { ttl: "1 minute" })
      expect(handle2).not.toBeNull()
    })

    it("does not release lock if token does not match", async () => {
      const handle = await acquireLock("resource:secure", { ttl: "1 minute" })
      expect(handle).not.toBeNull()

      const released = await releaseLock("resource:secure", "wrong-token")
      expect(released).toBe(false)

      // Lock should still be held
      const handle2 = await acquireLock("resource:secure")
      expect(handle2).toBeNull()
    })

    it("allows re-acquiring after lock expires automatically (TTL)", async () => {
      // 10ms TTL
      await acquireLock("resource:ephemeral", { ttl: 10 })

      // Wait 25ms for TTL expiration
      await new Promise((r) => setTimeout(r, 25))

      const handle2 = await acquireLock("resource:ephemeral", { ttl: "1 minute" })
      expect(handle2).not.toBeNull()
    })
  })

  // ── 2. withLock ───────────────────────────────────────────────────────────────

  describe("withLock", () => {
    it("executes the callback and releases the lock automatically", async () => {
      let executed = false

      const result = await withLock("job:metrics", { ttl: "30s" }, async () => {
        executed = true
        return "metrics_collected"
      })

      expect(result).toBe("metrics_collected")
      expect(executed).toBe(true)

      // Lock should be released immediately after execution
      const handle = await acquireLock("job:metrics")
      expect(handle).not.toBeNull()
    })

    it("returns null if the lock is already held", async () => {
      const blocker = await acquireLock("job:exclusive")
      expect(blocker).not.toBeNull()

      let called = false
      const result = await withLock("job:exclusive", async () => {
        called = true
        return "should_not_run"
      })

      expect(result).toBeNull()
      expect(called).toBe(false)
    })

    it("releases the lock even if the callback throws", async () => {
      await expect(
        withLock("job:failing", async () => {
          throw new Error("Execution crash")
        }),
      ).rejects.toThrow("Execution crash")

      // Lock should still be cleanly released
      const handle = await acquireLock("job:failing")
      expect(handle).not.toBeNull()
    })
  })

  // ── 3. defineScheduledTask with lock ──────────────────────────────────────────

  describe("defineScheduledTask Overlap Prevention", () => {
    it("skips overlapping execution when lock: true", async () => {
      let executionCount = 0

      const task = defineScheduledTask({
        meta: { name: "inventory_sync" },
        cron: "*/5 * * * *",
        lock: true,
        async run() {
          executionCount++
          // Simulate ongoing slow job
          await new Promise((r) => setTimeout(r, 80))
          return { synced: true }
        },
      })

      // Run 1 begins
      const run1Promise = task.run({})

      // Run 2 arrives while Run 1 is still in flight (overlap)
      await new Promise((r) => setTimeout(r, 10))
      const run2Result = await task.run({})

      // Run 2 should be skipped gracefully
      expect(run2Result).toEqual({
        skipped: true,
        reason: "locked",
        key: "cron:lock:inventory_sync",
      })

      // Wait for Run 1 to complete
      const run1Result = await run1Promise
      expect(run1Result).toEqual({ synced: true })
      expect(executionCount).toBe(1)

      // Run 3 arrives after Run 1 has completed — should run normally
      const run3Result = await task.run({})
      expect(run3Result).toEqual({ synced: true })
      expect(executionCount).toBe(2)
    })

    it("throws an error when onConflict: 'throw' is configured", async () => {
      const task = defineScheduledTask({
        meta: { name: "critical_backup" },
        cron: "0 0 * * *",
        lock: { onConflict: "throw" },
        async run() {
          await new Promise((r) => setTimeout(r, 80))
          return "done"
        },
      })

      const run1 = task.run({})
      await new Promise((r) => setTimeout(r, 10))

      await expect(task.run({})).rejects.toThrow(
        '[flare:cron] Scheduled task "critical_backup" is already running',
      )

      await run1
    })

    it("supports custom key and custom ttl in defineScheduledTask", async () => {
      const task = defineScheduledTask({
        cron: "0 * * * *",
        lock: { key: "custom:daily:settle", ttl: "1 hour" },
        async run() {
          return { settled: true }
        },
      })

      // Manually occupy the custom lock
      const handle = await acquireLock("custom:daily:settle")
      expect(handle).not.toBeNull()

      const result = await task.run({})
      expect(result).toEqual({
        skipped: true,
        reason: "locked",
        key: "custom:daily:settle",
      })

      await releaseLock("custom:daily:settle", handle!.token)
    })
  })

  // ── 4. Cloudflare KV Mock Integration ─────────────────────────────────────────

  describe("Cloudflare KV Distributed Lock Integration", () => {
    it("coordinates lock across Cloudflare KV binding", async () => {
      const kvStore = new Map<string, string>()

      const mockKv = {
        get: vi.fn(async (k: string) => kvStore.get(k) || null),
        put: vi.fn(async (k: string, v: string) => {
          kvStore.set(k, v)
        }),
        delete: vi.fn(async (k: string) => {
          kvStore.delete(k)
        }),
      }

      setCloudflareEnv({ KV: mockKv })

      const handle = await acquireLock("shared:cluster", { ttl: "2 minutes" })
      expect(handle).not.toBeNull()
      expect(mockKv.put).toHaveBeenCalledWith(
        "__flare_lock:shared:cluster",
        handle?.token,
        expect.objectContaining({ expirationTtl: 120 }),
      )

      // Release should delete from KV
      await releaseLock("shared:cluster", handle!.token)
      expect(mockKv.delete).toHaveBeenCalledWith("__flare_lock:shared:cluster")
    })
  })
})
