import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { createRequire } from "node:module"

import { resolve, dirname } from "pathe"

import { resolveBindingName } from "./bindings.js"

// ─── Schema export scanning ───────────────────────────────────────────────────

export interface SchemaTableInfo {
  /** The variable name in the schema file (e.g. 'users', 'posts', 'orderItems') */
  name: string
  /** Singular PascalCase model name (e.g. 'User', 'Post', 'OrderItem') */
  modelName: string
  /** Singular camelCase name (e.g. 'user', 'post', 'orderItem') */
  camelName: string
  /** File where the table is defined */
  file: string
}

export interface SchemaZodOverride {
  /** Operation: "insert" | "update" | "select" */
  op: "insert" | "update" | "select"
  /** Target Drizzle table variable name passed as first arg (e.g. "orders") */
  table: string
  /** File where `export const insert|update|select = create<Op>Schema(<table>, ...)` is defined */
  file: string
}

export interface SchemaExports {
  /** Names exported as `export type Foo = ...` — erased at runtime, safe anywhere */
  types: Array<{ name: string; file: string }>
  /** Names exported as `export const fooSchema` (ends with "Schema") — Zod objects */
  zod: Array<{ name: string; file: string }>
  /** Per-file `export const insert|update|select = create<Op>Schema(<table>, ...)` overrides */
  zodOverrides: SchemaZodOverride[]
  /** Scanned Drizzle table definitions (e.g. `export const users = snakeCase.table(...)`) */
  tables: SchemaTableInfo[]
}

/**
 * Converts a plural table name to its singular form.
 *
 * @example
 *   users -> user
 *   posts -> post
 *   categories -> category
 *   addresses -> address
 *   orderItems -> orderItem
 *   usersTable -> user
 */
export function singularize(name: string): string {
  let clean = name.replace(/_?tables?$/i, "")
  if (!clean) clean = name

  if (clean.endsWith("ies") && clean.length > 3) return clean.slice(0, -3) + "y"
  if (clean.endsWith("sses") && clean.length > 4) return clean.slice(0, -2)
  if (clean.endsWith("xes") && clean.length > 3) return clean.slice(0, -2)
  if (clean.endsWith("ches") && clean.length > 4) return clean.slice(0, -2)
  if (clean.endsWith("shes") && clean.length > 4) return clean.slice(0, -2)
  if (clean.endsWith("us") || clean.endsWith("is") || clean.endsWith("ss") || clean === "news")
    return clean
  if (clean.endsWith("s") && clean.length > 2) return clean.slice(0, -1)
  return clean
}

export function toPascalCase(str: string): string {
  return str.replace(/[-_](\w)/g, (_, c) => c.toUpperCase()).replace(/^\w/, (c) => c.toUpperCase())
}

export function toCamelCase(str: string): string {
  const pascal = toPascalCase(str)
  return pascal.charAt(0).toLowerCase() + pascal.slice(1)
}

/**
 * Scans schema source strings with a lightweight regex pass to collect types, Zod schemas,
 * overrides, and Drizzle table definitions.
 */
export function scanSchemaSources(
  sources: ReadonlyArray<{ content: string; file: string }>,
): SchemaExports {
  const types: SchemaExports["types"] = []
  const zod: SchemaExports["zod"] = []
  const zodOverrides: SchemaZodOverride[] = []
  const tables: SchemaTableInfo[] = []

  for (const { content: src, file } of sources) {
    // export type Foo / export type NewFoo / export type { Foo } etc.
    for (const m of src.matchAll(/^export\s+type\s+([A-Z][A-Za-z0-9_]*)\b/gm)) {
      types.push({ name: m[1]!, file })
    }

    // export const fooSchema / export const fooInsertSchema / export const fooSelectSchema
    for (const m of src.matchAll(/^export\s+const\s+([a-z][A-Za-z0-9_]*Schema)\b/gm)) {
      zod.push({ name: m[1]!, file })
    }

    // export const insert|update|select = createInsertSchema|createUpdateSchema|createSelectSchema(<table>, ...)
    for (const m of src.matchAll(
      /^export\s+const\s+(insert|update|select)\s*=\s*create(?:Insert|Update|Select)Schema\(\s*([a-zA-Z0-9_]+)\s*[,)]/gm,
    )) {
      zodOverrides.push({
        op: m[1]! as "insert" | "update" | "select",
        table: m[2]!,
        file,
      })
    }

    // export const users = snakeCase.table(...) / sqliteTable(...) / pgTable(...) / mysqlTable(...) / msTable(...) / sqlTable(...)
    for (const m of src.matchAll(
      /^export\s+const\s+([a-zA-Z0-9_]+)\s*=\s*(?:[a-zA-Z0-9_$.]+\.)?(?:snakeCase\.table|sqliteTable|pgTable|mysqlTable|msTable|sqlTable|table)\b/gm,
    )) {
      const varName = m[1]!
      if (varName.startsWith("ALL_") || varName.endsWith("_NAMES")) continue

      const singular = singularize(varName)
      tables.push({
        name: varName,
        modelName: toPascalCase(singular),
        camelName: toCamelCase(singular),
        file,
      })
    }
  }

  return { types, zod, zodOverrides, tables }
}

