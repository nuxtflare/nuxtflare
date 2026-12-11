import { existsSync, readFileSync } from "node:fs"

import type { DiscoveredDatabase } from "./drizzle.js"
import { scanSchemaExports } from "./drizzle.js"

export interface SchemaDiffResult {
  databaseName: string
  binding: string
  dialect: string
  hasLocalDb: boolean
  sqlitePath?: string
  expectedTables: string[]
  actualTables: string[]
  missingTables: string[]
  extraTables: string[]
  matchingTables: string[]
  hasDrift: boolean
  summary: string
}

/**
 * Extracts table names from schema files, preferring explicit table name arguments in
 * `sqliteTable("table_name", ...)` / `pgTable("table_name", ...)` and falling back to the exported
 * variable name only when no explicit string name is present.
 */
export function extractSchemaTableNames(schemaFiles: string[]): string[] {
  const tableNames = new Set<string>()
  const explicitVars = new Set<string>()

  for (const file of schemaFiles) {
    let src: string
    try {
      src = readFileSync(file, "utf-8")
    } catch {
      continue
    }

    // 1. Match `export const varName = ...table("explicit_name", ...)`
    const exportedExplicitMatches = src.matchAll(
      /export\s+const\s+([a-zA-Z0-9_]+)\s*=\s*(?:[a-zA-Z0-9_$.]+\.)?(?:snakeCase\.table|sqliteTable|pgTable|mysqlTable|msTable|sqlTable|table)\s*\(\s*["'`]([^"'`]+)["'`]/g,
    )
    for (const m of exportedExplicitMatches) {
      if (m[1]) explicitVars.add(m[1])
      if (m[2]) tableNames.add(m[2].trim())
    }

    // 2. Match any other explicit table("my_table", ...) calls
    const explicitMatches = src.matchAll(
      /(?:sqliteTable|pgTable|mysqlTable|msTable|sqlTable|table)\s*\(\s*["'`]([^"'`]+)["'`]/g,
    )
    for (const m of explicitMatches) {
      if (m[1]) tableNames.add(m[1].trim())
    }

    // 3. Fallback to exported variable name only if no explicit string name was found for it
    const scan = scanSchemaExports([file])
    for (const t of scan.tables) {
      if (!explicitVars.has(t.name)) {
        tableNames.add(t.name)
      }
    }
    explicitVars.clear()
  }

  return Array.from(tableNames).sort()
}

/** Computes all expected table names for a given discovered database from user schema files. */
export function getExpectedTableNames(
  db: DiscoveredDatabase,
  _flareConfig: Record<string, any> = {},
): string[] {
  const tables = new Set<string>()

  // Tables from user schema files (100% dev-owned)
  const userTables = extractSchemaTableNames(db.schemaFiles || [])
  for (const t of userTables) tables.add(t)

  return Array.from(tables).sort()
}

/** Inspects a local SQLite database file to retrieve all physical user table names. */
export async function getActualTableNames(sqlitePath: string): Promise<string[]> {
  if (!sqlitePath || !existsSync(sqlitePath)) {
    return []
  }

  try {
    const { DatabaseSync } = await import("node:sqlite")
    const sqlite = new DatabaseSync(sqlitePath, { open: true, readOnly: true })
    const rows = sqlite
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type='table'
           AND name NOT LIKE 'sqlite_%'
           AND name NOT LIKE '_cf_%'
           AND name NOT LIKE '__drizzle_%'
           AND name NOT LIKE 'd1_migrations'
         ORDER BY name ASC`,
      )
      .all() as Array<{ name: string }>
    sqlite.close()
    return rows.map((r) => r.name)
  } catch {
    return []
  }
}

/** Compares expected tables against physical tables in the database to detect schema drift. */
export async function computeSchemaDiff(options: {
  database: DiscoveredDatabase
  sqlitePath?: string | null
  actualTables?: string[]
  flareConfig?: Record<string, any>
}): Promise<SchemaDiffResult> {
  const { database, sqlitePath, flareConfig = {} } = options

  const expectedTables = getExpectedTableNames(database, flareConfig)
  let actualTables = options.actualTables || []

  if (!actualTables.length && sqlitePath) {
    actualTables = await getActualTableNames(sqlitePath)
  }

  const actualSet = new Set(actualTables)
  const expectedSet = new Set(expectedTables)

  const missingTables = expectedTables.filter((t) => !actualSet.has(t))
  const extraTables = actualTables.filter((t) => !expectedSet.has(t))
  const matchingTables = expectedTables.filter((t) => actualSet.has(t))

  const hasDrift = missingTables.length > 0
  const hasLocalDb = Boolean(sqlitePath && existsSync(sqlitePath)) || actualTables.length > 0

  let summary = ""
  if (!hasLocalDb) {
    summary = "No physical database to compare against"
  } else if (!hasDrift && extraTables.length === 0) {
    summary = `Table names in sync (${matchingTables.length} table(s) present; column-level diff not checked)`
  } else if (missingTables.length > 0 && extraTables.length > 0) {
    summary = `${missingTables.length} table(s) missing, ${extraTables.length} unmanaged table(s)`
  } else if (missingTables.length > 0) {
    summary = `${missingTables.length} table(s) missing from database`
  } else {
    summary = `${matchingTables.length} verified, ${extraTables.length} unmanaged table(s)`
  }

  return {
    databaseName: database.name,
    binding: database.binding,
    dialect: database.dialect,
    hasLocalDb,
    sqlitePath: sqlitePath || undefined,
    expectedTables,
    actualTables,
    missingTables,
    extraTables,
    matchingTables,
    hasDrift,
    summary,
  }
}
