import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

import type { drizzle } from "drizzle-orm/node-sqlite"
import { resolve } from "pathe"

import { resolveDatabaseTarget, discoverDatabases } from "./drizzle.js"
import { resolveBinaryPath } from "./pkg.js"

export interface LocalDatabaseContext {
  sqlitePath: string
  schema: Record<string, any>
  db: ReturnType<typeof drizzle>
  customSeedPath: string | null
}

/** Searches `.wrangler/state/v3/d1/miniflare-D1DatabaseObject/` for the local SQLite file. */
export function findLocalD1Database(cwd: string): string | null {
  const possibleDirs = [
    resolve(cwd, ".wrangler/state/v3/d1/miniflare-D1DatabaseObject"),
    resolve(cwd, ".data/db"),
  ]

  for (const dir of possibleDirs) {
    if (existsSync(dir)) {
      const files = readdirSync(dir)
        .filter((f) => f.endsWith(".sqlite") || f.endsWith(".db"))
        .filter((f) => !f.endsWith("-journal") && !f.endsWith("-wal") && !f.endsWith("-shm"))

      if (files.length === 1) {
        return resolve(dir, files[0]!)
      }
      if (files.length > 1) {
        // Sort by modified time descending
        const sorted = files
          .map((f) => ({ path: resolve(dir, f), mtime: statSync(resolve(dir, f)).mtimeMs }))
          .sort((a, b) => b.mtime - a.mtime)
        return sorted[0]!.path
      }
    }
  }

  return null
}

function resolveJitiEntry(cwd: string): string | null {
  const pkgReq = createRequire(resolve(cwd, "package.json"))
  const selfReq = createRequire(import.meta.url)
  const resolvers: Array<() => string> = [
    () => pkgReq.resolve("jiti"),
    () => selfReq.resolve("jiti"),
    () => createRequire(selfReq.resolve("@nuxt/kit")).resolve("jiti"),
    () => createRequire(pkgReq.resolve("@nuxt/kit")).resolve("jiti"),
    () => createRequire(pkgReq.resolve("nuxt")).resolve("jiti"),
  ]
  for (const fn of resolvers) {
    try {
      return fn()
    } catch {}
  }
  return null
}

/** Dynamically resolves and creates a Jiti instance for executing TS files. */
export async function getJiti(cwd: string): Promise<any> {
  const sharedDir = resolve(cwd, "shared")
  const dbDir = resolve(cwd, "flare/db")
  const alias: Record<string, string> = {
    "#shared": sharedDir,
    "#shared/": `${sharedDir}/`,
    "~~": cwd,
    "~~/": `${cwd}/`,
    "~": cwd,
    "~/": `${cwd}/`,
    "#db": dbDir,
    "#db/": `${dbDir}/`,
  }
  const jitiEntry = resolveJitiEntry(cwd)
  // @ts-ignore
  const jitiMod = await import(jitiEntry ? pathToFileURL(jitiEntry).href : ("jiti" as any))
  const createJiti = jitiMod.createJiti || jitiMod.default?.createJiti || jitiMod.default || jitiMod
  return createJiti(cwd, { interopDefault: true, alias })
}

/** Loads the project schema and initializes a local Drizzle database instance connected to local D1. */
export async function getLocalDatabaseContext(
  cwd: string,
  nuxtConfig: any,
  targetDb?: string,
): Promise<LocalDatabaseContext> {
  const sqlitePath = findLocalD1Database(cwd)
  if (!sqlitePath) {
    throw new Error(
      `No local D1 database found in .wrangler/state/v3/d1.\n` +
        `Please apply migrations first: nf db:migrate`,
    )
  }

  const flareOpts = nuxtConfig?.flare || {}
  const layers = nuxtConfig._layers || [{ cwd, config: nuxtConfig }]
  const target = resolveDatabaseTarget(layers, targetDb, flareOpts)
  const schemaFiles = target.schemaFiles

  if (schemaFiles.length === 0) {
    const hint = target.isPrimary ? "flare/db/schema.ts" : `flare/db/${target.dirName}/schema.ts`
    throw new Error(
      `No database schema files found for "${target.name}". Create a schema file at ${hint} first.`,
    )
  }

  const jiti = await getJiti(cwd)

  // Aggregate all schema exports
  const schema: Record<string, any> = {}
  for (const file of schemaFiles) {
    try {
      const mod = await jiti.import(file)
      Object.assign(schema, mod)
    } catch (err: any) {
      console.warn(`[flare] Warning: Failed to import schema file ${file}: ${err?.message || err}`)
    }
  }

  const { drizzle: initDrizzle } = await import("drizzle-orm/node-sqlite")
  const db = (initDrizzle as any)(sqlitePath)

  // Check for custom seed script
  let customSeedPath: string | null = null
  const seedCandidates = target.isPrimary
    ? [
        resolve(target.dir, "seed.ts"),
        resolve(target.dir, "seed.js"),
        resolve(cwd, "flare/db/seed.ts"),
        resolve(cwd, "flare/db/seed.js"),
      ]
    : [
        resolve(target.dir, "seed.ts"),
        resolve(target.dir, "seed.js"),
        resolve(cwd, `flare/db/seed-${target.name}.ts`),
        resolve(cwd, `flare/db/seed-${target.name}.js`),
      ]

  for (const candidate of seedCandidates) {
    if (existsSync(candidate)) {
      customSeedPath = candidate
      break
    }
  }

  return {
    sqlitePath,
    schema,
    db,
    customSeedPath,
  }
}

