import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"

import { join } from "pathe"
import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { migrate } from "../src/cli/commands/db/migrate"
import { withMigrationLock, clearLockStore } from "../src/runtime/server/utils/lock"
import {
  parseLockDuration,
  acquireMigrationLock,
  releaseMigrationLock,
  forceUnlockMigration,
  safeForceUnlockMigration,
  getMigrationLockStatus,
  clearMigrationLockStore,
  renewMigrationLock,
  setRemoteD1Executor,
  type RemoteD1Executor,
} from "../src/utils/migration-lock"

describe("Distributed Migration Locking", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = join(
      tmpdir(),
      `flare-lock-test-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    )
    mkdirSync(tmpDir, { recursive: true })
    clearMigrationLockStore()
    clearLockStore()
  })

  afterEach(() => {
    clearMigrationLockStore()
    clearLockStore()
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  describe("parseLockDuration", () => {
    it("parses numeric milliseconds directly", () => {
      expect(parseLockDuration(5000)).toBe(5000)
      expect(parseLockDuration(100)).toBe(1000) // minimum clamped to 1000ms
    })

    it("parses time strings across units", () => {
      expect(parseLockDuration("500ms")).toBe(500)
      expect(parseLockDuration("30s")).toBe(30000)
      expect(parseLockDuration("10m")).toBe(600000)
      expect(parseLockDuration("1h")).toBe(3600000)
      expect(parseLockDuration("2d")).toBe(172800000)
    })

    it("defaults to 10 minutes for empty or missing inputs", () => {
      expect(parseLockDuration(undefined)).toBe(600000)
      expect(parseLockDuration("")).toBe(600000)
    })
  })

  describe("acquireMigrationLock & releaseMigrationLock", () => {
    it("successfully acquires lock and releases it", async () => {
      const lockRes = await acquireMigrationLock("analytics", {
        cwd: tmpDir,
        ttl: "5m",
        holder: "worker-1",
      })

      expect(lockRes.acquired).toBe(true)
      expect(lockRes.lock?.token).toBeTruthy()
      expect(lockRes.lock?.holder).toBe("worker-1")
      expect(lockRes.lock?.database).toBe("analytics")

      // Status should reflect locked state
      const status = await getMigrationLockStatus("analytics", { cwd: tmpDir })
      expect(status).not.toBeNull()
      expect(status?.holder).toBe("worker-1")

      // Releasing lock succeeds
      const released = await releaseMigrationLock("analytics", lockRes.lock!.token, { cwd: tmpDir })
      expect(released).toBe(true)

      // Status should now be null (unlocked)
      const afterStatus = await getMigrationLockStatus("analytics", { cwd: tmpDir })
      expect(afterStatus).toBeNull()
    })

    it("blocks concurrent acquisition when lock is held", async () => {
      const lock1 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: "10m",
        holder: "process-A",
      })
      expect(lock1.acquired).toBe(true)

      // Concurrent attempt should fail
      const lock2 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: "10m",
        holder: "process-B",
      })
      expect(lock2.acquired).toBe(false)
      expect(lock2.error).toContain('held by "process-A"')
    })

    it("allows acquisition after TTL expiration", async () => {
      const lock1 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: 10, // 10ms (clamped to 1000ms internally, or simulate expired timestamp)
        holder: "old-process",
      })
      expect(lock1.acquired).toBe(true)

      // Manually expire the lock both in memory and file
      if (lock1.lock) {
        lock1.lock.expiresAt = Date.now() - 1000
        const lockPath = join(tmpDir, ".nuxt", ".migration_DB.lock")
        if (existsSync(lockPath)) {
          writeFileSync(lockPath, JSON.stringify(lock1.lock), "utf8")
        }
      }

      // Next acquisition should succeed as previous expired
      const lock2 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: "5m",
        holder: "new-process",
      })
      expect(lock2.acquired).toBe(true)
      expect(lock2.lock?.holder).toBe("new-process")
    })

    it("forceUnlock clears any existing lock immediately", async () => {
      const lock1 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: "1h",
        holder: "stuck-process",
      })
      expect(lock1.acquired).toBe(true)

      // Force release
      const unlocked = await forceUnlockMigration("DB", { cwd: tmpDir })
      expect(unlocked).toBe(true)

      // Another process can now acquire immediately
      const lock2 = await acquireMigrationLock("DB", {
        cwd: tmpDir,
        ttl: "5m",
        holder: "fresh-process",
      })
      expect(lock2.acquired).toBe(true)
    })
  })

  describe("withMigrationLock runtime helper", () => {
    it("runs callback inside lock and releases afterwards", async () => {
      let executed = false
      const result = await withMigrationLock("core_db", { ttl: "1m" }, async () => {
        executed = true
        return 42
      })

      expect(result).toBe(42)
      expect(executed).toBe(true)

      // Lock should have been released after callback
      let secondExecuted = false
      await withMigrationLock("core_db", async () => {
        secondExecuted = true
      })
      expect(secondExecuted).toBe(true)
    })

    it("releases lock even if callback throws an error", async () => {
      await expect(
        withMigrationLock("fail_db", async () => {
          throw new Error("Migration failed")
        }),
      ).rejects.toThrow("Migration failed")

      // Subsequent acquisition succeeds
      let recovered = false
      await withMigrationLock("fail_db", async () => {
        recovered = true
      })
      expect(recovered).toBe(true)
    })
  })

  describe("CLI Integration: nf db migrate --status lock report", () => {
    it("reports LOCKED and UNLOCKED status across discovered databases", async () => {
      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        mkdirSync(join(tmpDir, "db/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "db/schema.ts"), "export const users = {}")
        writeFileSync(join(tmpDir, "db/migrations/0000_init.sql"), "-- sql")
        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        // 1. Initial status: UNLOCKED
        await (migrate as any).run({
          args: {
            cwd: tmpDir,
            status: true,
          },
        })

        let logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain("Migration Lock: UNLOCKED")

        // 2. Acquire lock manually
        await acquireMigrationLock("DB", { cwd: tmpDir, ttl: "10m", holder: "ci-pipeline" })

        consoleLogSpy.mockClear()
        await (migrate as any).run({
          args: {
            cwd: tmpDir,
            status: true,
          },
        })

        logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain('Migration Lock: LOCKED by "ci-pipeline"')
      } finally {
        consoleLogSpy.mockRestore()
      }
    })
  })

  describe("Remote D1 Atomic Locking & Heartbeat Coordination", () => {
    function createMockD1Database() {
      const dbRows = new Map<string, any>()

      const executor: RemoteD1Executor = async (dbName, sql) => {
        const statements = sql
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean)

        let lastResults: any[] = []

        for (const stmt of statements) {
          if (stmt.startsWith("CREATE TABLE")) {
            continue
          }
          if (stmt.startsWith("INSERT INTO _flare_migration_lock")) {
            const valMatch = stmt.match(
              /VALUES\s*\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i,
            )
            const whereMatch = stmt.match(/WHERE\s+_flare_migration_lock\.expires_at\s*<=\s*(\d+)/i)

            if (valMatch) {
              const [, id, token, holder, acquiredAt, expiresAt, heartbeatAt] = valMatch
              const nowThreshold = whereMatch ? Number(whereMatch[1]) : 0
              const existing = dbRows.get(id)

              if (!existing || existing.expires_at <= nowThreshold) {
                dbRows.set(id, {
                  id,
                  token,
                  holder,
                  acquired_at: Number(acquiredAt),
                  expires_at: Number(expiresAt),
                  heartbeat_at: Number(heartbeatAt),
                })
              }
            }
          } else if (stmt.startsWith("UPDATE _flare_migration_lock")) {
            const hbMatch = stmt.match(
              /SET\s+heartbeat_at\s*=\s*(\d+)\s*,\s*expires_at\s*=\s*(\d+)\s+WHERE\s+id\s*=\s*'([^']+)'\s+AND\s+token\s*=\s*'([^']+)'/i,
            )
            if (hbMatch) {
              const [, hbAt, expAt, id, token] = hbMatch
              const existing = dbRows.get(id)
              if (existing && existing.token === token) {
                existing.heartbeat_at = Number(hbAt)
                existing.expires_at = Number(expAt)
              }
            }
          } else if (stmt.startsWith("SELECT")) {
            const idMatch = stmt.match(/WHERE\s+id\s*=\s*'([^']+)'/i)
            if (idMatch) {
              const id = idMatch[1]
              const row = dbRows.get(id)
              lastResults = row ? [row] : []
            }
          } else if (stmt.startsWith("DELETE FROM _flare_migration_lock")) {
            const tokenMatch = stmt.match(
              /WHERE\s+id\s*=\s*'([^']+)'(?:\s+AND\s+token\s*=\s*'([^']+)')?/i,
            )
            if (tokenMatch) {
              const id = tokenMatch[1]
              const token = tokenMatch[2]
              const existing = dbRows.get(id)
              if (existing && (!token || existing.token === token)) {
                dbRows.delete(id)
              }
            }
          }
        }

        return {
          success: true,
          results: lastResults,
        }
      }

      return { dbRows, executor }
    }

    it("acquires and releases remote D1 lock atomically across processes", async () => {
      const { dbRows, executor } = createMockD1Database()
      setRemoteD1Executor(executor)

      // Process 1 (CI runner A) acquires remote lock
      const lockRes1 = await acquireMigrationLock("DB", {
        remote: true,
        holder: "ci-runner-A",
        ttl: "10m",
      })

      expect(lockRes1.acquired).toBe(true)
      expect(lockRes1.lock?.holder).toBe("ci-runner-A")
      expect(dbRows.get("DB")).toBeDefined()
      expect(dbRows.get("DB").holder).toBe("ci-runner-A")

      // Process 2 (CI runner B / another developer) tries to acquire concurrently
      const lockRes2 = await acquireMigrationLock("DB", {
        remote: true,
        holder: "ci-runner-B",
        ttl: "10m",
      })

      expect(lockRes2.acquired).toBe(false)
      expect(lockRes2.error).toContain('Remote migration lock for "DB" is held by "ci-runner-A"')
      expect(lockRes2.error).toContain("lease expires in")

      // Process 1 finishes and releases
      const released = await releaseMigrationLock("DB", lockRes1.lock!.token, { remote: true })
      expect(released).toBe(true)
      expect(dbRows.get("DB")).toBeUndefined()

      // Process 2 can now acquire successfully
      const lockRes3 = await acquireMigrationLock("DB", {
        remote: true,
        holder: "ci-runner-B",
        ttl: "10m",
      })
      expect(lockRes3.acquired).toBe(true)
      expect(lockRes3.lock?.holder).toBe("ci-runner-B")
    })

    it("heartbeat renewal periodically extends expires_at during long migrations", async () => {
      const { dbRows, executor } = createMockD1Database()
      setRemoteD1Executor(executor)

      const lockRes = await acquireMigrationLock("analytics", {
        remote: true,
        holder: "long-migration-runner",
        ttl: 60_000, // 1m
      })

      expect(lockRes.acquired).toBe(true)
      const initialExpires = dbRows.get("analytics").expires_at
      const initialHeartbeat = dbRows.get("analytics").heartbeat_at

      // Simulate a small time passage and renew
      await new Promise((r) => setTimeout(r, 10))
      await renewMigrationLock("analytics", lockRes.lock!.token, {
        remote: true,
        ttl: 120_000,
      })

      const updated = dbRows.get("analytics")
      expect(updated.heartbeat_at).toBeGreaterThan(initialHeartbeat)
      expect(updated.expires_at).toBeGreaterThan(initialExpires)
    })

    it("refuses --force-unlock when holder is actively heartbeating, unless confirmed", async () => {
      const { dbRows, executor } = createMockD1Database()
      setRemoteD1Executor(executor)

      // Active runner with fresh heartbeat
      await acquireMigrationLock("DB", {
        remote: true,
        holder: "active-deployer (PID 9999)",
        ttl: "10m",
      })

      // Operator runs force-unlock without --force flag
      const unconfirmed = await safeForceUnlockMigration("DB", {
        remote: true,
        forceConfirmed: false,
      })

      expect(unconfirmed.unlocked).toBe(false)
      expect(unconfirmed.error).toContain("Active remote migration in flight")
      expect(unconfirmed.error).toContain('Holder "active-deployer (PID 9999)" sent a heartbeat')
      expect(unconfirmed.error).toContain(
        "Refusing to force-unlock active migration without --force",
      )
      expect(dbRows.get("DB")).toBeDefined() // Still protected!

      // Operator confirms with --force
      const confirmed = await safeForceUnlockMigration("DB", {
        remote: true,
        forceConfirmed: true,
      })

      expect(confirmed.unlocked).toBe(true)
      expect(dbRows.get("DB")).toBeUndefined() // Released!
    })

    it("auto-reclaims an expired remote lock", async () => {
      const { dbRows, executor } = createMockD1Database()
      setRemoteD1Executor(executor)

      // Manually seed an abandoned lock that expired 5 minutes ago
      dbRows.set("DB", {
        id: "DB",
        token: "abandoned-token",
        holder: "dead-runner",
        acquired_at: Date.now() - 600_000,
        expires_at: Date.now() - 300_000, // Expired!
        heartbeat_at: Date.now() - 600_000,
      })

      // Fresh runner attempts acquisition
      const lockRes = await acquireMigrationLock("DB", {
        remote: true,
        holder: "fresh-runner",
        ttl: "10m",
      })

      expect(lockRes.acquired).toBe(true)
      expect(lockRes.lock?.holder).toBe("fresh-runner")
      expect(dbRows.get("DB").token).toBe(lockRes.lock?.token)
    })

    it("nf db migrate --unlock releases the lock cleanly", async () => {
      const { dbRows, executor } = createMockD1Database()
      setRemoteD1Executor(executor)

      // Abandoned lock (stale)
      dbRows.set("DB", {
        id: "DB",
        token: "stale-token",
        holder: "old-pipeline",
        acquired_at: Date.now() - 120_000,
        expires_at: Date.now() + 600_000,
        heartbeat_at: Date.now() - 70_000, // > 60s ago (stale)
      })

      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})
      try {
        mkdirSync(join(tmpDir, "db/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "db/schema.ts"), "export const users = {}")
        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        await (migrate as any).run({
          args: {
            cwd: tmpDir,
            unlock: true,
            remote: true,
          },
        })

        const logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain('Migration lock released for "DB"')
        expect(dbRows.get("DB")).toBeUndefined()
      } finally {
        consoleLogSpy.mockRestore()
      }
    })
  })
})