/**
 * Scans schema source files with a lightweight regex pass to collect:
 *
 * - `export type <Name>` declarations → SchemaExports.types
 * - `export const <name>Schema` declarations → SchemaExports.zod
 * - `export const <name> = snakeCase.table(...)` declarations → SchemaExports.tables
 */
export function scanSchemaExports(schemaFiles: string[]): SchemaExports {
  const sources: Array<{ content: string; file: string }> = []
  for (const file of schemaFiles) {
    try {
      sources.push({ content: readFileSync(file, "utf-8"), file })
    } catch {
      continue
    }
  }
  return scanSchemaSources(sources)
}

export interface LayerLike {
  cwd?: string
  config?: {
    srcDir?: string
    rootDir?: string
  }
}

export interface DrizzleCheckResult {
  installed: boolean
  version?: string
  isRC: boolean
  error?: string
}

/**
 * Detects whether drizzle-orm is installed and verifies that it is a v1.0.0 RC (drizzle-orm@rc) or
 * newer.
 */
export function checkDrizzleVersion(rootDir: string): DrizzleCheckResult {
  try {
    let req: NodeJS.Require
    let entry: string
    try {
      req = createRequire(resolve(rootDir, "package.json"))
      entry = req.resolve("drizzle-orm")
    } catch {
      req = createRequire(import.meta.url)
      entry = req.resolve("drizzle-orm")
    }

    // Walk up directory tree to find the package.json of drizzle-orm
    let dir = dirname(entry)
    let pkgJsonPath: string | null = null

    while (dir !== dirname(dir)) {
      const candidate = resolve(dir, "package.json")
      if (existsSync(candidate)) {
        try {
          const pkg = JSON.parse(readFileSync(candidate, "utf-8"))
          if (pkg.name === "drizzle-orm") {
            pkgJsonPath = candidate
            break
          }
        } catch {}
      }
      dir = dirname(dir)
    }

    if (!pkgJsonPath) {
      return {
        installed: false,
        isRC: false,
        error: `[flare] Could not locate drizzle-orm package.json.`,
      }
    }

    const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf-8"))
    const version: string = pkg.version || ""

    const isOutdated = version.startsWith("0.")

    if (isOutdated) {
      return {
        installed: true,
        version,
        isRC: false,
        error:
          `[flare] Outdated "drizzle-orm" detected in your project (v${version}).\n` +
          `flare requires Drizzle ORM v1.0.0 RC or newer.\n` +
          `Run: nf add drizzle`,
      }
    }

    return {
      installed: true,
      version,
      isRC: true,
    }
  } catch {
    return {
      installed: false,
      isRC: false,
      error:
        `[flare] Drizzle ORM is enabled, but "drizzle-orm" is not installed.\n` +
        `Run: nf add drizzle`,
    }
  }
}

export interface DatabaseIdentifiers {
  /** Short engine-prefixed key e.g. "default", "d1Analytics", "pgOrders" */
  key: string
  /** Auto-imported schema object name e.g. "d1Schema", "d1AnalyticsSchema", "pgOrdersSchema" */
  schema: string
  /** Auto-imported DB client instance e.g. "d1Db", "d1AnalyticsDb", "pgOrdersDb" */
  db: string
  /** Auto-imported Zod schemas object e.g. "d1Zod", "d1AnalyticsZod", "pgOrdersZod" */
  zod: string
  /** Global types namespace e.g. "D1Types", "D1AnalyticsTypes", "PgOrdersTypes" */
  types: string
  /** Whether this is the primary database */
  isPrimary: boolean
  /** Database engine */
  engine: "d1" | "pg" | "ms" | "other"
}

