import type { CFEvent } from "./index"

/** Cloudflare D1 Database types. */

export interface D1Result<T = Record<string, unknown>> {
  results: T[]
  success: boolean
  meta: Record<string, unknown>
  error?: string
}

export interface D1ExecResult {
  count: number
  duration: number
}

export interface D1PreparedStatement {
  /** Bind parameters to the SQL query. */
  bind(...values: unknown[]): D1PreparedStatement

  /**
   * Return the first row matching the query. Optionally specify a column name to return only that
   * column value.
   */
  first<T = Record<string, unknown>>(): Promise<T | null>
  first<T = unknown>(colName: string): Promise<T | null>

  /** Execute the query and return all result rows. */
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>

  /** Execute a write query (INSERT, UPDATE, DELETE) and return execution metadata. */
  run<T = Record<string, unknown>>(): Promise<D1Result<T>>

  /** Return raw arrays of rows without column keys. */
  raw<T = unknown[]>(): Promise<T[]>
}

export interface D1DatabaseSession extends D1Database {
  /** Returns the session's latest bookmark token representing replication progress. */
  getBookmark(): string | null
}

export interface D1Database {
  /** Prepare a SQL query for execution. */
  prepare(query: string): D1PreparedStatement

  /** Execute multiple prepared statements sequentially in a single batch. */
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>

  /**
   * Execute one or more SQL statements directly (supports multiple statements separated by
   * semicolons).
   */
  exec(query: string): Promise<D1ExecResult>

  /** Dump the database as a SQLite binary format. */
  dump(): Promise<ArrayBuffer>

  /**
   * Creates a session for read replication consistency and routing.
   *
   * @param bookmark Optional bookmark token or routing constraint ("first-unconstrained" |
   *   "first-primary")
   */
  withSession?(bookmark?: string): D1DatabaseSession
}

export interface NuxtFlareDB extends D1Database {
  /** Access the raw underlying Cloudflare D1Database binding. */
  raw(bindingName?: string): D1Database

  /** Current session bookmark token for Cloudflare D1 read replicas. */
  getBookmark?(): string | null

  /** Access the underlying primary database binding directly. */
  primary?(): D1Database

  /** Access the underlying replica database binding directly. */
  replica?(): D1Database
}

/** Options for Cloudflare D1 Read Replica routing and sessions. */
export interface D1ReplicaOptions {
  /**
   * Route reads to Cloudflare D1 Read Replicas:
   *
   * - `true`: routes to nearest replica using "first-unconstrained" session
   * - `"first-unconstrained"`: reads from nearest replica immediately
   * - `"first-primary"`: first query routed to primary, subsequent reads routed to replica
   * - `string`: bookmark token string to guarantee sequential consistency
   */
  replica?: boolean | "first-unconstrained" | "first-primary" | string

  /** Cloudflare D1 session bookmark token. */
  bookmark?: string

  /** Automatically fallback to primary database if replica read fails. Default: `true`. */
  fallbackToPrimary?: boolean

  /** Optional Cloudflare event context. */
  event?: CFEvent
}

export interface D1DatabaseOptions extends D1ReplicaOptions {}

/** Inferred database dialect based on connection configuration. */
export type DatabaseDialect = "d1" | "postgres" | "mysql"

/** Runtime metadata for the active database connection. */
export interface DatabaseInfo {
  /** Inferred dialect: "d1" (Cloudflare D1 / SQLite), "postgres" (PostgreSQL), or "mysql" (MySQL) */
  dialect: DatabaseDialect
  /** Whether the active dialect is Cloudflare D1 (SQLite) */
  isD1: boolean
  /** Whether the active dialect is PostgreSQL */
  isPostgres: boolean
  /** Whether the active dialect is MySQL */
  isMysql: boolean
  /** Active connection URL if configured (from DATABASE_URL or Hyperdrive) */
  url?: string
  /** Whether a Cloudflare Hyperdrive connection pool binding is active */
  hasHyperdrive: boolean
}
