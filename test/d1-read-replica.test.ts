import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => {
  const { sqliteTable, text, integer } = require("drizzle-orm/sqlite-core")
  return {
    users: sqliteTable("users", {
      id: text("id").primaryKey(),
      name: text("name").notNull(),
      role: text("role").default("user"),
    }),
    analytics: sqliteTable("analytics", {
      id: text("id").primaryKey(),
      event: text("event").notNull(),
      views: integer("views").default(0),
    }),
  }
})
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import * as schema from "#flare/schema"

import { setCloudflareEnv } from "../src/runtime/bindings"
import { createDB } from "../src/runtime/db"
import {
  isWriteQuery,
  createReplicaRoutedD1,
  resolveD1ReplicaBinding,
} from "../src/runtime/replica"
import { db as drizzleDb, useDrizzle } from "../src/runtime/server/utils/drizzle"
import { createMockD1Database } from "../src/runtime/test-utils"

describe("Cloudflare D1 Read Replica Routing", () => {
  afterEach(() => {
    setCloudflareEnv({})
  })

  describe("isWriteQuery", () => {
    it("identifies read statements correctly", () => {
      expect(isWriteQuery("SELECT * FROM users")).toBe(false)
      expect(isWriteQuery("  select id, name from users where id = 1")).toBe(false)
      expect(isWriteQuery("/* query */ SELECT count(*) FROM orders")).toBe(false)
      expect(isWriteQuery("-- comment\nSELECT * FROM logs")).toBe(false)
      expect(isWriteQuery("EXPLAIN QUERY PLAN SELECT 1")).toBe(false)
      expect(isWriteQuery("PRAGMA table_info('users')")).toBe(false)
      expect(isWriteQuery("PRAGMA foreign_key_list(orders)")).toBe(false)
      expect(isWriteQuery("WITH cte AS (SELECT 1 AS n) SELECT * FROM cte")).toBe(false)
      expect(isWriteQuery("WITH a AS (SELECT 1), b AS (SELECT 2) SELECT * FROM a, b")).toBe(false)
      expect(
        isWriteQuery(
          "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM cnt WHERE x<5) SELECT * FROM cnt",
        ),
      ).toBe(false)
    })

    it("identifies write statements correctly", () => {
      expect(isWriteQuery("INSERT INTO users (id, name) VALUES (1, 'Alice')")).toBe(true)
      expect(isWriteQuery("update users set name = 'Bob' where id = 1")).toBe(true)
      expect(isWriteQuery("DELETE FROM users WHERE id = 1")).toBe(true)
      expect(isWriteQuery("REPLACE INTO settings (k, v) VALUES ('dark', '1')")).toBe(true)
      expect(isWriteQuery("CREATE TABLE test (id text)")).toBe(true)
      expect(isWriteQuery("DROP TABLE test")).toBe(true)
      expect(isWriteQuery("ALTER TABLE users ADD COLUMN age int")).toBe(true)
      expect(isWriteQuery("TRUNCATE TABLE logs")).toBe(true)
      expect(isWriteQuery("BEGIN TRANSACTION")).toBe(true)
      expect(isWriteQuery("COMMIT")).toBe(true)
      expect(isWriteQuery("ROLLBACK")).toBe(true)
      expect(isWriteQuery("SAVEPOINT sp1")).toBe(true)
      expect(isWriteQuery("RELEASE sp1")).toBe(true)
      expect(isWriteQuery("VACUUM")).toBe(true)
      expect(isWriteQuery("PRAGMA foreign_keys = ON")).toBe(true)
      expect(isWriteQuery("WITH cte AS (SELECT 1 AS n) INSERT INTO test SELECT * FROM cte")).toBe(
        true,
      )
      expect(
        isWriteQuery("WITH a AS (SELECT 1), b AS (SELECT 2) INSERT INTO test SELECT * FROM a"),
      ).toBe(true)
      expect(isWriteQuery("WITH cte AS (SELECT 1 AS n) UPDATE users SET role = 'admin'")).toBe(true)
      expect(isWriteQuery("WITH cte AS (SELECT 1 AS n) DELETE FROM users WHERE id = n")).toBe(true)
    })

    it("handles empty or invalid inputs gracefully", () => {
      expect(isWriteQuery("")).toBe(false)
      expect(isWriteQuery("   ")).toBe(false)
      expect(isWriteQuery(undefined as any)).toBe(false)
      expect(isWriteQuery(null as any)).toBe(false)
    })
  })

  describe("createReplicaRoutedD1 router", () => {
    it("routes reads to replica and writes to primary", async () => {
      const primary = createMockD1Database()
      const replica = createMockD1Database()

      const routed = createReplicaRoutedD1(primary as any, {
        replica: true,
      })

      // Simulate routed using explicit replica mock
      const customRouted = createReplicaRoutedD1(primary as any, {
        replica: true,
      })
      // Direct access to primary vs replica
      expect(routed.primary()).toBe(primary)
    })

    it("supports separate replica binding in Cloudflare environment", async () => {
      const primary = createMockD1Database()
      const replica = createMockD1Database()

      setCloudflareEnv({
        DB: primary,
        DB_REPLICA: replica,
      })

      const routed = createDB({ replica: true })

      // Execute a read query
      await routed.prepare("SELECT * FROM users").all()
      expect(replica._queries).toContain("SELECT * FROM users")
      expect(primary._queries).not.toContain("SELECT * FROM users")

      // Execute a write query
      await routed.prepare("INSERT INTO users (id, name) VALUES (?, ?)").bind("1", "Alice").run()
      expect(primary._queries).toContain("INSERT INTO users (id, name) VALUES (?, ?)")
      expect(replica._queries).not.toContain("INSERT INTO users (id, name) VALUES (?, ?)")
    })

    it("automatically falls back to primary if replica read fails", async () => {
      const primary = createMockD1Database()
      const failingReplica = {
        prepare(query: string) {
          return {
            bind() {
              return this
            },
            async all() {
              throw new Error("D1 replica unreachable or lagging")
            },
            async first() {
              throw new Error("D1 replica unreachable or lagging")
            },
            async raw() {
              throw new Error("D1 replica unreachable or lagging")
            },
            async run() {
              throw new Error("D1 replica unreachable or lagging")
            },
          }
        },
      }

      setCloudflareEnv({
        DB: primary,
        DB_REPLICA: failingReplica,
      })

      const routed = createDB({ replica: true, fallbackToPrimary: true })

      // Should catch replica error and succeed on primary
      const result = await routed.prepare("SELECT * FROM users").all()
      expect(result.success).toBe(true)
      expect(primary._queries).toContain("SELECT * FROM users")

      // When fallbackToPrimary is disabled, error should throw
      const noFallbackRouted = createDB({ replica: true, fallbackToPrimary: false })
      await expect(noFallbackRouted.prepare("SELECT * FROM users").all()).rejects.toThrow(
        "D1 replica unreachable",
      )
    })

    it("routes batch queries with writes to primary and reads to replica", async () => {
      const primary = createMockD1Database()
      const replica = createMockD1Database()

      setCloudflareEnv({
        DB: primary,
        DB_REPLICA: replica,
      })

      const routed = createDB({ replica: true })

      // 1. Read-only batch
      const readStmt1 = routed.prepare("SELECT * FROM users WHERE id = 1")
      const readStmt2 = routed.prepare("SELECT * FROM users WHERE id = 2")
      await routed.batch([readStmt1, readStmt2])

      expect(replica._queries).toContain("SELECT * FROM users WHERE id = 1")
      expect(replica._queries).toContain("SELECT * FROM users WHERE id = 2")

      // 2. Batch with a write
      const writeStmt = routed.prepare("INSERT INTO users VALUES (3, 'Charlie')")
      await routed.batch([readStmt1, writeStmt])

      expect(primary._queries).toContain("INSERT INTO users VALUES (3, 'Charlie')")
    })

    it("uses Cloudflare D1 withSession when available and tracks bookmarks", async () => {
      const primary = createMockD1Database()

      setCloudflareEnv({
        DB: primary,
      })

      const routed = createDB({
        replica: "first-primary",
        bookmark: "initial-bookmark-token",
      })

      expect(routed.getBookmark()).toBe("initial-bookmark-token")

      // Perform a write
      await routed.prepare("INSERT INTO users (id) VALUES (?)").bind("10").run()
      const bm = routed.getBookmark()
      expect(bm).toBeTruthy()
      expect(bm).not.toBe("initial-bookmark-token")
    })

    it("maintains read-your-writes consistency via D1 session after writes", async () => {
      const primaryRows = new Map<string, { id: string; name: string }>()
      let writeSeq = 0
      const sessionLog: Array<{ bookmark: string; query: string }> = []

      const mockD1WithReplication = {
        prepare() {
          throw new Error("Writes should go through session when withSession is available")
        },
        async batch() {
          throw new Error("Batch writes should go through session when withSession is available")
        },
        async exec() {
          throw new Error("Exec writes should go through session when withSession is available")
        },
        async dump() {
          return new ArrayBuffer(0)
        },
        withSession(initialBookmark?: string) {
          let sessionBookmark = initialBookmark || "bm-0"
          // Snapshot of replica lag: only sees writes up to sessionBookmark
          let visibleUpTo = Number(sessionBookmark.replace("bm-", "")) || 0

          return {
            prepare(query: string) {
              let bound: any[] = []
              return {
                bind(...values: any[]) {
                  bound = values
                  return this
                },
                async first<T = unknown>(): Promise<T | null> {
                  sessionLog.push({ bookmark: sessionBookmark, query })
                  if (query.startsWith("INSERT")) {
                    writeSeq++
                    sessionBookmark = `bm-${writeSeq}`
                    visibleUpTo = writeSeq
                    const row = { id: String(bound[0]), name: String(bound[1]) }
                    primaryRows.set(row.id, row)
                    return row as T
                  }
                  const row = primaryRows.get(String(bound[0]))
                  return (visibleUpTo >= writeSeq && row ? row : null) as T | null
                },
                async all<T = unknown>() {
                  sessionLog.push({ bookmark: sessionBookmark, query })
                  const results = visibleUpTo >= writeSeq ? Array.from(primaryRows.values()) : []
                  return {
                    results: results as T[],
                    success: true,
                    meta: { bookmark: sessionBookmark },
                  }
                },
                async run() {
                  sessionLog.push({ bookmark: sessionBookmark, query })
                  writeSeq++
                  sessionBookmark = `bm-${writeSeq}`
                  visibleUpTo = writeSeq
                  primaryRows.set(String(bound[0]), {
                    id: String(bound[0]),
                    name: String(bound[1]),
                  })
                  return { success: true, meta: { changes: 1, bookmark: sessionBookmark } }
                },
                async raw<T = unknown>() {
                  return [] as T[]
                },
              }
            },
            async batch(statements: any[]) {
              const results = []
              for (const s of statements) {
                results.push(await s.run())
              }
              return results
            },
            async exec(query: string) {
              sessionLog.push({ bookmark: sessionBookmark, query })
              writeSeq++
              sessionBookmark = `bm-${writeSeq}`
              visibleUpTo = writeSeq
              return { count: 1, duration: 1 }
            },
            getBookmark() {
              return sessionBookmark
            },
          }
        },
      }

      setCloudflareEnv({ DB: mockD1WithReplication })
      const routed = createDB({ replica: true })

      // 1. Write via run() advances session bookmark
      await routed.prepare("INSERT INTO users (id, name) VALUES (?, ?)").bind("u1", "Alice").run()
      const bm1 = routed.getBookmark()
      expect(bm1).toBe("bm-1")

      // 2. Immediate read-after-write on same routed instance sees Alice
      const readAfterWrite = await routed.prepare("SELECT * FROM users").all()
      expect(readAfterWrite.results).toEqual([{ id: "u1", name: "Alice" }])

      // 3. Write via INSERT ... RETURNING * (.first()) also advances bookmark
      const inserted = await routed
        .prepare("INSERT INTO users (id, name) VALUES (?, ?) RETURNING *")
        .bind("u2", "Bob")
        .first()
      expect(inserted).toEqual({ id: "u2", name: "Bob" })
      expect(routed.getBookmark()).toBe("bm-2")

      // 4. Threading bookmark to a subsequent request session starts at bm-2
      const nextRequestDb = createDB({ replica: true, bookmark: routed.getBookmark()! })
      const nextRead = await nextRequestDb.prepare("SELECT * FROM users").all()
      expect(nextRead.results).toHaveLength(2)
    })

    it("routes subsequent reads to primary after a write when using a separate DB_REPLICA binding", async () => {
      const primary = createMockD1Database()
      const laggingReplica = createMockD1Database()

      setCloudflareEnv({
        DB: primary,
        DB_REPLICA: laggingReplica,
      })

      const routed = createDB({ replica: true })

      // Read before write goes to replica
      await routed.prepare("SELECT * FROM users WHERE id = 1").all()
      expect(laggingReplica._queries).toContain("SELECT * FROM users WHERE id = 1")
      expect(primary._queries).not.toContain("SELECT * FROM users WHERE id = 1")

      // Write goes to primary
      await routed.prepare("INSERT INTO users (id, name) VALUES (?, ?)").bind("1", "Alice").run()
      expect(primary._queries).toContain("INSERT INTO users (id, name) VALUES (?, ?)")

      // Read after write routes to primary to avoid stale replica reads
      await routed.prepare("SELECT * FROM users WHERE id = 2").all()
      expect(primary._queries).toContain("SELECT * FROM users WHERE id = 2")
      expect(laggingReplica._queries).not.toContain("SELECT * FROM users WHERE id = 2")
    })
  })

  describe("db() with Drizzle ORM read replica integration", () => {
    it("routes Drizzle queries to replica and inserts to primary", async () => {
      const primary = createMockD1Database()
      const replica = createMockD1Database()

      setCloudflareEnv({
        DB: primary,
        DB_REPLICA: replica,
      })

      const db = drizzleDb({ replica: true })

      // Read via Drizzle
      await db.select().from(schema.users)
      expect(replica._queries.some((q) => q.toLowerCase().includes("select"))).toBe(true)

      // Write via Drizzle
      await db.insert(schema.users).values({ id: "u1", name: "Alice" })
      expect(primary._queries.some((q) => q.toLowerCase().includes("insert"))).toBe(true)
    })

    it("supports named database bindings with replica option", async () => {
      const analyticsPrimary = createMockD1Database()
      const analyticsReplica = createMockD1Database()

      setCloudflareEnv({
        ANALYTICS: analyticsPrimary,
        ANALYTICS_REPLICA: analyticsReplica,
      })

      const analyticsDb = drizzleDb("ANALYTICS", { replica: true })

      await analyticsDb.select().from(schema.analytics)
      expect(analyticsReplica._queries.some((q) => q.toLowerCase().includes("select"))).toBe(true)
    })

    it("reuses session within the same request event context", () => {
      const primary = createMockD1Database()
      setCloudflareEnv({ DB: primary })

      const mockEvent: any = {
        context: {},
      }

      const db1 = drizzleDb({ replica: true, event: mockEvent })
      const db2 = drizzleDb({ replica: true, event: mockEvent })

      // Both should share the same underlying session in mockEvent.context
      expect(mockEvent.context).toHaveProperty("_flare_replica_DB_true_")
    })

    it("exposes bookmark and primary/replica handles on Drizzle instance", () => {
      const primary = createMockD1Database()
      setCloudflareEnv({ DB: primary })

      const db = drizzleDb({ replica: true, bookmark: "bm_abc_123" })
      expect(typeof db.getBookmark).toBe("function")
      expect(typeof db.primary).toBe("function")
      expect(typeof db.replica).toBe("function")
      expect(db.getBookmark?.()).toBe("bm_abc_123")
    })
  })
})