export function getDatabaseIdentifiers(dirName: string, isPrimary = false): DatabaseIdentifiers {
  if (isPrimary) {
    return {
      key: "default",
      schema: "schema",
      db: "db",
      zod: "dbZod",
      types: "DB",
      isPrimary: true,
      engine: "d1",
    }
  }

  if (dirName === "d1") {
    return {
      key: "d1",
      schema: "d1Schema",
      db: "d1Db",
      zod: "d1Zod",
      types: "D1Types",
      isPrimary: false,
      engine: "d1",
    }
  }

  if (dirName.startsWith("d1-")) {
    const raw = dirName.slice(3)
    const pascal = toPascalCase(raw)
    return {
      key: `d1${pascal}`,
      schema: `d1${pascal}Schema`,
      db: `d1${pascal}Db`,
      zod: `d1${pascal}Zod`,
      types: `D1${pascal}Types`,
      isPrimary: false,
      engine: "d1",
    }
  }

  if (dirName === "pg" || dirName === "postgres") {
    return {
      key: "pg",
      schema: "pgSchema",
      db: "pgDb",
      zod: "pgZod",
      types: "PgTypes",
      isPrimary: false,
      engine: "pg",
    }
  }

  if (dirName.startsWith("pg-")) {
    const raw = dirName.slice(3)
    const pascal = toPascalCase(raw)
    return {
      key: `pg${pascal}`,
      schema: `pg${pascal}Schema`,
      db: `pg${pascal}Db`,
      zod: `pg${pascal}Zod`,
      types: `Pg${pascal}Types`,
      isPrimary: false,
      engine: "pg",
    }
  }

  if (dirName.startsWith("postgres-")) {
    const raw = dirName.slice(9)
    const pascal = toPascalCase(raw)
    return {
      key: `pg${pascal}`,
      schema: `pg${pascal}Schema`,
      db: `pg${pascal}Db`,
      zod: `pg${pascal}Zod`,
      types: `Pg${pascal}Types`,
      isPrimary: false,
      engine: "pg",
    }
  }

  if (dirName === "ms" || dirName === "mysql") {
    return {
      key: "ms",
      schema: "msSchema",
      db: "msDb",
      zod: "msZod",
      types: "MsTypes",
      isPrimary: false,
      engine: "ms",
    }
  }

  if (dirName.startsWith("ms-")) {
    const raw = dirName.slice(3)
    const pascal = toPascalCase(raw)
    return {
      key: `ms${pascal}`,
      schema: `ms${pascal}Schema`,
      db: `ms${pascal}Db`,
      zod: `ms${pascal}Zod`,
      types: `Ms${pascal}Types`,
      isPrimary: false,
      engine: "ms",
    }
  }

  if (dirName.startsWith("mysql-")) {
    const raw = dirName.slice(6)
    const pascal = toPascalCase(raw)
    return {
      key: `ms${pascal}`,
      schema: `ms${pascal}Schema`,
      db: `ms${pascal}Db`,
      zod: `ms${pascal}Zod`,
      types: `Ms${pascal}Types`,
      isPrimary: false,
      engine: "ms",
    }
  }

  const pascal = toPascalCase(dirName)
  const camel = toCamelCase(dirName)
  return {
    key: camel,
    schema: `${camel}Schema`,
    db: `${camel}Db`,
    zod: `${camel}Zod`,
    types: `${pascal}Types`,
    isPrimary: false,
    engine: "other",
  }
}

export interface DiscoveredDatabase {
  /** Normalized identifier e.g. "default", "analytics", "warehouse" */
  name: string
  /** Directory name under db/ e.g. "d1", "d1-analytics", "postgres" */
  dirName: string
  /** Whether this is the default/primary database */
  isPrimary: boolean
  /** D1/Hyperdrive binding name e.g. "DB", "ANALYTICS_DB", "WAREHOUSE_HD" */
  binding: string
  /** Optional custom Cloudflare database name (defaults to binding) */
  databaseName?: string
  /** Database ID (for Cloudflare Wrangler) */
  databaseId: string
  /** Full directory path to this database */
  dir: string
  /** Directory where migrations are placed */
  migrationsDir: string
  /** Schema files belonging strictly to this database */
  schemaFiles: string[]
  /** Dialect: "sqlite" | "postgres" | "mysql" */
  dialect: "sqlite" | "postgres" | "mysql"
  /** Auto-import and virtual module identifiers */
  identifiers: DatabaseIdentifiers
}

