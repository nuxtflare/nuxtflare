import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect, beforeEach, afterEach } from "vite-plus/test"

import { extractSchemaTableNames, computeSchemaDiff } from "../src/utils/schema-diff"

describe("Schema Drift Detection (extractSchemaTableNames & computeSchemaDiff)", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "flare-schema-diff-"))
  })

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it("prefers explicit SQL table name over exported variable name (no phantom-missing tables)", async () => {
    const schemaFile = join(tmpDir, "schema.ts")
    writeFileSync(
      schemaFile,
      `
import { sqliteTable, text } from "drizzle-orm/sqlite-core"

export const userAccounts = sqliteTable("users", {
  id: text("id").primaryKey(),
})

export const productItems = pgTable("products", {
  id: text("id").primaryKey(),
})
`,
    )

    const extracted = extractSchemaTableNames([schemaFile])
    expect(extracted).toEqual(["products", "users"])
    expect(extracted).not.toContain("userAccounts")
    expect(extracted).not.toContain("productItems")

    const diff = await computeSchemaDiff({
      database: {
        name: "default",
        dirName: "db",
        isPrimary: true,
        binding: "DB",
        databaseId: "DB_LOCAL",
        dir: tmpDir,
        migrationsDir: join(tmpDir, "migrations"),
        schemaFiles: [schemaFile],
        dialect: "sqlite",
        identifiers: {} as any,
      },
      actualTables: ["users", "products"],
    })

    expect(diff.hasDrift).toBe(false)
    expect(diff.missingTables).toEqual([])
    expect(diff.extraTables).toEqual([])
    expect(diff.summary).toContain("column-level diff not checked")
  })

  it("falls back to exported variable name only when no explicit string name is present", () => {
    const schemaFile = join(tmpDir, "dynamic.ts")
    writeFileSync(
      schemaFile,
      `
const tblName = "dynamic_orders"
export const orders = sqliteTable(tblName, { id: text("id") })
export const userProfiles = sqliteTable("profiles", { id: text("id") })
`,
    )

    const extracted = extractSchemaTableNames([schemaFile])
    expect(extracted).toEqual(["orders", "profiles"])
    expect(extracted).not.toContain("userProfiles")
  })
})
