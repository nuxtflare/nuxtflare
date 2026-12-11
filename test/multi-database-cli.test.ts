import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { describe, it, expect } from "vite-plus/test"

import { cleanCommand } from "../src/cli/commands/db/clean"
import { generate } from "../src/cli/commands/db/generate"
import { migrate } from "../src/cli/commands/db/migrate"
import { push } from "../src/cli/commands/db/push"
import { seedCommand } from "../src/cli/commands/db/seed"
import {
  discoverDatabases,
  resolveDatabaseTarget,
  findSchemaFiles,
  hasDatabaseSchema,
} from "../src/utils/drizzle"

describe("Multi-Database CLI & Target Resolution", () => {
  it("exposes --db and --all options across database CLI commands", () => {
    // generate
    expect(generate.args).toBeDefined()
    expect(generate.args.db).toBeDefined()

    // migrate
    expect(migrate.args).toBeDefined()
    expect(migrate.args.db).toBeDefined()
    expect(migrate.args.all).toBeDefined()

    // push
    expect(push.args).toBeDefined()
    expect(push.args.db).toBeDefined()

    // seed
    expect(seedCommand.args).toBeDefined()
    expect(seedCommand.args.db).toBeDefined()

    // clean
    expect(cleanCommand.args).toBeDefined()
    expect(cleanCommand.args.db).toBeDefined()
  })

  it("discovers primary D1, secondary D1s, and PostgreSQL while strictly ignoring empty folders", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-cli-dbs-"))
    try {
      // 1. Primary D1
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")

      // 2. Secondary D1 (analytics)
      mkdirSync(join(tmpDir, "flare/db/d1-analytics"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")

      // 3. Secondary D1 (warehouse)
      mkdirSync(join(tmpDir, "flare/db/d1-warehouse/schema"), { recursive: true })
      writeFileSync(
        join(tmpDir, "flare/db/d1-warehouse/schema/orders.ts"),
        "export const orders = {}",
      )

      // 4. Secondary Postgres
      mkdirSync(join(tmpDir, "flare/db/postgres"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/postgres/schema.ts"), "export const logs = {}")

      // 5. Empty folder without schemas
      mkdirSync(join(tmpDir, "flare/db/d1-ignored"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-ignored/readme.txt"), "no schema here")

      const layers = [{ cwd: tmpDir, config: { rootDir: tmpDir, srcDir: tmpDir } }]
      const databases = discoverDatabases(layers)

      expect(databases.length).toBe(4) // default, analytics, warehouse, postgres

      const names = databases.map((d) => d.name)
      expect(names).toContain("default")
      expect(names).toContain("analytics")
      expect(names).toContain("warehouse")
      expect(names).toContain("postgres")
      expect(names).not.toContain("ignored")

      const primary = databases.find((d) => d.isPrimary)!
      expect(primary.binding).toBe("DB")
      expect(primary.migrationsDir.replace(/\\/g, "/")).toContain("flare/db/migrations")

      const analytics = databases.find((d) => d.name === "analytics")!
      expect(analytics.binding).toBe("ANALYTICS_DB")
      expect(analytics.dirName).toBe("d1-analytics")
      expect(analytics.migrationsDir.replace(/\\/g, "/")).toContain(
        "flare/db/d1-analytics/migrations",
      )
      expect(analytics.schemaFiles.length).toBe(1)

      const warehouse = databases.find((d) => d.name === "warehouse")!
      expect(warehouse.binding).toBe("WAREHOUSE_DB")
      expect(warehouse.schemaFiles.length).toBe(1)

      const postgres = databases.find((d) => d.name === "postgres")!
      expect(postgres.binding).toBe("POSTGRES_HD")
      expect(postgres.dialect).toBe("postgres")
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("resolves target database flexibly by name, dirName, and binding", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-cli-resolve-"))
    try {
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")

      mkdirSync(join(tmpDir, "flare/db/d1-analytics"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")

      const layers = [{ cwd: tmpDir, config: { rootDir: tmpDir, srcDir: tmpDir } }]

      // Omitted target resolves to primary
      const defaultTarget = resolveDatabaseTarget(layers)
      expect(defaultTarget.name).toBe("default")
      expect(defaultTarget.binding).toBe("DB")

      // By exact name
      const byName = resolveDatabaseTarget(layers, "analytics")
      expect(byName.binding).toBe("ANALYTICS_DB")

      // By folder name
      const byDirName = resolveDatabaseTarget(layers, "d1-analytics")
      expect(byDirName.binding).toBe("ANALYTICS_DB")

      // By binding
      const byBinding = resolveDatabaseTarget(layers, "ANALYTICS_DB")
      expect(byBinding.binding).toBe("ANALYTICS_DB")

      // Case-insensitive
      const caseInsensitive = resolveDatabaseTarget(layers, "AnAlYtIcS")
      expect(caseInsensitive.binding).toBe("ANALYTICS_DB")

      // Unknown database throws helpful error
      expect(() => resolveDatabaseTarget(layers, "nonexistent")).toThrowError(
        /Database target "nonexistent" was not found/,
      )
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it("filters schema files accurately per target database", () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "flare-cli-schemas-"))
    try {
      mkdirSync(join(tmpDir, "flare/db/schema"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/schema/user.ts"), "export const user = {}")

      mkdirSync(join(tmpDir, "flare/db/d1-analytics"), { recursive: true })
      writeFileSync(join(tmpDir, "flare/db/d1-analytics/schema.ts"), "export const events = {}")

      const layers = [{ cwd: tmpDir, config: { rootDir: tmpDir, srcDir: tmpDir } }]

      // All schemas
      const allSchemas = findSchemaFiles(layers)
      expect(allSchemas.length).toBe(2)

      // Only analytics schemas
      const analyticsSchemas = findSchemaFiles(layers, "analytics")
      expect(analyticsSchemas.length).toBe(1)
      expect(analyticsSchemas[0]).toContain("d1-analytics")

      // Only primary schemas
      const primarySchemas = findSchemaFiles(layers, "primary")
      expect(primarySchemas.length).toBe(1)
      expect(primarySchemas[0]).toContain("schema")
    } finally {
      rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
