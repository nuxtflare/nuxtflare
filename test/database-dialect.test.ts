import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { setCloudflareEnv } from "../src/runtime/bindings"
import { detectDatabaseDialect, getDatabaseInfo } from "../src/runtime/db"
import { createDrizzle } from "../src/runtime/drizzle"
import { createMockD1Database } from "../src/runtime/test-utils"

describe("Database Dialect Auto-Inference (Void Parity)", () => {
  const origEnv = process.env.DATABASE_URL

  afterEach(() => {
    if (origEnv !== undefined) {
      process.env.DATABASE_URL = origEnv
    } else {
      delete process.env.DATABASE_URL
    }
    setCloudflareEnv({})
  })

  describe("detectDatabaseDialect", () => {
    it("defaults to 'd1' when URL is missing or empty", () => {
      expect(detectDatabaseDialect()).toBe("d1")
      expect(detectDatabaseDialect("")).toBe("d1")
      expect(detectDatabaseDialect(undefined)).toBe("d1")
    })

    it("defaults to 'd1' for SQLite and local file URLs", () => {
      expect(detectDatabaseDialect("sqlite:///data.sqlite")).toBe("d1")
      expect(detectDatabaseDialect("file:./dev.db")).toBe("d1")
    })

    it("detects PostgreSQL from connection URL schemes", () => {
      expect(detectDatabaseDialect("postgres://user:pass@localhost:5432/mydb")).toBe("postgres")
      expect(detectDatabaseDialect("postgresql://user:pass@ep-cool.pooler.neon.tech/neondb")).toBe(
        "postgres",
      )
      expect(detectDatabaseDialect("  POSTGRESQL://user:pass@host/db  ")).toBe("postgres")
    })

    it("detects MySQL from connection URL schemes", () => {
      expect(detectDatabaseDialect("mysql://user:pass@localhost:3306/mydb")).toBe("mysql")
      expect(detectDatabaseDialect("mysql2://user:pass@aws.connect.psdb.cloud/mydb")).toBe("mysql")
      expect(detectDatabaseDialect("  MYSQL://user:pass@host/db  ")).toBe("mysql")
    })

    it("falls back to 'd1' for unsupported external schemes", () => {
      expect(detectDatabaseDialect("redis://localhost:6379")).toBe("d1")
      expect(detectDatabaseDialect("mongodb://localhost:27017")).toBe("d1")
    })
  })

  describe("getDatabaseInfo", () => {
    it("returns D1 info when no external database is configured", () => {
      delete process.env.DATABASE_URL
      setCloudflareEnv({})

      const info = getDatabaseInfo()
      expect(info.dialect).toBe("d1")
      expect(info.isD1).toBe(true)
      expect(info.isPostgres).toBe(false)
      expect(info.hasHyperdrive).toBe(false)
    })

    it("auto-infers PostgreSQL from process.env.DATABASE_URL", () => {
      process.env.DATABASE_URL = "postgres://postgres:password@localhost:5432/mydb"
      setCloudflareEnv({})

      const info = getDatabaseInfo()
      expect(info.dialect).toBe("postgres")
      expect(info.isD1).toBe(false)
      expect(info.isPostgres).toBe(true)
      expect(info.url).toBe("postgres://postgres:password@localhost:5432/mydb")
    })

    it("prefers Cloudflare Hyperdrive connection string when present", () => {
      delete process.env.DATABASE_URL
      setCloudflareEnv({
        HYPERDRIVE: {
          connectionString: "postgres://hyperdrive_user:secret@127.0.0.1:5432/pool_db",
          host: "127.0.0.1",
          port: 5432,
          user: "hyperdrive_user",
          password: "secret",
          database: "pool_db",
        },
      })

      const info = getDatabaseInfo()
      expect(info.dialect).toBe("postgres")
      expect(info.isPostgres).toBe(true)
      expect(info.hasHyperdrive).toBe(true)
      expect(info.url).toContain("pool_db")
    })

    it("resolves named Hyperdrive binding when binding name is passed", () => {
      setCloudflareEnv({
        ANALYTICS_HD: {
          connectionString: "postgres://analytics_user:pwd@pool.neon.tech:5432/analytics",
        },
      })

      const info = getDatabaseInfo("ANALYTICS_HD")
      expect(info.dialect).toBe("postgres")
      expect(info.isPostgres).toBe(true)
      expect(info.hasHyperdrive).toBe(true)
      expect(info.url).toContain("analytics_user")
    })

    it("resolves MySQL Hyperdrive binding when binding name is passed", () => {
      setCloudflareEnv({
        LOGS_HD: {
          connectionString: "mysql://logs_user:pwd@pool.planetscale.com:3306/logs",
        },
      })

      const info = getDatabaseInfo("LOGS_HD")
      expect(info.dialect).toBe("mysql")
      expect(info.isMysql).toBe(true)
      expect(info.isPostgres).toBe(false)
      expect(info.isD1).toBe(false)
      expect(info.hasHyperdrive).toBe(true)
      expect(info.url).toContain("logs_user")
    })

    it("resolves named DATABASE_URL from environment when binding name is passed", () => {
      setCloudflareEnv({
        WAREHOUSE_DATABASE_URL: "postgres://warehouse:secret@neon.tech/warehouse",
      })

      const info = getDatabaseInfo("WAREHOUSE")
      expect(info.dialect).toBe("postgres")
      expect(info.isPostgres).toBe(true)
      expect(info.url).toContain("warehouse")
    })

    it("resolves raw connection URL when passed directly as binding name", () => {
      const info = getDatabaseInfo("postgresql://direct_user:pass@db.example.com/direct")
      expect(info.dialect).toBe("postgres")
      expect(info.isPostgres).toBe(true)
      expect(info.url).toBe("postgresql://direct_user:pass@db.example.com/direct")
    })

    it("resolves D1 dialect for secondary D1 database binding", () => {
      const mockD1 = createMockD1Database()
      setCloudflareEnv({
        ANALYTICS_DB: mockD1,
      })

      const info = getDatabaseInfo("ANALYTICS_DB")
      expect(info.dialect).toBe("d1")
      expect(info.isD1).toBe(true)
      expect(info.isPostgres).toBe(false)
    })
  })

  describe("createDrizzle multi-driver instantiation", () => {
    it("connects to D1 by default", () => {
      delete process.env.DATABASE_URL
      const mockD1 = createMockD1Database()
      setCloudflareEnv({ DB: mockD1 })

      const db = createDrizzle({})
      expect(db).toBeDefined()
      expect(db.raw()).toBe(mockD1)
    })

    it("instantiates postgres-js Drizzle client when DATABASE_URL is PostgreSQL", () => {
      process.env.DATABASE_URL = "postgres://usr:pwd@127.0.0.1:5432/testdb"
      setCloudflareEnv({})

      const db = createDrizzle({})
      expect(db).toBeDefined()
      // Raw client is the postgres instance (which is a function callable for tagged template literals)
      expect(typeof db.raw()).toBe("function")
    })

    it("throws helpful error when MySQL is configured without mysql2 package", () => {
      process.env.DATABASE_URL = "mysql://usr:pwd@127.0.0.1:3306/testdb"
      setCloudflareEnv({})
      const prevRequire = (globalThis as any).require
      ;(globalThis as any).require = () => {
        throw new Error("Cannot find module 'mysql2/promise'")
      }
      try {
        expect(() => createDrizzle({})).toThrow(
          /MySQL runtime client requires the `mysql2` package/,
        )
      } finally {
        if (prevRequire === undefined) {
          delete (globalThis as any).require
        } else {
          ;(globalThis as any).require = prevRequire
        }
      }
    })
  })
})
