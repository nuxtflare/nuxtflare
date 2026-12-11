/** Cloudflare Durable Objects types for NuxtFlare Realtime. */

export interface DurableObjectId {
  toString(): string
  equals(other: DurableObjectId): boolean
  readonly name?: string
}

export interface DurableObjectStub {
  readonly id: DurableObjectId
  readonly name?: string
  fetch(request: Request | string, init?: RequestInit): Promise<Response>
}

export interface DurableObjectNamespace<T = unknown> {
  newUniqueId(options?: { jurisdiction?: string }): DurableObjectId
  idFromName(name: string): DurableObjectId
  idFromString(id: string): DurableObjectId
  get(id: DurableObjectId): DurableObjectRPCStub<T>
  /** Convenient helper: resolves or creates a stub using `idFromName(name)`. */
  getByName?(name: string): DurableObjectRPCStub<T>
}

export interface SqlStorageCursor<T = Record<string, unknown>> extends Iterable<T> {
  /** Array of column names present in the query results. */
  readonly columnNames: string[]
  /** Number of rows read from the database to satisfy the query. */
  readonly rowsRead: number
  /** Number of rows written/modified by this statement. */
  readonly rowsWritten: number
  /** Collects all matching rows into a standard array. */
  toArray(): T[]
  /** Returns the first row in the cursor, or null if the cursor is empty. */
  one(): T | null
}

export interface SqlStorage {
  /**
   * Executes an embedded SQLite statement with optional positional parameter bindings.
   *
   * @param query SQL query statement, e.g. "SELECT * FROM users WHERE age > ?"
   * @param bindings Positional parameter bindings for placeholder marks (?)
   */
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): SqlStorageCursor<T>

  /** Size of the embedded SQLite database in bytes. */
  readonly databaseSize: number
}

export interface DurableObjectStorage {
  /** Zero-latency embedded SQLite database interface directly inside this Durable Object isolate. */
  readonly sql: SqlStorage
  get<T = unknown>(key: string): Promise<T | undefined>
  get<T = unknown>(keys: string[]): Promise<Map<string, T>>
  put<T = unknown>(key: string, value: T): Promise<void>
  put<T = unknown>(entries: Record<string, T>): Promise<void>
  delete(key: string): Promise<boolean>
  delete(keys: string[]): Promise<number>
  deleteAll(): Promise<void>
  list<T = unknown>(options?: {
    start?: string
    startAfter?: string
    end?: string
    prefix?: string
    reverse?: boolean
    limit?: number
  }): Promise<Map<string, T>>
  transaction<T>(closure: (txn: DurableObjectStorage) => Promise<T>): Promise<T>
  setAlarm?(scheduledTime: number | Date): Promise<void>
  getAlarm?(): Promise<number | null>
  deleteAlarm?(): Promise<void>
}

export interface DurableObjectState {
  readonly id: DurableObjectId
  readonly storage: DurableObjectStorage
  waitUntil(promise: Promise<unknown>): void
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>
  acceptWebSocket(ws: WebSocket, tags?: string[]): void
  getWebSockets(tag?: string): WebSocket[]
  setWebSocketAutoResponse?(maybeReqResp?: unknown): void
  getWebSocketAutoResponse?(): unknown
  getWebSocketAutoResponseTimestamp?(ws: WebSocket): Date | null
}

/** Execution context provided to object-literal Durable Object methods via `this`. */
export interface DurableObjectContext {
  readonly state: DurableObjectState
  readonly storage: DurableObjectStorage
  /** Zero-latency embedded SQLite database interface directly on `this.sql`. */
  readonly sql: SqlStorage
  readonly env: Record<string, unknown>
  readonly id: DurableObjectId
  waitUntil(promise: Promise<unknown>): void
  blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>
}

/**
 * Modern typed RPC Stub for a Durable Object. Any method defined on the Durable Object can be
 * directly called as an asynchronous RPC call.
 */
export type DurableObjectRPCStub<T = unknown> = DurableObjectStub & {
  [K in keyof T]: T[K] extends (...args: infer P) => infer R
    ? (...args: P) => Promise<Awaited<R>>
    : T[K]
}

export type DurableObjectClass<T = unknown> = new (
  state: DurableObjectState,
  env: Record<string, unknown>,
) => T

export type DurableObjectDefinitionMethods = Record<string, unknown>

export type DurableObjectDefinition<
  T extends DurableObjectDefinitionMethods = DurableObjectDefinitionMethods,
> = (T & ThisType<DurableObjectContext & T>) | DurableObjectClass<T>

export interface DurableObjectsOptions {
  /** Directory containing Durable Object definition files (default: "server/durable-objects") */
  dir?: string
  /** Explicit bindings mapping (e.g. `{ COUNTER: { className: "CounterDO" } }`) */
  bindings?: Record<string, { className: string }>
}
