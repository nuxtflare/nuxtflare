import { defineRelations } from "drizzle-orm"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"

import * as _schema from "#flare/schema"

import type { CFEvent, NuxtFlareDrizzleDB, InferDrizzleRelations } from "../../index"
import { getD1Binding, getDatabaseInfo } from "../../index"
import { createReplicaRoutedD1 } from "../../replica"
import type { D1Database } from "../../types/d1"

export type { NuxtFlareDrizzleDB, InferDrizzleRelations } from "../../index"

type SchemaRelations = InferDrizzleRelations<typeof _schema>

const drizzleCache = new WeakMap<object, NuxtFlareDrizzleDB<SchemaRelations>>()
const pgDrizzleCache = new Map<string, NuxtFlareDrizzleDB<SchemaRelations>>()
const mysqlDrizzleCache = new Map<string, NuxtFlareDrizzleDB<SchemaRelations>>()

export interface UseDrizzleOptions<S extends Record<string, unknown> = typeof _schema> {
  schema?: S
  event?: CFEvent
  /**
   * Route reads to Cloudflare D1 Read Replicas:
   *
   * - `true`: routes to nearest replica using "first-unconstrained" session
   * - `"first-unconstrained"`: reads from nearest replica immediately
   * - `"first-primary"`: first query routed to primary, subsequent reads routed to replica
   * - `string`: bookmark token string to guarantee sequential consistency
   */
  replica?: boolean | "first-unconstrained" | "first-primary" | string
  /** Optional Cloudflare D1 session bookmark token. */
  bookmark?: string
  /** Automatically fallback to primary database if replica read fails. Default: `true`. */
  fallbackToPrimary?: boolean
}

