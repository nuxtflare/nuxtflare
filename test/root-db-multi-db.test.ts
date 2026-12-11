import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { resolve } from "pathe"
import { describe, it, expect, vi } from "vite-plus/test"

vi.mock("#flare/schema", () => ({}))
vi.mock("#flare/db/schema", () => ({}))
vi.mock("#flare/agents-registry", () => ({}))
vi.mock("#flare/tools-registry", () => ({}))
vi.mock("#flare/auth/schema", () => ({}))

export const mockTemplates = new Map<string, any>()

vi.mock("@nuxt/kit", async (importOriginal) => {
  const actual: any = await importOriginal()
  return {
    ...actual,
    addTemplate: vi.fn((opts: any) => {
      mockTemplates.set(opts.filename, opts)
      return { dst: `/mock/${opts.filename}` }
    }),
    addTypeTemplate: vi.fn((opts: any) => {
      mockTemplates.set(opts.filename, opts)
      return { dst: `/mock/${opts.filename}` }
    }),
    addServerImports: vi.fn(),
    addImports: vi.fn(),
    addServerImportsDir: vi.fn(),
    hasNuxtModule: vi.fn(() => false),
    addNitroPlugin: vi.fn(),
  }
})

import { doctor } from "../src/cli/commands/doctor"
import { createWranglerConfig } from "../src/dev/wrangler"
import { setCloudflareEnv } from "../src/runtime/bindings"
import { d1Db, db, createDbProxy } from "../src/runtime/server/utils/drizzle"
import {
  discoverDatabases,
  getDatabaseIdentifiers,
  resolveDatabaseTarget,
} from "../src/utils/drizzle"