/** Checks if a directory contains any valid schema files. */
export function hasDatabaseSchema(dirPath: string): boolean {
  if (!existsSync(dirPath)) return false
  try {
    const stat = statSync(dirPath)
    if (!stat.isDirectory()) return false
    if (existsSync(resolve(dirPath, "schema.ts")) || existsSync(resolve(dirPath, "schema.js")))
      return true
    if (existsSync(resolve(dirPath, "index.ts")) || existsSync(resolve(dirPath, "index.js")))
      return true
    const schemaDir = resolve(dirPath, "schema")
    if (existsSync(schemaDir) && statSync(schemaDir).isDirectory()) {
      const files = readdirSync(schemaDir)
      if (files.some((f) => (f.endsWith(".ts") || f.endsWith(".js")) && !f.endsWith(".d.ts"))) {
        return true
      }
    }
  } catch {}
  return false
}

/**
 * Discovers all databases configured or present across Nuxt layers. Follows the strict rule: every
 * database must have a folder with valid schema files, or be configured in options.db.databases.
 */
export function discoverDatabases(
  layers: readonly LayerLike[],
  options?: any,
): DiscoveredDatabase[] {
  const dbs = new Map<string, DiscoveredDatabase>()
  const dbOpts = typeof options?.db === "object" ? options.db : {}

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const rootDbDir = resolve(baseDir, "flare/db")

      // Helper to collect schema files from a directory
      const collectSchemaFromDir = (dirPath: string, targetSet: Set<string>) => {
        if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) return
        const schemaFile = resolve(dirPath, "schema.ts")
        if (existsSync(schemaFile)) targetSet.add(schemaFile)
        const indexFile = resolve(dirPath, "index.ts")
        if (existsSync(indexFile)) targetSet.add(indexFile)
        const schemaDir = resolve(dirPath, "schema")
        if (existsSync(schemaDir) && statSync(schemaDir).isDirectory()) {
          const idx = resolve(schemaDir, "index.ts")
          if (existsSync(idx)) {
            targetSet.add(idx)
          } else {
            for (const file of readdirSync(schemaDir)) {
              if ((file.endsWith(".ts") || file.endsWith(".js")) && !file.endsWith(".d.ts")) {
                targetSet.add(resolve(schemaDir, file))
              }
            }
          }
        }
      }

      // 1. Primary Default Database (flare/db/schema/ or flare/db/schema.ts)
      const primarySchemaFiles = new Set<string>()

      // Schema locations for primary database (flare/db/)
      const rootDbSchemaFile = resolve(baseDir, "flare/db/schema.ts")
      if (existsSync(rootDbSchemaFile)) primarySchemaFiles.add(rootDbSchemaFile)
      const rootDbSchemaDir = resolve(baseDir, "flare/db/schema")
      if (existsSync(rootDbSchemaDir) && statSync(rootDbSchemaDir).isDirectory()) {
        const indexFile = resolve(rootDbSchemaDir, "index.ts")
        if (existsSync(indexFile)) {
          primarySchemaFiles.add(indexFile)
        } else {
          for (const file of readdirSync(rootDbSchemaDir)) {
            if ((file.endsWith(".ts") || file.endsWith(".js")) && !file.endsWith(".d.ts")) {
              primarySchemaFiles.add(resolve(rootDbSchemaDir, file))
            }
          }
        }
      }

      const hasExplicitDb = Boolean(options?.db || options?.d1)
      const hasBuiltins = Boolean(
        options?.auth || options?.comments || options?.notifications || options?.notify,
      )

      if (primarySchemaFiles.size > 0 || hasExplicitDb || hasBuiltins) {
        const primaryBinding = resolveBindingName("db", dbOpts.binding)
        const primaryId =
          dbOpts.databaseId ||
          process.env.FLARE_DB_ID ||
          process.env.DATABASE_ID ||
          process.env.DB_ID ||
          `${primaryBinding}_LOCAL_DEV`

        const primaryMigrationsDir = resolve(baseDir, "flare/db/migrations")
        const existingDefault = dbs.get("default")

        if (existingDefault) {
          if (primarySchemaFiles.size > 0) {
            if (existingDefault.schemaFiles.length === 0) {
              existingDefault.dir = rootDbDir
              existingDefault.migrationsDir = primaryMigrationsDir
            }
            existingDefault.schemaFiles = Array.from(
              new Set([...existingDefault.schemaFiles, ...primarySchemaFiles]),
            )
          }
        } else {
          dbs.set("default", {
            name: "default",
            dirName: "schema",
            isPrimary: true,
            binding: primaryBinding,
            databaseName: dbOpts.databaseName || primaryBinding,
            databaseId: primaryId,
            dir: rootDbDir,
            migrationsDir: primaryMigrationsDir,
            schemaFiles: Array.from(primarySchemaFiles),
            dialect: "sqlite",
            identifiers: getDatabaseIdentifiers("schema", true),
          })
        }
      }

      // 2. Secondary directories in root db/
      if (existsSync(rootDbDir) && statSync(rootDbDir).isDirectory()) {
        try {
          const entries = readdirSync(rootDbDir, { withFileTypes: true })
          for (const entry of entries) {
            if (!entry.isDirectory()) continue
            if (entry.name === "migrations" || entry.name === "schema" || entry.name === "data") {
              continue
            }
            const dirPath = resolve(rootDbDir, entry.name)
            if (!hasDatabaseSchema(dirPath)) continue

            if (entry.name === "d1") {
              const name = "d1"
              const binding = process.env.D1_BINDING || process.env.D1_DB_BINDING || "D1_DB"
              const secId =
                process.env.D1_ID || process.env.DATABASE_D1_ID || `${binding}_LOCAL_DEV`
              const migrationsDir = resolve(dirPath, "migrations")

              const secSchemaFiles = new Set<string>()
              collectSchemaFromDir(dirPath, secSchemaFiles)

              dbs.set("d1", {
                name,
                dirName: "d1",
                isPrimary: false,
                binding,
                databaseId: secId,
                dir: dirPath,
                migrationsDir,
                schemaFiles: Array.from(secSchemaFiles),
                dialect: "sqlite",
                identifiers: getDatabaseIdentifiers("d1", false),
              })
            } else if (entry.name.startsWith("d1-")) {
              const name = entry.name.slice(3)
              const binding =
                process.env[`D1_${name.toUpperCase()}_BINDING`] ||
                `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_DB`
              const secId =
                process.env[`D1_${name.toUpperCase()}_ID`] ||
                process.env[`DATABASE_${name.toUpperCase()}_ID`] ||
                `${binding}_LOCAL_DEV`
              const migrationsDir = resolve(dirPath, "migrations")

              const secSchemaFiles = new Set<string>()
              collectSchemaFromDir(dirPath, secSchemaFiles)

              dbs.set(entry.name.toLowerCase(), {
                name,
                dirName: entry.name,
                isPrimary: false,
                binding,
                databaseId: secId,
                dir: dirPath,
                migrationsDir,
                schemaFiles: Array.from(secSchemaFiles),
                dialect: "sqlite",
                identifiers: getDatabaseIdentifiers(entry.name, false),
              })
            } else if (
              entry.name === "pg" ||
              entry.name.startsWith("pg-") ||
              entry.name === "postgres" ||
              entry.name.startsWith("postgres-")
            ) {
              const name =
                entry.name === "pg" || entry.name === "postgres"
                  ? "postgres"
                  : entry.name.startsWith("pg-")
                    ? entry.name.slice(3)
                    : entry.name.slice(9)
              const binding =
                process.env[`HYPERDRIVE_${name.toUpperCase()}_BINDING`] ||
                `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_HD`
              const secId =
                process.env[`HYPERDRIVE_${name.toUpperCase()}_ID`] || `${binding}_LOCAL_DEV`
              const migrationsDir = resolve(dirPath, "migrations")

              const secSchemaFiles = new Set<string>()
              collectSchemaFromDir(dirPath, secSchemaFiles)

              dbs.set(entry.name.toLowerCase(), {
                name,
                dirName: entry.name,
                isPrimary: false,
                binding,
                databaseId: secId,
                dir: dirPath,
                migrationsDir,
                schemaFiles: Array.from(secSchemaFiles),
                dialect: "postgres",
                identifiers: getDatabaseIdentifiers(entry.name, false),
              })
            } else if (
              entry.name === "ms" ||
              entry.name.startsWith("ms-") ||
              entry.name === "mysql" ||
              entry.name.startsWith("mysql-")
            ) {
              const name =
                entry.name === "ms" || entry.name === "mysql"
                  ? "mysql"
                  : entry.name.startsWith("ms-")
                    ? entry.name.slice(3)
                    : entry.name.slice(6)
              const binding =
                process.env[`MYSQL_${name.toUpperCase()}_BINDING`] ||
                process.env[`HYPERDRIVE_${name.toUpperCase()}_BINDING`] ||
                `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_HD`
              const secId =
                process.env[`MYSQL_${name.toUpperCase()}_ID`] ||
                process.env[`HYPERDRIVE_${name.toUpperCase()}_ID`] ||
                `${binding}_LOCAL_DEV`
              const migrationsDir = resolve(dirPath, "migrations")

              const secSchemaFiles = new Set<string>()
              collectSchemaFromDir(dirPath, secSchemaFiles)

              dbs.set(entry.name.toLowerCase(), {
                name,
                dirName: entry.name,
                isPrimary: false,
                binding,
                databaseId: secId,
                dir: dirPath,
                migrationsDir,
                schemaFiles: Array.from(secSchemaFiles),
                dialect: "mysql",
                identifiers: getDatabaseIdentifiers(entry.name, false),
              })
            }
          }
        } catch {}
      }
    }
  }

  // 3. Merge databases configured in options.db.databases (if any)
  const configuredDbs = dbOpts.databases
  if (Array.isArray(configuredDbs)) {
    for (const name of configuredDbs) {
      if (!name || typeof name !== "string") continue
      const key = name.toLowerCase()
      if (!dbs.has(key)) {
        const binding = `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_DB`
        const secId =
          process.env[`D1_${name.toUpperCase()}_ID`] ||
          process.env[`DATABASE_${name.toUpperCase()}_ID`] ||
          `${binding}_LOCAL_DEV`
        const baseDir = layers[0]?.cwd || process.cwd()
        const targetDir = resolve(baseDir, `flare/db/d1-${name}`)
        const migDir = resolve(baseDir, `flare/db/migrations/${name}`)
        dbs.set(key, {
          name,
          dirName: `d1-${name}`,
          isPrimary: false,
          binding,
          databaseId: secId,
          dir: targetDir,
          migrationsDir: migDir,
          schemaFiles: [],
          dialect: "sqlite",
          identifiers: getDatabaseIdentifiers(`d1-${name}`, false),
        })
      }
    }
  } else if (configuredDbs && typeof configuredDbs === "object") {
    for (const [name, cfg] of Object.entries(configuredDbs)) {
      const conf = cfg as any
      const key = name.toLowerCase()
      const isHyperdrive = Boolean(conf.hyperdrive)
      const binding =
        conf.binding ||
        (isHyperdrive
          ? `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_HD`
          : `${name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")}_DB`)
      const baseDir = layers[0]?.cwd || process.cwd()
      const existing = dbs.get(key)
      if (existing) {
        if (conf.binding) existing.binding = conf.binding
        if (conf.databaseName) existing.databaseName = conf.databaseName
        if (conf.databaseId) existing.databaseId = conf.databaseId
        if (conf.migrationsDir) existing.migrationsDir = resolve(baseDir, conf.migrationsDir)
      } else {
        const isMysql =
          conf.driver === "mysql" ||
          conf.dialect === "mysql" ||
          name.startsWith("ms") ||
          name.startsWith("mysql")
        const dirName = isMysql
          ? name === "mysql" || name === "ms"
            ? "mysql"
            : `ms-${name}`
          : isHyperdrive
            ? name === "postgres"
              ? "postgres"
              : `postgres-${name}`
            : `d1-${name}`
        const targetDir = resolve(baseDir, `flare/db/${dirName}`)
        const dialect: "sqlite" | "postgres" | "mysql" = isMysql
          ? "mysql"
          : isHyperdrive
            ? "postgres"
            : "sqlite"
        dbs.set(key, {
          name,
          dirName,
          isPrimary: false,
          binding,
          databaseName: conf.databaseName || binding,
          databaseId: conf.databaseId || `${binding}_LOCAL_DEV`,
          dir: targetDir,
          migrationsDir: resolve(baseDir, conf.migrationsDir || `flare/db/migrations/${name}`),
          schemaFiles: [],
          dialect,
          identifiers: getDatabaseIdentifiers(dirName, false),
        })
      }
    }
  }

  // 4. Auto-discover environment variables: D1_<NAME>_ID
  for (const [envKey, envVal] of Object.entries(process.env)) {
    if (envKey.startsWith("D1_") && envKey.endsWith("_ID") && envKey !== "D1_DATABASE_ID") {
      const name = envKey.slice(3, -3)
      const binding = `${name}_DB`
      const key = name.toLowerCase()
      const primaryBinding = dbs.get("default")?.binding || "DB"
      const alreadyAdded =
        Array.from(dbs.values()).some((d) => d.binding === binding) || primaryBinding === binding
      if (!alreadyAdded && envVal) {
        const baseDir = layers[0]?.cwd || process.cwd()
        const dirName = `d1-${name.toLowerCase()}`
        const targetDir = resolve(baseDir, `flare/db/${dirName}`)
        dbs.set(key, {
          name: name.toLowerCase(),
          dirName,
          isPrimary: false,
          binding,
          databaseId: envVal,
          dir: targetDir,
          migrationsDir: resolve(baseDir, `flare/db/migrations/${name.toLowerCase()}`),
          schemaFiles: [],
          dialect: "sqlite",
          identifiers: getDatabaseIdentifiers(dirName, false),
        })
      }
    }
  }

  return Array.from(dbs.values())
}

