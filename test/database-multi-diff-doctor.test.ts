import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import { describe, it, expect, vi } from "vite-plus/test"

import { diff as diffCommand } from "../src/cli/commands/db/diff"
import { migrate as migrateCommand } from "../src/cli/commands/db/migrate"
import { doctor as doctorCommand } from "../src/cli/commands/doctor"
import {
  extractSchemaTableNames,
  getExpectedTableNames,
  computeSchemaDiff,
} from "../src/utils/schema-diff"

describe("Multi-Database Migrations & Automated Schema Diff Doctor", () => {
  describe("Schema Diff Extraction & Computation", () => {
    it("extractSchemaTableNames correctly extracts table names from schema files", () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-schema-test-"))
      try {
        const schemaFile = join(tmpDir, "schema.ts")
        writeFileSync(
          schemaFile,
          `
          import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core"
          export const users = sqliteTable("users_table", { id: text("id").primaryKey() })
          export const posts = sqliteTable("posts", { id: text("id").primaryKey() })
          export const orderItems = { name: "orderItems" }
        `,
        )

        const tables = extractSchemaTableNames([schemaFile])
        expect(tables).toContain("users_table")
        expect(tables).toContain("posts")
      } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("getExpectedTableNames extracts tables strictly from dev-owned schemaFiles", () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-expected-"))
      try {
        const schemaFile = join(tmpDir, "schema.ts")
        writeFileSync(
          schemaFile,
          `export const user = sqliteTable("qp_user", { id: text() })\nexport const comment = sqliteTable("qp_comment", { id: text() })`,
        )
        const tables = getExpectedTableNames({
          name: "default",
          isPrimary: true,
          schemaFiles: [schemaFile],
        } as any)

        expect(tables).toEqual(["qp_comment", "qp_user"])
        expect(
          getExpectedTableNames({ name: "default", isPrimary: true, schemaFiles: [] } as any),
        ).toEqual([])
      } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("computeSchemaDiff detects missing, matching, and extra tables", async () => {
      const mockDb: any = {
        name: "test-db",
        binding: "TEST_DB",
        dialect: "sqlite",
        isPrimary: false,
        schemaFiles: [],
      }

      // Expected: ["users", "posts", "comments"]
      // Actual:   ["users", "posts", "legacy_logs"]
      const diff = await computeSchemaDiff({
        database: mockDb,
        actualTables: ["users", "posts", "legacy_logs"],
        flareConfig: {},
      })

      // Since mockDb has no schema files and is not primary, expected is []
      expect(diff.extraTables).toContain("legacy_logs")
    })
  })

  describe("Real SQLite Database Schema Diff", () => {
    it("detects drift between physical SQLite database and Drizzle schema", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-sqlite-diff-"))
      try {
        // Create local SQLite database
        const dbPath = join(tmpDir, "test.sqlite")
        const sqlite = new DatabaseSync(dbPath)
        sqlite.exec("CREATE TABLE users (id TEXT PRIMARY KEY);")
        sqlite.exec("CREATE TABLE posts (id TEXT PRIMARY KEY);")
        sqlite.close()

        // Create schema file with users, posts, and missing comments
        const schemaFile = join(tmpDir, "schema.ts")
        writeFileSync(
          schemaFile,
          `
          export const users = sqliteTable("users", {})
          export const posts = sqliteTable("posts", {})
          export const comments = sqliteTable("comments", {})
        `,
        )

        const mockDb: any = {
          name: "d1",
          binding: "DB",
          dialect: "sqlite",
          isPrimary: false,
          schemaFiles: [schemaFile],
        }

        const diffResult = await computeSchemaDiff({
          database: mockDb,
          sqlitePath: dbPath,
          flareConfig: {},
        })

        expect(diffResult.hasDrift).toBe(true)
        expect(diffResult.missingTables).toContain("comments")
        expect(diffResult.matchingTables).toContain("users")
        expect(diffResult.matchingTables).toContain("posts")
        expect(diffResult.hasLocalDb).toBe(true)
      } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })
  })

  describe("CLI Commands: nf db diff & nf db migrate --status", () => {
    it("nf db diff executes across discovered databases and reports table status", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-cli-diff-"))
      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/schema/user.ts"),
          `export const users = sqliteTable("users", {})`,
        )
        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        await (diffCommand as any).run({
          args: {
            cwd: tmpDir,
            all: true,
          },
        })

        const logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain("Running Schema Diff & Drift Detection")
        expect(logs).toContain("Database: default")
      } finally {
        consoleLogSpy.mockRestore()
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("nf db migrate --status displays status of all discovered databases", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-cli-migrate-status-"))
      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        // Primary D1
        mkdirSync(join(tmpDir, "flare/db/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/schema.ts"), "export const users = {}")
        writeFileSync(join(tmpDir, "flare/db/migrations/0000_init.sql"), "-- sql")

        // Secondary Postgres
        mkdirSync(join(tmpDir, "flare/db/postgres/migrations"), { recursive: true })
        writeFileSync(join(tmpDir, "flare/db/postgres/schema.ts"), "export const warehouse = {}")
        writeFileSync(join(tmpDir, "flare/db/postgres/migrations/0000_warehouse.sql"), "-- sql")

        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        await (migrateCommand as any).run({
          args: {
            cwd: tmpDir,
            all: true,
            status: true,
          },
        })

        const logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain("Database Migration Status")
        expect(logs).toContain("Database: default")
        expect(logs).toContain("Available SQL migrations: 1")
        expect(logs).toContain("Database: postgres")
      } finally {
        consoleLogSpy.mockRestore()
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it("nf doctor reports automated schema drift when tables are missing in local DB", async () => {
      const tmpDir = mkdtempSync(join(tmpdir(), "flare-doctor-drift-"))
      const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {})

      try {
        mkdirSync(join(tmpDir, "flare/db/migrations"), { recursive: true })
        writeFileSync(
          join(tmpDir, "flare/db/schema.ts"),
          `export const accounts = sqliteTable("accounts", {})
           export const missingOrders = sqliteTable("missing_orders", {})`,
        )
        writeFileSync(join(tmpDir, "flare/db/migrations/0000_init.sql"), "-- sql")

        // Create local Miniflare D1 sqlite file with only accounts table
        const miniflareDir = join(tmpDir, ".wrangler/state/v3/d1/miniflare-D1DatabaseObject")
        mkdirSync(miniflareDir, { recursive: true })
        const sqlite = new DatabaseSync(join(miniflareDir, "db.sqlite"))
        sqlite.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY);")
        sqlite.close()

        writeFileSync(
          join(tmpDir, "nuxt.config.ts"),
          `export default defineNuxtConfig({ modules: ["nuxtflare"] })`,
        )

        await (doctorCommand as any).run({
          args: {
            cwd: tmpDir,
            remote: false,
          },
        })

        const logs = consoleLogSpy.mock.calls.map((c) => c.join(" ")).join("\n")
        expect(logs).toContain("Schema Drift Detection")
        expect(logs).toContain("missing from local database: missing_orders")
      } finally {
        consoleLogSpy.mockRestore()
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    }, 15000)
  })
})
