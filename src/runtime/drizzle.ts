import { defineRelations } from "drizzle-orm"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"

import { getD1Binding, getDatabaseInfo } from "./db"
import type { NuxtFlareDrizzleDB, InferDrizzleRelations } from "./types/drizzle"
import type { CFEvent } from "./types/index"

export type { NuxtFlareDrizzleDB, InferDrizzleRelations } from "./types/drizzle"

const drizzleCache = new WeakMap<object, NuxtFlareDrizzleDB<any>>()
const pgDrizzleCache = new Map<string, NuxtFlareDrizzleDB<any>>()

/**
 * Creates or accesses a typed Drizzle ORM client connected to Cloudflare D1 or PostgreSQL.
 *
 * Automatically detects whether to use D1 or PostgreSQL based on DATABASE_URL or Hyperdrive.
 *
 * @param schema The database schema containing tables
 * @param bindingName Optional Cloudflare D1 / Hyperdrive binding name (defaults to 'DB' or
 *   'HYPERDRIVE')
 * @param event Optional event context
 */
export function createDrizzle<TSchema extends Record<string, unknown>>(
  schema: TSchema,
  bindingName?: string,
  event?: CFEvent,
): NuxtFlareDrizzleDB<InferDrizzleRelations<TSchema>> {
  type SchemaRelations = InferDrizzleRelations<TSchema>

  const dbInfo = getDatabaseInfo(bindingName, event)

  // 1. PostgreSQL (via Hyperdrive or DATABASE_URL — requires postgres peer dependency)
  if (dbInfo.isPostgres && dbInfo.url) {
    let postgresLib: any
    let drizzlePostgres: any
    try {
      const req =
        (globalThis as any).require ||
        ((globalThis as any).process !== undefined && typeof require !== "undefined"
          ? require
          : undefined)
      if (req) {
        const pgMod = req("postgres")
        postgresLib = pgMod?.default || pgMod
        const pgDrizzleMod = req("drizzle-orm/postgres-js")
        drizzlePostgres = pgDrizzleMod?.drizzle || pgDrizzleMod?.default?.drizzle
      }
    } catch {
      // Peer dependency not available
    }

    if (!postgresLib || !drizzlePostgres) {
      throw new Error(
        `[flare] PostgreSQL runtime client requires the \`postgres\` package.\n` +
          `Install it with: pnpm add postgres`,
      )
    }

    const cacheKey = dbInfo.url
    let pgInstance = pgDrizzleCache.get(cacheKey)
    if (!pgInstance) {
      const client = postgresLib(dbInfo.url, {
        prepare: false, // Cloudflare Hyperdrive and transaction poolers recommend disabling prepared statements
        max: 1, // Edge workers are ephemeral per-request
      })
      const relations = defineRelations(schema as any)
      const rawDrizzle = drizzlePostgres({
        client,
        relations: relations as any,
        schema: schema as any,
      } as any)
      pgInstance = Object.assign(rawDrizzle, {
        raw: () => client,
      }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
      pgDrizzleCache.set(cacheKey, pgInstance)
    }
    return pgInstance as NuxtFlareDrizzleDB<SchemaRelations>
  }

  // 2. MySQL (via Hyperdrive)
  if (dbInfo.isMysql) {
    if (!dbInfo.url) {
      throw new Error(
        `[flare] MySQL database detected but no connection URL found.\n` +
          `Ensure your Hyperdrive binding exposes a connectionString (or set DATABASE_URL).`,
      )
    }
    let mysqlLib: any
    let drizzleMysql: any
    try {
      const req =
        (globalThis as any).require ||
        ((globalThis as any).process !== undefined && typeof require !== "undefined"
          ? require
          : undefined)
      if (req) {
        mysqlLib = req("mysql2/promise")
        drizzleMysql = req("drizzle-orm/mysql2").drizzle
      }
    } catch {
      // Peer dependency not available
    }

    if (!mysqlLib || !drizzleMysql) {
      throw new Error(
        `[flare] MySQL runtime client requires the \`mysql2\` package.\n` +
          `Install it with: pnpm add mysql2`,
      )
    }

    const cacheKey = `mysql:${dbInfo.url}`
    let mysqlInstance = pgDrizzleCache.get(cacheKey)
    if (!mysqlInstance) {
      const mysqlCreatePool = mysqlLib.default?.createPool ?? mysqlLib.createPool
      const pool = mysqlCreatePool(dbInfo.url)
      const relations = defineRelations(schema as any)
      const rawDrizzle = drizzleMysql({
        client: pool,
        relations: relations as any,
        schema: schema as any,
      } as any)
      mysqlInstance = Object.assign(rawDrizzle, {
        raw: () => pool,
      }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
      pgDrizzleCache.set(cacheKey, mysqlInstance)
    }
    return mysqlInstance as NuxtFlareDrizzleDB<SchemaRelations>
  }

  // 3. Cloudflare D1 (Default)
  const resolvedBinding =
    bindingName ||
    (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING ||
    (globalThis as any).process?.env?.DB_BINDING ||
    "DB"

  const d1 = getD1Binding(resolvedBinding, event)

  let instance = drizzleCache.get(d1)
  if (!instance) {
    const relations = defineRelations(schema as any)
    const rawDrizzle = drizzleD1(d1, { relations: relations as any })
    instance = Object.assign(rawDrizzle, {
      raw: (bName?: string) => getD1Binding(bName || resolvedBinding, event),
    }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
    drizzleCache.set(d1, instance)
  }

  return instance as NuxtFlareDrizzleDB<SchemaRelations>
}
