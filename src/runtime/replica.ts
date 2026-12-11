import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  D1ExecResult,
  NuxtFlareDB,
  D1ReplicaOptions,
} from "./types/d1"

export type { D1ReplicaOptions } from "./types/d1"

/**
 * Detects whether a SQL query modifies database state.
 *
 * Supports SQLite statements, Common Table Expressions (WITH), comments, and PRAGMA directives.
 */
export function isWriteQuery(sql: string): boolean {
  if (!sql || typeof sql !== "string") return false

  // Strip block comments /* ... */ and line comments -- ...
  let clean = sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/--.*$/gm, "")
    .trim()

  if (!clean) return false

  // Handle Common Table Expressions (WITH cte AS (...) SELECT ... vs WITH cte AS (...) INSERT ...)
  if (/^WITH\b/i.test(clean)) {
    let depth = 0
    let hasOpenedParen = false
    let inQuotes: string | null = null
    let i = 4 // right after "WITH"
    while (i < clean.length) {
      const char = clean[i]
      if (inQuotes) {
        if (char === inQuotes) inQuotes = null
      } else if (char === "'" || char === '"' || char === "`") {
        inQuotes = char
      } else if (char === "(") {
        depth++
        hasOpenedParen = true
      } else if (char === ")") {
        depth--
        if (depth === 0 && hasOpenedParen) {
          const nextPart = clean.slice(i + 1).trimStart()
          if (nextPart.startsWith(",")) {
            hasOpenedParen = false
            i = clean.indexOf(",", i)
          } else if (nextPart.length > 0) {
            clean = nextPart
            break
          }
        }
      }
      i++
    }
  }

  const firstWord = clean.match(/^\w+/)?.[0]?.toUpperCase() || ""

  const writeCommands = new Set([
    "INSERT",
    "UPDATE",
    "DELETE",
    "REPLACE",
    "CREATE",
    "DROP",
    "ALTER",
    "TRUNCATE",
    "ATTACH",
    "DETACH",
    "REINDEX",
    "VACUUM",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "SAVEPOINT",
    "RELEASE",
  ])

  if (writeCommands.has(firstWord)) {
    return true
  }

  // PRAGMA directives: PRAGMA key = value is a write; PRAGMA table_info is a read
  if (firstWord === "PRAGMA") {
    return clean.includes("=")
  }

  return false
}

/** Resolves the read replica binding or creates a D1 replication session. */
export function resolveD1ReplicaBinding(
  primaryD1: D1Database,
  bindingName?: string,
  options?: D1ReplicaOptions,
): { replicaD1: D1Database; session?: any } {
  const resolvedBinding = resolveRuntimeBinding("db", bindingName, "DB")
  let env: Record<string, any> = {}
  try {
    env = getCloudflareEnv(options?.event)
  } catch {}

  // 1. Explicit replica binding configured in Cloudflare environment
  const replicaBinding =
    env[`${resolvedBinding}_REPLICA`] ||
    env[`${resolvedBinding}_READ_REPLICA`] ||
    (resolvedBinding === "DB" ? env["DB_REPLICA"] || env["DB_READ_REPLICA"] : undefined)

  if (replicaBinding && typeof replicaBinding.prepare === "function") {
    return { replicaD1: replicaBinding as D1Database }
  }

  // 2. Cloudflare D1 Sessions API (withSession)
  if (typeof (primaryD1 as any).withSession === "function") {
    const sessionToken =
      options?.bookmark ||
      (typeof options?.replica === "string" ? options.replica : "first-unconstrained")

    try {
      const session = (primaryD1 as any).withSession(sessionToken)
      if (session && typeof session.prepare === "function") {
        return { replicaD1: session as D1Database, session }
      }
    } catch {
      // If withSession fails or invalid token, fall back to primary
    }
  }

  // 3. Fallback to primary database if no replica or withSession available
  return { replicaD1: primaryD1 }
}

/**
 * Creates a replica-routed `NuxtFlareDB` instance.
 *
 * Directs read queries (e.g. SELECT) to the nearest Cloudflare D1 read replica, while transparently
 * executing write queries (INSERT, UPDATE, DELETE, CREATE, etc.) on the primary D1 database.
 *
 * If a read query on the replica encounters a failure, it automatically falls back to the primary
 * database to ensure high availability.
 */