export interface ApplyD1MigrationsOptions {
  wranglerConfigPath?: string
  dbName?: string
  serverDir?: string
  remote?: boolean
  label?: string
}

/**
 * Automatically applies unapplied D1 database migrations. Safe to call on dev server startup or
 * during build: checks if migration files exist, runs wrangler migrations apply, and handles
 * non-interactive confirmation automatically.
 */
export function applyD1Migrations(cwd: string, options: ApplyD1MigrationsOptions = {}): boolean {
  const isWindows = process.platform === "win32"
  let execPath = resolveBinaryPath("wrangler", cwd)
  if (!execPath) {
    execPath = isWindows ? "wrangler.cmd" : "wrangler"
  }

  const rootWranglerPath = resolve(cwd, "wrangler.json")
  const wranglerConfigPath =
    options.wranglerConfigPath ||
    (existsSync(rootWranglerPath) ? rootWranglerPath : resolve(cwd, ".nuxt/wrangler.json"))

  // Discover all D1 databases across the project
  const dbs = discoverDatabases([{ cwd }], {})
  const d1Dbs = dbs.filter((d) => d.dialect === "sqlite")

  // Check if a directory has .sql migration files
  const hasSql = (dir?: string | null) => {
    if (!dir || !existsSync(dir)) return false
    try {
      const entries = readdirSync(dir, { withFileTypes: true })
      return entries.some(
        (e) =>
          (e.isFile() && e.name.endsWith(".sql")) ||
          (e.isDirectory() && existsSync(resolve(dir, e.name, "migration.sql"))),
      )
    } catch {
      return false
    }
  }

  // Filter to D1 databases that have migrations
  const targets = (
    options.dbName ? d1Dbs.filter((d) => d.binding === options.dbName) : d1Dbs
  ).filter((d) => hasSql(d.migrationsDir) || (d.isPrimary && hasSql(resolve(cwd, "db/migrations"))))

  if (targets.length === 0) {
    return true
  }

  let allSuccess = true
  for (const target of targets) {
    const dbName = target.binding
    const wranglerArgs = ["d1", "migrations", "apply", dbName]
    if (existsSync(wranglerConfigPath)) {
      wranglerArgs.push("-c", wranglerConfigPath)
    }

    if (options.remote) {
      wranglerArgs.push("--remote")
    } else {
      wranglerArgs.push("--local", "--persist-to", resolve(cwd, ".wrangler/state"))
    }

    const targetLabel = options.remote ? "remote Cloudflare D1" : "local Cloudflare D1"
    const actionLabel = options.label || "Auto-checking"
    console.log(`⚡ [flare] ${actionLabel}: applying ${targetLabel} migrations for ${dbName}...`)

    try {
      const result = spawnSync(execPath, wranglerArgs, {
        cwd,
        stdio: "inherit",
        shell: isWindows,
        env: { ...process.env, CI: "true" },
      })
      if (result.error) {
        console.error(
          `❌ [flare] Migration process error for ${dbName}: ${result.error.message || result.error}`,
        )
        allSuccess = false
      } else if (result.status !== 0) {
        console.error(
          `❌ [flare] Migration failed for ${dbName} (wrangler exited with code ${result.status}).`,
        )
        allSuccess = false
      }
    } catch (err: any) {
      console.error(`❌ [flare] Migration failed for ${dbName}: ${err?.message || err}`)
      allSuccess = false
    }
  }

  return allSuccess
}