/** Access a typed Drizzle ORM client connected to Cloudflare D1 or PostgreSQL. */
export function useDrizzle<S extends Record<string, unknown> = typeof _schema>(
  bindingNameOrOptions?: string | CFEvent | UseDrizzleOptions<S>,
  eventOrOptions?: CFEvent | UseDrizzleOptions<S>,
): NuxtFlareDrizzleDB<InferDrizzleRelations<S>> {
  let bindingName: string | undefined
  let event: CFEvent | undefined
  let activeSchema: any = _schema
  let replica: boolean | "first-unconstrained" | "first-primary" | string | undefined
  let bookmark: string | undefined
  let fallbackToPrimary = true

  let rawOpts: any

  if (typeof bindingNameOrOptions === "string") {
    bindingName = bindingNameOrOptions
    rawOpts = eventOrOptions
  } else if (bindingNameOrOptions && typeof bindingNameOrOptions === "object") {
    if (
      "node" in bindingNameOrOptions ||
      "context" in bindingNameOrOptions ||
      "req" in bindingNameOrOptions
    ) {
      event = bindingNameOrOptions as CFEvent
      rawOpts = eventOrOptions
    } else {
      rawOpts = bindingNameOrOptions
    }
  } else {
    rawOpts = eventOrOptions
  }

  if (rawOpts) {
    if ("node" in rawOpts || "context" in rawOpts || "req" in rawOpts) {
      event = rawOpts as CFEvent
    } else {
      if (rawOpts.schema) activeSchema = rawOpts.schema
      if (rawOpts.event) event = rawOpts.event
      if (rawOpts.replica !== undefined) replica = rawOpts.replica
      if (rawOpts.bookmark !== undefined) bookmark = rawOpts.bookmark
      if (rawOpts.fallbackToPrimary !== undefined) fallbackToPrimary = rawOpts.fallbackToPrimary
    }
  }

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

    const isDefaultSchema = activeSchema === _schema
    const cacheKey = `${dbInfo.url}:${isDefaultSchema ? "default" : "custom"}`
    let pgInstance = pgDrizzleCache.get(cacheKey)
    if (!pgInstance) {
      const client = postgresLib(dbInfo.url, {
        prepare: false,
        max: 1,
      })
      const relations = defineRelations(activeSchema as any)
      const rawDrizzle = drizzlePostgres({
        client,
        relations: relations as any,
        schema: activeSchema as any,
      } as any)
      pgInstance = Object.assign(rawDrizzle, {
        raw: () => client,
      }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
      if (isDefaultSchema) {
        pgDrizzleCache.set(cacheKey, pgInstance)
      }
    }
    return pgInstance as any
  }

  // 2. MySQL (via Hyperdrive — requires mysql2 peer dependency)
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

    const isDefaultSchema = activeSchema === _schema
    const cacheKey = `mysql:${dbInfo.url}:${isDefaultSchema ? "default" : "custom"}`
    let mysqlInstance = mysqlDrizzleCache.get(cacheKey)
    if (!mysqlInstance) {
      const mysqlCreatePool = mysqlLib.default?.createPool ?? mysqlLib.createPool
      const pool = mysqlCreatePool(dbInfo.url)
      const relations = defineRelations(activeSchema as any)
      const rawDrizzle = drizzleMysql({
        client: pool,
        relations: relations as any,
        schema: activeSchema as any,
      } as any)
      mysqlInstance = Object.assign(rawDrizzle, {
        raw: () => pool,
      }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
      if (isDefaultSchema) {
        mysqlDrizzleCache.set(cacheKey, mysqlInstance)
      }
    }
    return mysqlInstance as any
  }

  // 3. Cloudflare D1 (Default)
  const resolvedBinding =
    bindingName || (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  const primaryD1 = getD1Binding(resolvedBinding, event)

  let d1: D1Database = primaryD1

  if (replica) {
    // Within an active request event, reuse the same replica-routed session
    const evtContext = (event as any)?.context
    const sessionKey = `_flare_replica_${resolvedBinding}_${String(replica)}_${bookmark || ""}`
    if (evtContext && evtContext[sessionKey]) {
      d1 = evtContext[sessionKey]
    } else {
      d1 = createReplicaRoutedD1(
        primaryD1,
        {
          replica,
          bookmark,
          fallbackToPrimary,
          event,
        },
        resolvedBinding,
      )
      if (evtContext) {
        evtContext[sessionKey] = d1
      }
    }
  }

  const isDefaultSchema = activeSchema === _schema
  let instance = isDefaultSchema ? drizzleCache.get(d1) : undefined
  if (!instance) {
    const relations = defineRelations(activeSchema)
    const rawDrizzle = drizzleD1(d1, {
      relations: relations as any,
      schema: activeSchema as any,
    } as any)
    instance = Object.assign(rawDrizzle, {
      raw: (bName?: string) => getD1Binding(bName || resolvedBinding, event),
      getBookmark: () => (d1 as any).getBookmark?.() ?? null,
      primary: () => (d1 as any).primary?.() ?? primaryD1,
      replica: () => (d1 as any).replica?.() ?? primaryD1,
    }) as unknown as NuxtFlareDrizzleDB<SchemaRelations>
    if (isDefaultSchema) {
      drizzleCache.set(d1, instance)
    }
  }

  return instance as any
}

/** Auto-imported `db` client wrapping Cloudflare D1 with Drizzle ORM. */
const _dbCallable = function (
  nameOrOptions?: string | UseDrizzleOptions<any>,
  options?: UseDrizzleOptions<any>,
) {
  if (!nameOrOptions) return useDrizzle()
  if (typeof nameOrOptions === "object") {
    return useDrizzle(nameOrOptions)
  }
  const meta = (globalThis as any).__flare_db_meta__?.[nameOrOptions]
  if (options) {
    return useDrizzle(meta ? meta.binding : nameOrOptions, {
      ...options,
      schema: options.schema ?? meta?.schema,
    })
  }
  const registered = (globalThis as any).__flare_db_clients__?.[nameOrOptions]
  if (registered) return registered
  return createDbProxy(nameOrOptions)
}

export const db: NuxtFlareDrizzleDB<SchemaRelations> & {
  (options: UseDrizzleOptions<typeof _schema>): NuxtFlareDrizzleDB<SchemaRelations>
  (
    name?: string | UseDrizzleOptions<any>,
    options?: UseDrizzleOptions<any>,
  ): NuxtFlareDrizzleDB<any>
} = new Proxy(_dbCallable as any, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getD1Binding(bindingName)
    }
    const instance = useDrizzle()
    const val = (instance as any)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
  apply(_target, _thisArg, args: [any?, any?]) {
    return _dbCallable(args[0], args[1])
  },
})

/** Auto-imported `d1Db` alias for the primary D1 database. */
export const d1Db = db

/**
 * Creates a lazily-evaluated Proxy around a named database binding.
 *
 * @example
 *   ;```ts
 *   export const d1AnalyticsDb = createDbProxy("analytics")
 *   ```
 */
export function createDbProxy<S extends Record<string, unknown> = typeof _schema>(
  name?: string,
  customSchema?: S,
): NuxtFlareDrizzleDB<InferDrizzleRelations<S>> {
  return new Proxy({} as NuxtFlareDrizzleDB<InferDrizzleRelations<S>>, {
    get(_target, prop) {
      if (prop === "raw") {
        return (bindingName?: string) => getD1Binding(bindingName || name)
      }
      const instance = customSchema
        ? useDrizzle(name as string, { schema: customSchema })
        : useDrizzle(name as string)
      const val = (instance as any)[prop]
      if (typeof val === "function") {
        return val.bind(instance)
      }
      return val
    },
  })
}

/**
 * All exported tables, views, and relations from your schema (e.g. `db/d1/schema/` or
 * `db/schema.ts`).
 */
export const schema = Object.keys(_schema).includes("schema") ? (_schema as any).schema : _schema