/**
 * Resolves a specific database target by name, dirName, or binding. If targetDbName is omitted,
 * returns the primary database.
 */
export function resolveDatabaseTarget(
  layers: readonly LayerLike[],
  targetDbName?: string,
  options?: any,
): DiscoveredDatabase {
  const allDbs = discoverDatabases(layers, options)

  if (!targetDbName || ["default", "primary"].includes(targetDbName.toLowerCase())) {
    const primary = allDbs.find((d) => d.isPrimary)
    if (primary) return primary
    const baseDir = layers[0]?.cwd || process.cwd()
    const schemaDir = resolve(baseDir, "flare/db/schema")
    const schemaMig = resolve(baseDir, "flare/db/migrations")
    return {
      name: "default",
      dirName: "schema",
      isPrimary: true,
      binding: "DB",
      databaseId: "DB_LOCAL_DEV",
      dir: schemaDir,
      migrationsDir: schemaMig,
      schemaFiles: [],
      dialect: "sqlite",
      identifiers: getDatabaseIdentifiers("schema", true),
    }
  }

  const query = targetDbName.trim()
  const lower = query.toLowerCase()
  const upper = query.toUpperCase()

  const match = allDbs.find(
    (d) =>
      d.name.toLowerCase() === lower ||
      d.dirName.toLowerCase() === lower ||
      d.binding.toUpperCase() === upper ||
      d.binding.toUpperCase() === `${upper}_DB` ||
      d.binding.toUpperCase() === `${upper}_HD` ||
      d.name.toLowerCase() === lower.replace(/^d1-/, "") ||
      d.name.toLowerCase() === lower.replace(/^postgres-/, ""),
  )

  if (match) {
    return match
  }

  const available = allDbs
    .map((d) => `  - "${d.name}" (binding: ${d.binding}, dir: flare/db/${d.dirName})`)
    .join("\n")
  throw new Error(
    `Database target "${targetDbName}" was not found.\nAvailable databases:\n${available || "  (none discovered)"}`,
  )
}

/**
 * Searches across all Nuxt layers for Drizzle database schema files. If targetDb is passed, returns
 * schemas only for that target database. If targetDb is omitted, returns all discovered schema
 * files across all databases.
 */
export function findSchemaFiles(layers: readonly LayerLike[], targetDb?: string): string[] {
  if (targetDb) {
    const target = resolveDatabaseTarget(layers, targetDb)
    return target.schemaFiles
  }

  const allDbs = discoverDatabases(layers)
  const files = new Set<string>()
  for (const db of allDbs) {
    for (const f of db.schemaFiles) {
      files.add(f)
    }
  }

  return Array.from(files)
}