export function createReplicaRoutedD1(
  primaryD1: D1Database,
  options?: D1ReplicaOptions,
  bindingName?: string,
): NuxtFlareDB {
  const { replicaD1, session } = resolveD1ReplicaBinding(primaryD1, bindingName, options)
  const fallback = options?.fallbackToPrimary !== false

  // Track latest bookmark observed and whether a write occurred without a D1 session
  let latestBookmark: string | null =
    options?.bookmark ||
    (typeof options?.replica === "string" &&
    !["first-unconstrained", "first-primary"].includes(options.replica)
      ? options.replica
      : null)
  let hasWrittenWithoutSession = false

  const writeTarget: D1Database = session ?? primaryD1
  const getReadTarget = (): D1Database =>
    hasWrittenWithoutSession && !session ? primaryD1 : replicaD1

  function updateBookmark(target: any, result?: any) {
    if (target && typeof target.getBookmark === "function") {
      try {
        const bm = target.getBookmark()
        if (bm) latestBookmark = bm
      } catch {}
    }
    const metaBookmark = result?.meta?.bookmark
    if (typeof metaBookmark === "string" && metaBookmark.length > 0) {
      latestBookmark = metaBookmark
    }
  }

  function createStatementWrapper(
    query: string,
    boundValues: any[] = [],
  ): D1PreparedStatement & { _isWrite: boolean; _query: string; _boundValues: any[] } {
    const isWrite = isWriteQuery(query)

    async function executeQuery<R>(
      execOnStmt: (stmt: D1PreparedStatement) => Promise<R>,
    ): Promise<R> {
      if (isWrite) {
        const stmt = writeTarget.prepare(query).bind(...boundValues)
        const result = await execOnStmt(stmt)
        if (!session) hasWrittenWithoutSession = true
        updateBookmark(writeTarget, result)
        return result
      }

      const target = getReadTarget()
      try {
        const stmt = target.prepare(query).bind(...boundValues)
        const result = await execOnStmt(stmt)
        updateBookmark(target, result)
        return result
      } catch (err: any) {
        if (fallback && target !== primaryD1) {
          const stmt = primaryD1.prepare(query).bind(...boundValues)
          const result = await execOnStmt(stmt)
          updateBookmark(primaryD1, result)
          return result
        }
        throw err
      }
    }

    return {
      _isWrite: isWrite,
      _query: query,
      _boundValues: boundValues,

      bind(...values: any[]) {
        return createStatementWrapper(query, values)
      },

      first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        return executeQuery(
          (stmt) => (colName ? stmt.first(colName) : stmt.first()) as Promise<T | null>,
        )
      },

      all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return executeQuery((stmt) => stmt.all<T>())
      },

      run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return executeQuery((stmt) => stmt.run<T>())
      },

      raw<T = unknown[]>(): Promise<T[]> {
        return executeQuery((stmt) => stmt.raw<T>())
      },
    }
  }

  function unwrapStatements(
    target: D1Database,
    statements: D1PreparedStatement[],
  ): D1PreparedStatement[] {
    return statements.map((s) => {
      const anyS = s as any
      return anyS._query ? target.prepare(anyS._query).bind(...(anyS._boundValues || [])) : s
    })
  }

  return {
    prepare(query: string) {
      return createStatementWrapper(query)
    },

    async batch<T = Record<string, unknown>>(
      statements: D1PreparedStatement[],
    ): Promise<D1Result<T>[]> {
      const hasWrite = statements.some((s) => {
        const anyS = s as any
        return anyS._isWrite || (anyS._query && isWriteQuery(anyS._query))
      })

      if (hasWrite) {
        const res = await writeTarget.batch<T>(unwrapStatements(writeTarget, statements))
        if (!session) hasWrittenWithoutSession = true
        updateBookmark(writeTarget, res?.[res.length - 1])
        return res
      }

      const target = getReadTarget()
      try {
        const res = await target.batch<T>(unwrapStatements(target, statements))
        updateBookmark(target, res?.[res.length - 1])
        return res
      } catch (err) {
        if (fallback && target !== primaryD1) {
          const res = await primaryD1.batch<T>(unwrapStatements(primaryD1, statements))
          updateBookmark(primaryD1, res?.[res.length - 1])
          return res
        }
        throw err
      }
    },

    async exec(query: string): Promise<D1ExecResult> {
      if (isWriteQuery(query)) {
        const res = await writeTarget.exec(query)
        if (!session) hasWrittenWithoutSession = true
        updateBookmark(writeTarget, res)
        return res
      }

      const target = getReadTarget()
      try {
        const res = await target.exec(query)
        updateBookmark(target, res)
        return res
      } catch (err) {
        if (fallback && target !== primaryD1) {
          const res = await primaryD1.exec(query)
          updateBookmark(primaryD1, res)
          return res
        }
        throw err
      }
    },

    dump() {
      return primaryD1.dump()
    },

    raw(bName?: string) {
      return bName ? primaryD1 : replicaD1
    },

    getBookmark() {
      updateBookmark(session)
      updateBookmark(replicaD1)
      updateBookmark(primaryD1)
      return latestBookmark
    },

    primary() {
      return primaryD1
    },

    replica() {
      return replicaD1
    },
  }
}
