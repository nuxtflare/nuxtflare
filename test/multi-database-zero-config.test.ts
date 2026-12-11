import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, beforeEach, afterEach, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

import { createWranglerConfig } from "../src/dev/wrangler"

describe("Zero-Config Multi-Database Architecture", () => {
  const origEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...origEnv }
  })

  const mockNuxt: any = {
    options: {
      rootDir: "f:/flare/flare",
      srcDir: "f:/flare/flare",
      buildDir: "f:/flare/flare/.nuxt",
      compatibilityDate: "2025-02-01",
    },
  }

  it("auto-generates secondary D1 bindings from options.db.databases array", async () => {
    const config = await createWranglerConfig(mockNuxt, {
      db: {
        databases: ["analytics", "audit"],
      },
    } as any)

    expect(config.d1_databases).toBeDefined()
    expect(config.d1_databases.length).toBeGreaterThanOrEqual(3) // DB, ANALYTICS_DB, AUDIT_DB

    const bindings = config.d1_databases.map((d: any) => d.binding)
    expect(bindings).toContain("DB")
    expect(bindings).toContain("ANALYTICS_DB")
    expect(bindings).toContain("AUDIT_DB")

    const analytics = config.d1_databases.find((d: any) => d.binding === "ANALYTICS_DB")
    expect(analytics.database_id).toBe("ANALYTICS_DB_LOCAL_DEV")
    expect(analytics.migrations_dir).toContain("flare/db/migrations/analytics")
  })

  it("auto-generates Hyperdrive and D1 bindings from options.db.databases record", async () => {
    const config = await createWranglerConfig(mockNuxt, {
      db: {
        databases: {
          analytics: { binding: "ANALYTICS_DB", databaseId: "custom-analytics-id" },
          warehouse: { hyperdrive: true, binding: "WAREHOUSE_HD" },
        },
      },
    } as any)

    const d1Bindings = config.d1_databases.map((d: any) => d.binding)
    expect(d1Bindings).toContain("ANALYTICS_DB")

    const analytics = config.d1_databases.find((d: any) => d.binding === "ANALYTICS_DB")
    expect(analytics.database_id).toBe("custom-analytics-id")

    expect(config.hyperdrive).toBeDefined()
    const hdBindings = config.hyperdrive.map((h: any) => h.binding)
    expect(hdBindings).toContain("WAREHOUSE_HD")
  })

  it("auto-discovers secondary D1 bindings from D1_*_ID environment variables", async () => {
    process.env.D1_LOGS_ID = "logs-remote-uuid"

    const config = await createWranglerConfig(mockNuxt, {
      db: true,
    } as any)

    const d1Bindings = config.d1_databases.map((d: any) => d.binding)
    expect(d1Bindings).toContain("LOGS_DB")

    const logs = config.d1_databases.find((d: any) => d.binding === "LOGS_DB")
    expect(logs.database_id).toBe("logs-remote-uuid")
  })

  it("exports and uses db() as primary database accessor with binding normalization", async () => {
    const { db, useDrizzle } = await import("../src/runtime/server/utils/drizzle")
    const { setCloudflareEnv } = await import("../src/runtime/bindings")

    const mockD1 = { prepare: vi.fn(), batch: vi.fn(), exec: vi.fn() }
    setCloudflareEnv({ ANALYTICS_DB: mockD1, DB: mockD1 })

    // db defaults to primary DB
    const primary = db()
    expect(primary).toBeDefined()

    // db resolves lowercase database name "analytics" to ANALYTICS_DB
    const analytics = db("analytics")
    expect(analytics).toBeDefined()

    // useDrizzle resolves lowercase database name "analytics" to ANALYTICS_DB
    const drizzleAlias = useDrizzle("analytics")
    expect(drizzleAlias).toBeDefined()
  }, 15000)

  it("strictly discovers databases only from folders with schema files, ignoring empty folders", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-db-test-"))
    try {
      // 1. Primary D1 with schema
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")

      // 2. Sibling d1-analytics with schema
      mkdirSync(join(tmpDir, "flare/db/d1-analytics"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")

      // 3. Sibling d1-ghost WITHOUT schema (only migrations or empty folder)
      mkdirSync(join(tmpDir, "flare/db/d1-ghost/migrations"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-ghost/migrations/0000_init.sql"), "-- sql")

      // 4. Postgres WITH schema
      mkdirSync(join(tmpDir, "flare/db/postgres"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/postgres/schema.ts"), "export const warehouse = {}")

      // 5. Postgres ghost WITHOUT schema
      mkdirSync(join(tmpDir, "flare/db/postgres-empty"), { recursive: true })

      const customNuxt: any = {
        options: {
          rootDir: tmpDir,

          srcDir: tmpDir,
          buildDir: join(tmpDir, ".nuxt"),
          compatibilityDate: "2025-02-01",
        },
      }

      const config = await createWranglerConfig(customNuxt, { db: true } as any)

      const d1Bindings = config.d1_databases.map((d: any) => d.binding)
      expect(d1Bindings).toContain("DB")
      expect(d1Bindings).toContain("ANALYTICS_DB")
      // d1-ghost has no schema files -> MUST NOT be considered a database
      expect(d1Bindings).not.toContain("GHOST_DB")

      const hdBindings = config.hyperdrive?.map((h: any) => h.binding) || []
      expect(hdBindings).toContain("POSTGRES_HD")
      // postgres-empty has no schema files -> MUST NOT be considered a database
      expect(hdBindings).not.toContain("EMPTY_HD")
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("automatically activates database when schema files exist with zero db configuration in nuxt.config", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-db-auto-"))
    try {
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")

      const customNuxt: any = {
        options: {
          rootDir: tmpDir,

          srcDir: tmpDir,
          buildDir: join(tmpDir, ".nuxt"),
          compatibilityDate: "2025-02-01",
        },
      }

      // No db: true passed! Empty options {}
      const config = await createWranglerConfig(customNuxt, {} as any)
      expect(config.d1_databases).toBeDefined()
      const d1Bindings = config.d1_databases.map((d: any) => d.binding)
      expect(d1Bindings).toContain("DB")

      // Explicit opt-out db: false MUST disable database
      const disabledConfig = await createWranglerConfig(customNuxt, { db: false } as any)
      expect(disabledConfig.d1_databases).toBeUndefined()
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