describe("Root /db/ Multi-Database Architecture", () => {
  describe("getDatabaseIdentifiers", () => {
    it("resolves primary schema identifiers", () => {
      const ids = getDatabaseIdentifiers("schema", true)
      expect(ids.key).toBe("default")
      expect(ids.schema).toBe("schema")
      expect(ids.db).toBe("db")
      expect(ids.zod).toBe("dbZod")
      expect(ids.types).toBe("DB")
      expect(ids.isPrimary).toBe(true)
      expect(ids.engine).toBe("d1")
    })

    it("resolves explicit d1 identifiers", () => {
      const ids = getDatabaseIdentifiers("d1", false)
      expect(ids.schema).toBe("d1Schema")
      expect(ids.db).toBe("d1Db")
      expect(ids.zod).toBe("d1Zod")
      expect(ids.types).toBe("D1Types")
      expect(ids.isPrimary).toBe(false)
      expect(ids.engine).toBe("d1")
    })

    it("resolves secondary d1-* identifiers", () => {
      const ids = getDatabaseIdentifiers("d1-analytics", false)
      expect(ids.schema).toBe("d1AnalyticsSchema")
      expect(ids.db).toBe("d1AnalyticsDb")
      expect(ids.zod).toBe("d1AnalyticsZod")
      expect(ids.types).toBe("D1AnalyticsTypes")
      expect(ids.isPrimary).toBe(false)
      expect(ids.engine).toBe("d1")
    })

    it("resolves pg and pg-* identifiers", () => {
      const pg = getDatabaseIdentifiers("pg", false)
      expect(pg.schema).toBe("pgSchema")
      expect(pg.db).toBe("pgDb")
      expect(pg.zod).toBe("pgZod")
      expect(pg.types).toBe("PgTypes")
      expect(pg.engine).toBe("pg")

      const orders = getDatabaseIdentifiers("pg-orders", false)
      expect(orders.schema).toBe("pgOrdersSchema")
      expect(orders.db).toBe("pgOrdersDb")
      expect(orders.zod).toBe("pgOrdersZod")
      expect(orders.types).toBe("PgOrdersTypes")
      expect(orders.engine).toBe("pg")

      const warehouse = getDatabaseIdentifiers("postgres-warehouse", false)
      expect(warehouse.schema).toBe("pgWarehouseSchema")
      expect(warehouse.db).toBe("pgWarehouseDb")
      expect(warehouse.zod).toBe("pgWarehouseZod")
      expect(warehouse.types).toBe("PgWarehouseTypes")
      expect(warehouse.engine).toBe("pg")
    })

    it("resolves ms and ms-* identifiers for MySQL", () => {
      const ms = getDatabaseIdentifiers("ms", false)
      expect(ms.schema).toBe("msSchema")
      expect(ms.db).toBe("msDb")
      expect(ms.zod).toBe("msZod")
      expect(ms.types).toBe("MsTypes")
      expect(ms.engine).toBe("ms")

      const logs = getDatabaseIdentifiers("ms-logs", false)
      expect(logs.schema).toBe("msLogsSchema")
      expect(logs.db).toBe("msLogsDb")
      expect(logs.zod).toBe("msLogsZod")
      expect(logs.types).toBe("MsLogsTypes")
      expect(logs.engine).toBe("ms")
    })
  })

  describe("Root /db/ discovery across multi-database directories", () => {
    it("discovers primary d1 and secondary databases directly at project root /db", () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-root-db-test-"))
      try {
        // 1. Root db/schema
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/schema/user.ts"),
          'export const users = sqliteTable("users", {})',
        )

        // 2. Root db/d1-analytics/schema
        mkdirSync(join(tmpDir, "flare/db/d1-analytics/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/d1-analytics/schema/event.ts"),
          'export const events = sqliteTable("events", {})',
        )

        // 3. Root db/pg-orders/schema
        mkdirSync(join(tmpDir, "flare/db/pg-orders/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/pg-orders/schema/order.ts"),
          'export const orders = pgTable("orders", {})',
        )

        // 4. Root db/ms-logs/schema (MySQL)
        mkdirSync(join(tmpDir, "flare/db/ms-logs/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/ms-logs/schema/log.ts"),
          'export const logs = msTable("logs", {})',
        )

        const layer = { cwd: tmpDir, config: { rootDir: tmpDir } }
        const dbs = discoverDatabases([layer])

        expect(dbs.length).toBe(4)

        // Primary Default Database (db/schema)
        const primary = dbs.find((d) => d.isPrimary)
        expect(primary).toBeDefined()
        expect(primary?.name).toBe("default")
        expect(primary?.dirName).toBe("schema")
        expect(primary?.identifiers.key).toBe("default")
        expect(primary?.identifiers.schema).toBe("schema")
        expect(primary?.identifiers.db).toBe("db")
        expect(primary?.identifiers.zod).toBe("dbZod")
        expect(primary?.identifiers.types).toBe("DB")
        expect(primary?.schemaFiles.length).toBe(1)

        // Secondary D1 Analytics
        const analytics = dbs.find((d) => d.name === "analytics")
        expect(analytics).toBeDefined()
        expect(analytics?.dirName).toBe("d1-analytics")
        expect(analytics?.binding).toBe("ANALYTICS_DB")
        expect(analytics?.dir).toBe(resolve(tmpDir, "flare/db/d1-analytics"))
        expect(analytics?.migrationsDir).toBe(resolve(tmpDir, "flare/db/d1-analytics/migrations"))
        expect(analytics?.identifiers.schema).toBe("d1AnalyticsSchema")
        expect(analytics?.identifiers.db).toBe("d1AnalyticsDb")
        expect(analytics?.identifiers.zod).toBe("d1AnalyticsZod")
        expect(analytics?.identifiers.types).toBe("D1AnalyticsTypes")

        // Secondary Postgres Orders
        const orders = dbs.find((d) => d.name === "orders")
        expect(orders).toBeDefined()
        expect(orders?.dirName).toBe("pg-orders")
        expect(orders?.binding).toBe("ORDERS_HD")
        expect(orders?.dialect).toBe("postgres")
        expect(orders?.identifiers.schema).toBe("pgOrdersSchema")
        expect(orders?.identifiers.db).toBe("pgOrdersDb")
        expect(orders?.identifiers.types).toBe("PgOrdersTypes")

        // Secondary MySQL Logs
        const logs = dbs.find((d) => d.name === "logs")
        expect(logs).toBeDefined()
        expect(logs?.dirName).toBe("ms-logs")
        expect(logs?.binding).toBe("LOGS_HD")
        expect(logs?.dialect).toBe("mysql")
        expect(logs?.identifiers.schema).toBe("msLogsSchema")
        expect(logs?.identifiers.db).toBe("msLogsDb")
        expect(logs?.identifiers.types).toBe("MsLogsTypes")
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("generates correct Cloudflare bindings from root /db structure via createWranglerConfig", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-wrangler-root-db-"))
      try {
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const users = {}")

        mkdirSync(join(tmpDir, "flare/db/d1-audit/schema"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/d1-audit/schema/audit.ts"), "export const audit = {}")

        mkdirSync(join(tmpDir, "flare/db/pg-warehouse/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/pg-warehouse/schema/wh.ts"),
          "export const warehouse = {}",
        )

        mkdirSync(join(tmpDir, "flare/db/ms-logs/schema"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/ms-logs/schema/log.ts"), "export const logs = {}")

        const customNuxt: any = {
          options: {
            rootDir: tmpDir,
            srcDir: tmpDir,
            buildDir: join(tmpDir, ".nuxt"),
            compatibilityDate: "2025-02-01",
          },
        }

        const config = await createWranglerConfig(customNuxt, { db: true } as any)

        // D1 databases
        const d1Bindings = config.d1_databases?.map((d: any) => d.binding) || []
        expect(d1Bindings).toContain("DB")
        expect(d1Bindings).toContain("AUDIT_DB")

        // Hyperdrive (PostgreSQL & MySQL)
        const hdBindings = config.hyperdrive?.map((h: any) => h.binding) || []
        expect(hdBindings).toContain("WAREHOUSE_HD")
        expect(hdBindings).toContain("LOGS_HD")
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("resolves target database by clean name or dirName", () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-target-test-"))
      try {
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const users = {}")
        mkdirSync(join(tmpDir, "flare/db/d1-analytics/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/d1-analytics/schema/event.ts"),
          "export const events = {}",
        )

        const layer = { cwd: tmpDir, config: { rootDir: tmpDir } }

        const primary = resolveDatabaseTarget([layer])
        expect(primary.dirName).toBe("schema")

        const analytics = resolveDatabaseTarget([layer], "analytics")
        expect(analytics.dirName).toBe("d1-analytics")

        const analyticsByDir = resolveDatabaseTarget([layer], "d1-analytics")
        expect(analyticsByDir.name).toBe("analytics")
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })

  describe("Runtime DB accessors", () => {
    it("exports d1Db as an alias to db", () => {
      expect(d1Db).toBe(db)
      expect(d1Db).toBeDefined()
    })

    it("creates lazy proxy for secondary databases via createDbProxy", () => {
      const mockD1 = { prepare: vi.fn(), batch: vi.fn(), exec: vi.fn() }
      setCloudflareEnv({ ANALYTICS_DB: mockD1, DB: mockD1 })

      const analyticsDb = createDbProxy("analytics")
      expect(analyticsDb).toBeDefined()
      expect(typeof analyticsDb.select).toBe("function")
    })
  })

  describe("setupSchema Code Generation with Root /db/", () => {
    it("generates namespaced schema, client, zod, and types for root /db databases", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-codegen-test-"))
      try {
        // Create root db/schema/user.ts
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/schema/user.ts"),
          `
import { sqliteTable, text } from "drizzle-orm/sqlite-core"
export const users = sqliteTable("users", { id: text("id") })
`,
        )

        // Create root db/d1-analytics/schema/event.ts
        mkdirSync(join(tmpDir, "flare/db/d1-analytics/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/d1-analytics/schema/event.ts"),
          `
import { sqliteTable, text } from "drizzle-orm/sqlite-core"
export const events = sqliteTable("events", { id: text("id") })
`,
        )

        mockTemplates.clear()
        const { setupSchema } = await import("../src/core/schema")
        const mockNuxt: any = {
          options: {
            rootDir: tmpDir,
            srcDir: tmpDir,
            _layers: [{ cwd: tmpDir, config: { rootDir: tmpDir } }],
            alias: {},
            dev: false,
          },
          hook: vi.fn(),
        }
        const mockResolver: any = {
          resolve: (p: string) => `/resolved/${p}`,
        }
        const mockLogger: any = {
          info: vi.fn(),
          warn: vi.fn(),
          error: vi.fn(),
        }

        await setupSchema({ db: true }, mockNuxt, mockResolver, mockLogger)

        // 1. Check flare/schema.ts
        const schemaTpl = mockTemplates.get("flare/schema.ts")
        expect(schemaTpl).toBeDefined()
        const schemaContent = schemaTpl.getContents()
        expect(schemaContent).toContain("export const schema =")
        expect(schemaContent).not.toContain("_attachZod(")
        expect(schemaContent).not.toContain("export const d1Schema =")
        expect(schemaContent).toContain("export const d1AnalyticsSchema =")
        expect(schemaContent).toContain("d1Analytics: d1AnalyticsSchema,")

        // 2. Check flare/db-client.ts
        const clientTpl = mockTemplates.get("flare/db-client.ts")
        expect(clientTpl).toBeDefined()
        const clientContent = clientTpl.getContents()
        expect(clientContent).toContain("export const db = _baseDb")
        expect(clientContent).toContain('(name: "d1Analytics", options?: UseDrizzleOptions<')
        expect(clientContent).not.toContain("d1Db")
        expect(clientContent).toContain(
          'export const d1AnalyticsDb = createDbProxy("ANALYTICS_DB", _DBSchema.d1AnalyticsSchema);',
        )

        // 3. Check flare/db-zod.ts
        const zodTpl = mockTemplates.get("flare/db-zod.ts")
        expect(zodTpl).toBeDefined()
        const zodContent = zodTpl.getContents()
        expect(zodContent).toContain("export const dz = {")
        expect(zodContent).not.toContain("export const dbZod =")
        expect(zodContent).not.toContain("export const d1Zod =")
        expect(zodContent).not.toContain("export const d1AnalyticsZod =")
        expect(zodContent).toContain("users: {")
        expect(zodContent).toContain("insert: _dz_insert_users,")
        expect(zodContent).toContain("d1Analytics: {")
        expect(zodContent).toContain("events: {")
        expect(zodContent).toContain("insert: _dz_d1Analytics_insert_events,")

        // 4. Check flare/db-types.ts
        const typesTpl = mockTemplates.get("flare/db-types.ts")
        expect(typesTpl).toBeDefined()
        const typesContent = typesTpl.getContents()
        expect(typesContent).toContain("export namespace DB {")
        expect(typesContent).not.toContain("export namespace D1Types {")
        expect(typesContent).toContain("export type User = typeof _DBSchema.users.$inferSelect;")
        expect(typesContent).toContain("export namespace d1Analytics {")
        expect(typesContent).toContain(
          "export type Event = typeof _DBSchema.d1AnalyticsSchema.events.$inferSelect;",
        )

        // 5. Check types/flare-db.d.ts (Ambient)
        const dtsTpl = mockTemplates.get("types/flare-db.d.ts")
        expect(dtsTpl).toBeDefined()
        const dtsContent = dtsTpl.getContents()
        expect(dtsContent).toContain("namespace DB {")
        expect(dtsContent).toContain("type User = _DBTypes.DB.User")
        expect(dtsContent).toContain("namespace d1Analytics {")
        expect(dtsContent).toContain("type Event = _DBTypes.DB.d1Analytics.Event")

        // 6. Check registered aliases
        expect(mockNuxt.options.alias["#flare/db/schema"]).toBeDefined()
        expect(mockNuxt.options.alias["#flare/db/client"]).toBeDefined()
        expect(mockNuxt.options.alias["#flare/db/zod"]).toBeDefined()
        expect(mockNuxt.options.alias["#flare/db/types"]).toBeDefined()
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("overrides dz.<table>.insert when schema file exports insert = createInsertSchema(<table>, ...)", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-dz-override-test-"))
      try {
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/schema/users.ts"),
          `
import { sqliteTable, text } from "drizzle-orm/sqlite-core"
import { createInsertSchema } from "drizzle-orm/zod"
export const users = sqliteTable("users", { id: text("id"), name: text("name") })
export const insert = createInsertSchema(users, { name: (s) => s.min(2) })
`,
        )

        mockTemplates.clear()
        const { setupSchema } = await import("../src/core/schema")
        const mockNuxt: any = {
          options: {
            rootDir: tmpDir,
            srcDir: tmpDir,
            _layers: [{ cwd: tmpDir, config: { rootDir: tmpDir } }],
            alias: {},
          },
        }
        await setupSchema(
          { db: true },
          mockNuxt,
          { resolve: (p: string) => `/resolved/${p}` } as any,
          { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as any,
        )

        const zodContent = mockTemplates.get("flare/db-zod.ts")!.getContents()
        expect(zodContent).toContain("import { insert as _dz_insert_users } from")
        expect(zodContent).not.toContain("const _dz_insert_users = createInsertSchema")
        expect(zodContent).toContain("insert: _dz_insert_users,")
        expect(zodContent).toContain(
          "const _dz_update_users = createUpdateSchema(_DBSchema.users);",
        )
      } finally {
        rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })

  describe("CLI Doctor & Seed root /db/ compatibility", () => {
    it("nf doctor inspects root db/ databases and migrations", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-doctor-root-db-"))
      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        // 1. Root db/schema
        mkdirSync(join(tmpDir, "flare/db/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/schema.ts"), "export const users = {}")
        writeFileSync(join(tmpDir, "flare/db/migrations/0000_init.sql"), "-- sql")

        // 2. Root db/d1-analytics
        mkdirSync(join(tmpDir, "flare/db/d1-analytics/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")
        writeFileSync(join(tmpDir, "flare/db/d1-analytics/migrations/0000_events.sql"), "-- sql")

        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        await (doctor as any).run({
          args: {
            cwd: tmpDir,
            remote: false,
          },
        })

        const logsText = consoleLogSpy.mock.calls.map((c: any) => c.join(" ")).join("\n")

        expect(logsText).toContain("Multi-Database Architecture")
        expect(logsText).toContain("analytics")
        expect(logsText).toContain("ANALYTICS_DB")
        expect(logsText).toContain("Primary D1 Migrations")
        expect(logsText).toContain('D1 "analytics" Migrations')
        expect(logsText).toContain("flare/db/d1-analytics")
      } finally {
        consoleLogSpy.mockRestore()
        if (existsSync(tmpDir)) {
          rmSync(tmpDir, { recursive: true, force: true })
        }
      }
    }, 15000)
  })
})
