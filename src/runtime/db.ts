import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import { createReplicaRoutedD1 } from "./replica"
import type {
  NuxtFlareDB,
  D1Database,
  D1PreparedStatement,
  D1Result,
  D1ExecResult,
  DatabaseDialect,
  DatabaseInfo,
  D1DatabaseOptions,
} from "./types/d1"
import type { CFEvent } from "./types/index"

export type { DatabaseDialect, DatabaseInfo, D1ReplicaOptions, D1DatabaseOptions } from "./types/d1"
export { createReplicaRoutedD1, isWriteQuery, resolveD1ReplicaBinding } from "./replica"

/** Returns the raw Cloudflare D1Database binding from the active environment. */
export function getD1Binding(bindingName?: string, event?: CFEvent): D1Database {
  const resolvedBinding = resolveRuntimeBinding("db", bindingName, "DB")
  const env = getCloudflareEnv(event)

  // Direct match or fallback resolution (e.g. "d1-analytics" -> ANALYTICS_DB, "analytics" -> ANALYTICS_DB)
  let binding = env[resolvedBinding]
  if (!binding && bindingName) {
    const raw = bindingName.replace(/^(d1-)/i, "")
    const upper = raw.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
    binding = env[`${upper}_DB`] || env[`D1_${upper}`] || env[upper]
  }
  binding = binding || env["DB"] || env["DATABASE"]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare D1 binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_DB_BINDING environment variable.`,
    )
  }

  return binding as D1Database
}

/** Creates a typed D1 database interface with optional read replica routing and event context. */
export function createDB(
  bindingNameOrOptions?: string | D1DatabaseOptions,
  eventOrOptions?: CFEvent | D1DatabaseOptions,
): NuxtFlareDB {
  let bindingName: string | undefined
  let event: CFEvent | undefined
  let replicaOpts: D1DatabaseOptions | undefined

  if (typeof bindingNameOrOptions === "string") {
    bindingName = bindingNameOrOptions
  } else if (bindingNameOrOptions && typeof bindingNameOrOptions === "object") {
    if (
      "node" in bindingNameOrOptions ||
      "context" in bindingNameOrOptions ||
      "req" in bindingNameOrOptions
    ) {
      event = bindingNameOrOptions as CFEvent
    } else {
      replicaOpts = bindingNameOrOptions as D1DatabaseOptions
      if (replicaOpts.event) event = replicaOpts.event
    }
  }

  if (eventOrOptions) {
    if ("node" in eventOrOptions || "context" in eventOrOptions || "req" in eventOrOptions) {
      event = eventOrOptions as CFEvent
    } else if (typeof eventOrOptions === "object") {
      replicaOpts = eventOrOptions as D1DatabaseOptions
      if (replicaOpts.event) event = replicaOpts.event
    }
  }

  let cachedPrimaryD1: D1Database | null = null
  let cachedRoutedTarget: NuxtFlareDB | null = null

  const getTarget = () => {
    const primaryD1 = getD1Binding(bindingName, event)
    if (replicaOpts?.replica) {
      const evtContext = (event as any)?.context
      const sessionKey = `_flare_replica_db_${bindingName || "DB"}_${String(replicaOpts.replica)}_${replicaOpts.bookmark || ""}`
      if (evtContext && evtContext[sessionKey]) {
        return evtContext[sessionKey] as NuxtFlareDB
      }
      if (cachedPrimaryD1 === primaryD1 && cachedRoutedTarget) {
        return cachedRoutedTarget
      }
      const routed = createReplicaRoutedD1(primaryD1, { ...replicaOpts, event }, bindingName)
      cachedPrimaryD1 = primaryD1
      cachedRoutedTarget = routed
      if (evtContext) {
        evtContext[sessionKey] = routed
      }
      return routed
    }
    return primaryD1
  }

  return {
    prepare: (query: string): D1PreparedStatement => {
      return getTarget().prepare(query)
    },
    batch: <T = Record<string, unknown>>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> => {
      return getTarget().batch<T>(statements)
    },
    exec: (query: string): Promise<D1ExecResult> => {
      return getTarget().exec(query)
    },
    dump: (): Promise<ArrayBuffer> => {
      return getTarget().dump()
    },
    raw: (bName?: string): D1Database => {
      return getD1Binding(bName || bindingName, event)
    },
    primary: () => {
      const target = getTarget()
      return (target as any).primary ? (target as any).primary() : target
    },
    replica: () => {
      const target = getTarget()
      return (target as any).replica ? (target as any).replica() : target
    },
    getBookmark: () => {
      const target = getTarget()
      return (target as any).getBookmark ? (target as any).getBookmark() : null
    },
  }
}

export const useD1: (
  bindingNameOrOptions?: string | D1DatabaseOptions,
  eventOrOptions?: CFEvent | D1DatabaseOptions,
) => NuxtFlareDB = createDB

/** Auto-imported `db` instance for direct Cloudflare D1 operations. */
export const db: NuxtFlareDB = createDB()

/**
 * Auto-imported `d1` instance for direct Cloudflare D1 operations. Always points directly to native
 * D1 SQL operations even when `db` is mapped to an ORM.
 */
export const d1: NuxtFlareDB = createDB()

/**
 * Automatically infers the database dialect from a connection URL string.
 *
 * Rules:
 *
 * - `postgres://` or `postgresql://` -> `"postgres"`
 * - `mysql://` or `mysql2://` -> `"mysql"`
 * - Otherwise (empty, sqlite://, file:) -> `"d1"` (Cloudflare D1 / SQLite default)
 */
export function detectDatabaseDialect(url?: string): DatabaseDialect {
  if (!url || typeof url !== "string") return "d1"
  const clean = url.trim().toLowerCase()
  if (clean.startsWith("postgres://") || clean.startsWith("postgresql://")) {
    return "postgres"
  }
  if (clean.startsWith("mysql://") || clean.startsWith("mysql2://")) {
    return "mysql"
  }
  return "d1"
}

/**
 * Returns active database connection info and inferred dialect based on DATABASE_URL, named
 * Hyperdrive binding, or Cloudflare environment variables.
 *
 * @param bindingOrEvent Optional binding name / URL string, or CFEvent context
 * @param maybeEvent Optional event context when first parameter is a binding name
 */
export function getDatabaseInfo(
  bindingOrEvent?: string | CFEvent,
  maybeEvent?: CFEvent,
): DatabaseInfo {
  let bindingName: string | undefined
  let event: CFEvent | undefined

  if (typeof bindingOrEvent === "string") {
    bindingName = bindingOrEvent
    event = maybeEvent
  } else {
    event = bindingOrEvent
  }

  let env: Record<string, any> = {}
  try {
    env = getCloudflareEnv(event)
  } catch {
    // In node/test environment without Cloudflare bindings
  }

  let hd: any
  let url: string | undefined

  if (bindingName) {
    if (
      bindingName.startsWith("postgres://") ||
      bindingName.startsWith("postgresql://") ||
      bindingName.startsWith("mysql://") ||
      bindingName.startsWith("mysql2://")
    ) {
      url = bindingName
    } else if (env[bindingName]?.connectionString) {
      hd = env[bindingName]
      url = hd.connectionString
    } else {
      const raw = bindingName.replace(/^(pg-|postgres-|ms-|mysql-)/i, "")
      const upper = raw.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
      const candidateHd =
        env[`${upper}_HD`] || env[`HYPERDRIVE_${upper}`] || env[`MYSQL_${upper}`] || env[upper]

      if (candidateHd?.connectionString) {
        hd = candidateHd
        url = hd.connectionString
      } else {
        url =
          env[`${bindingName}_URL`] ||
          env[`${upper}_URL`] ||
          env[`${upper}_DATABASE_URL`] ||
          (globalThis as any).process?.env?.[`${bindingName}_URL`] ||
          (globalThis as any).process?.env?.[`${upper}_URL`] ||
          env[`${bindingName}_DATABASE_URL`] ||
          (globalThis as any).process?.env?.[`${bindingName}_DATABASE_URL`] ||
          (globalThis as any).process?.env?.[`${upper}_DATABASE_URL`]
      }
    }
  }

  if (!url) {
    hd = env["HYPERDRIVE"] as any
    if (!bindingName || bindingName === "DB") {
      url =
        hd?.connectionString ||
        (globalThis as any).process?.env?.DATABASE_URL ||
        env["DATABASE_URL"] ||
        undefined
    }
  }

  const dialect = detectDatabaseDialect(url)

  return {
    dialect,
    isD1: dialect === "d1",
    isPostgres: dialect === "postgres",
    isMysql: dialect === "mysql",
    url,
    hasHyperdrive: Boolean(hd),
  }
}

/** Alias for getDatabaseInfo */
export const useDatabaseInfo: (
  bindingOrEvent?: string | CFEvent,
  maybeEvent?: CFEvent,
) => DatabaseInfo = getDatabaseInfo

export interface CursorPage<T> {
  items: T[]
  nextCursor: string | null
  hasMore: boolean
}

export interface CursorPaginationOptions<T> {
  /** Requested page size (clamped between 1 and `maxLimit`, default 20). */
  limit?: number
  /** Maximum allowed page size (default 100). */
  maxLimit?: number
  /** Opaque cursor from a previous page. */
  cursor?: string | null
  /** Derives the next cursor from the last item on the current page. */
  getCursor: (item: T) => string
}

/** Encodes a string or JSON-serializable cursor payload as URL-safe base64url. */
export function encodeCursor(payload: Record<string, unknown> | string): string {
  const raw = typeof payload === "string" ? payload : JSON.stringify(payload)
  const bytes = new TextEncoder().encode(raw)
  let binary = ""
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

/** Decodes a URL-safe base64url cursor created by `encodeCursor`, returning `null` if invalid. */
export function decodeCursor<T = Record<string, unknown>>(cursor: string): T | null {
  if (!cursor || typeof cursor !== "string") return null
  try {
    const padded = cursor
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(cursor.length / 4) * 4, "=")
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    const text = new TextDecoder().decode(bytes)
    try {
      return JSON.parse(text) as T
    } catch {
      return text as unknown as T
    }
  } catch {
    return null
  }
}

/** Builds a cursor-paginated slice from rows fetched with `limit + 1`. */
export function buildCursorPage<T>(
  rows: T[],
  limit: number,
  getCursor: (item: T) => string,
): CursorPage<T> {
  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows
  const lastItem = items[items.length - 1]
  return {
    items,
    hasMore,
    nextCursor: hasMore && lastItem ? getCursor(lastItem) : null,
  }
}

/**
 * Executes keyset/cursor pagination by requesting `limit + 1` rows from `fetcher` so `hasMore` and
 * `nextCursor` are computed without an extra `COUNT(*)` query.
 */
export async function paginateCursor<T>(
  fetcher: (opts: { limit: number; fetchLimit: number; cursor: string | null }) => Promise<T[]>,
  options: CursorPaginationOptions<T>,
): Promise<CursorPage<T>> {
  const maxLimit = Math.max(1, options.maxLimit ?? 100)
  const rawLimit = Number.isFinite(options.limit) ? Math.trunc(options.limit!) : 20
  const limit = Math.min(maxLimit, Math.max(1, rawLimit))
  const rows = await fetcher({
    limit,
    fetchLimit: limit + 1,
    cursor: options.cursor ?? null,
  })
  return buildCursorPage(rows, limit, options.getCursor)
}
