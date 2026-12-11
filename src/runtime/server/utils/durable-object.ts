import { getCloudflareEnv, resolveRuntimeBinding } from "../../bindings"
import type {
  DurableObjectId,
  DurableObjectStub,
  DurableObjectNamespace,
  DurableObjectStorage,
  DurableObjectState,
  DurableObjectRPCStub,
  DurableObjectDefinition,
  DurableObjectClass,
  SqlStorage,
  SqlStorageCursor,
} from "../../types/durable-object"
import type { CFEvent } from "../../types/index"

export type {
  DurableObjectId,
  DurableObjectStub,
  DurableObjectNamespace,
  DurableObjectStorage,
  DurableObjectState,
  DurableObjectContext,
  DurableObjectRPCStub,
  DurableObjectDefinition,
  DurableObjectClass,
  DurableObjectsOptions,
  SqlStorage,
  SqlStorageCursor,
} from "../../types/durable-object"

// ── In-Memory Embedded SQLite Simulator ─────────────────────────────────────────

export class InMemorySqlStorageCursor<T = Record<string, any>> implements SqlStorageCursor<T> {
  constructor(
    private readonly rows: T[],
    public readonly columnNames: string[] = [],
    public readonly rowsRead: number = 0,
    public readonly rowsWritten: number = 0,
  ) {}

  toArray(): T[] {
    return [...this.rows]
  }

  one(): T | null {
    return this.rows.length > 0 ? this.rows[0] : null
  }

  [Symbol.iterator](): Iterator<T> {
    return this.rows[Symbol.iterator]()
  }
}

interface InMemoryTableSchema {
  name: string
  columns: string[]
  rows: Record<string, any>[]
}

export class InMemorySqlStorage implements SqlStorage {
  private tables = new Map<string, InMemoryTableSchema>()

  get databaseSize(): number {
    let bytes = 0
    for (const table of this.tables.values()) {
      bytes += JSON.stringify(table).length
    }
    return bytes
  }

  exec<T = Record<string, any>>(query: string, ...bindings: any[]): SqlStorageCursor<T> {
    const trimmed = query.trim()
    const bindingQueue = [...bindings]
    const upper = trimmed.toUpperCase()

    // 1. CREATE TABLE [IF NOT EXISTS] tableName (col1 type, col2 type, ...)
    if (upper.startsWith("CREATE TABLE")) {
      const match = trimmed.match(
        /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([^\s(]+)\s*\(([\s\S]+)\)/i,
      )
      if (match) {
        const tableName = match[1].replace(/["`]/g, "").trim().toLowerCase()
        const colDefs = match[2].split(",")
        const columns: string[] = []
        for (const colDef of colDefs) {
          const colName = colDef.trim().split(/\s+/)[0]?.replace(/["`]/g, "")
          if (
            colName &&
            !["PRIMARY", "KEY", "CONSTRAINT", "FOREIGN"].includes(colName.toUpperCase())
          ) {
            columns.push(colName)
          }
        }
        if (!this.tables.has(tableName)) {
          this.tables.set(tableName, { name: tableName, columns, rows: [] })
        }
        return new InMemorySqlStorageCursor<T>([], columns, 0, 0)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    // 2. DROP TABLE [IF EXISTS] tableName
    if (upper.startsWith("DROP TABLE")) {
      const match = trimmed.match(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([^\s;]+)/i)
      if (match) {
        const tableName = match[1].replace(/["`]/g, "").trim().toLowerCase()
        this.tables.delete(tableName)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    // 3. INSERT INTO tableName [(col1, col2)] VALUES (?, ?)
    if (upper.startsWith("INSERT INTO") || upper.startsWith("INSERT OR REPLACE INTO")) {
      const match = trimmed.match(
        /INSERT(?:\s+OR\s+REPLACE)?\s+INTO\s+([^\s(]+)(?:\s*\(([^)]+)\))?\s+VALUES\s*\(([^)]+)\)/i,
      )
      if (match) {
        const tableName = match[1].replace(/["`]/g, "").trim().toLowerCase()
        let table = this.tables.get(tableName)
        if (!table) {
          table = { name: tableName, columns: [], rows: [] }
          this.tables.set(tableName, table)
        }

        const colNames = match[2]
          ? match[2].split(",").map((c) => c.replace(/["`]/g, "").trim())
          : table.columns

        const valPlaceholders = match[3].split(",").map((v) => v.trim())
        const row: Record<string, any> = {}

        for (let i = 0; i < valPlaceholders.length; i++) {
          const p = valPlaceholders[i]
          const col = colNames[i] || `col_${i}`
          let val: any
          if (p === "?") {
            val = bindingQueue.shift()
          } else if (p.startsWith("'") && p.endsWith("'")) {
            val = p.slice(1, -1)
          } else if (!isNaN(Number(p))) {
            val = Number(p)
          } else if (p.toLowerCase() === "true") {
            val = true
          } else if (p.toLowerCase() === "false") {
            val = false
          } else if (p.toLowerCase() === "null") {
            val = null
          } else {
            val = p
          }
          row[col] = val
          if (!table.columns.includes(col)) {
            table.columns.push(col)
          }
        }

        table.rows.push(row)
        return new InMemorySqlStorageCursor<T>([], table.columns, 0, 1)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    // 4. SELECT ... FROM tableName ...
    if (upper.startsWith("SELECT")) {
      const match = trimmed.match(/SELECT\s+([\s\S]+?)\s+FROM\s+([^\s;]+)([\s\S]*)/i)
      if (match) {
        const selectFields = match[1].trim()
        const tableName = match[2].replace(/["`]/g, "").trim().toLowerCase()
        const rest = match[3] || ""
        const table = this.tables.get(tableName)

        if (!table) {
          return new InMemorySqlStorageCursor<T>([], [], 0, 0)
        }

        let filteredRows = [...table.rows]
        const rowsRead = filteredRows.length

        // Parse WHERE clause
        const whereMatch = rest.match(/WHERE\s+([\s\S]+?)(?=\s+ORDER\s+BY|\s+LIMIT|\s+OFFSET|$)/i)
        if (whereMatch) {
          const conditionStr = whereMatch[1].trim()
          const qCount = (conditionStr.match(/\?/g) || []).length
          const whereBindings = bindingQueue.splice(0, qCount)
          filteredRows = filteredRows.filter((r) =>
            this.evalCondition(r, conditionStr, [...whereBindings]),
          )
        }

        // Parse ORDER BY
        const orderMatch = rest.match(/ORDER\s+BY\s+([^\s,]+)(?:\s+(ASC|DESC))?/i)
        if (orderMatch) {
          const orderCol = orderMatch[1].replace(/["`]/g, "").trim()
          const isDesc = (orderMatch[2] || "ASC").toUpperCase() === "DESC"
          filteredRows.sort((a, b) => {
            const valA = a[orderCol]
            const valB = b[orderCol]
            if (valA === valB) return 0
            if (valA === undefined || valA === null) return isDesc ? 1 : -1
            if (valB === undefined || valB === null) return isDesc ? -1 : 1
            if (valA < valB) return isDesc ? 1 : -1
            return isDesc ? -1 : 1
          })
        }

        // Parse OFFSET & LIMIT
        const offsetMatch = rest.match(/OFFSET\s+(\d+|\?)/i)
        if (offsetMatch) {
          const offsetVal =
            offsetMatch[1] === "?" ? Number(bindingQueue.shift()) : Number(offsetMatch[1])
          filteredRows = filteredRows.slice(offsetVal)
        }

        const limitMatch = rest.match(/LIMIT\s+(\d+|\?)/i)
        if (limitMatch) {
          const limitVal =
            limitMatch[1] === "?" ? Number(bindingQueue.shift()) : Number(limitMatch[1])
          filteredRows = filteredRows.slice(0, limitVal)
        }

        // Handle SELECT COUNT(*)
        if (/COUNT\s*\(\s*\*\s*\)/i.test(selectFields)) {
          const countRows = [{ "count(*)": filteredRows.length, count: filteredRows.length }] as any
          return new InMemorySqlStorageCursor<T>(countRows, ["count"], rowsRead, 0)
        }

        // Project columns
        let resultRows: any[]
        let colNames: string[]

        if (selectFields === "*") {
          resultRows = filteredRows.map((r) => ({ ...r }))
          colNames = table.columns
        } else {
          const requestedCols = selectFields.split(",").map((c) => c.replace(/["`]/g, "").trim())
          colNames = requestedCols
          resultRows = filteredRows.map((r) => {
            const projected: Record<string, any> = {}
            for (const col of requestedCols) {
              projected[col] = r[col]
            }
            return projected
          })
        }

        return new InMemorySqlStorageCursor<T>(resultRows as T[], colNames, rowsRead, 0)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    // 5. UPDATE tableName SET col1 = ?, ... [WHERE ...]
    if (upper.startsWith("UPDATE")) {
      const match = trimmed.match(/UPDATE\s+([^\s]+)\s+SET\s+([\s\S]+?)(?:\s+WHERE\s+([\s\S]+))?$/i)
      if (match) {
        const tableName = match[1].replace(/["`]/g, "").trim().toLowerCase()
        const setClause = match[2].trim()
        const whereClause = match[3] ? match[3].trim() : undefined
        const table = this.tables.get(tableName)

        if (!table) return new InMemorySqlStorageCursor<T>([], [], 0, 0)

        const setQCount = (setClause.match(/\?/g) || []).length
        const setBindings = bindingQueue.splice(0, setQCount)

        const assignments = setClause.split(",").map((a) => {
          const [col, valExpr] = a.split("=").map((s) => s.trim())
          const cleanCol = col.replace(/["`]/g, "")
          let val: any
          if (valExpr === "?") {
            val = setBindings.shift()
          } else if (valExpr.startsWith("'") && valExpr.endsWith("'")) {
            val = valExpr.slice(1, -1)
          } else if (!isNaN(Number(valExpr))) {
            val = Number(valExpr)
          } else {
            val = valExpr
          }
          return { col: cleanCol, val }
        })

        const whereQCount = whereClause ? (whereClause.match(/\?/g) || []).length : 0
        const whereBindings = bindingQueue.splice(0, whereQCount)

        let written = 0
        for (const row of table.rows) {
          if (!whereClause || this.evalCondition(row, whereClause, [...whereBindings])) {
            for (const { col, val } of assignments) {
              row[col] = val
            }
            written++
          }
        }
        return new InMemorySqlStorageCursor<T>([], table.columns, table.rows.length, written)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    // 6. DELETE FROM tableName [WHERE ...]
    if (upper.startsWith("DELETE FROM")) {
      const match = trimmed.match(/DELETE\s+FROM\s+([^\s]+)(?:\s+WHERE\s+([\s\S]+))?$/i)
      if (match) {
        const tableName = match[1].replace(/["`]/g, "").trim().toLowerCase()
        const whereClause = match[2] ? match[2].trim() : undefined
        const table = this.tables.get(tableName)

        if (!table) return new InMemorySqlStorageCursor<T>([], [], 0, 0)

        const initialCount = table.rows.length
        if (!whereClause) {
          table.rows = []
          return new InMemorySqlStorageCursor<T>([], table.columns, initialCount, initialCount)
        }

        const whereQCount = whereClause ? (whereClause.match(/\?/g) || []).length : 0
        const whereBindings = bindingQueue.splice(0, whereQCount)

        table.rows = table.rows.filter(
          (r) => !this.evalCondition(r, whereClause, [...whereBindings]),
        )
        const written = initialCount - table.rows.length
        return new InMemorySqlStorageCursor<T>([], table.columns, initialCount, written)
      }
      return new InMemorySqlStorageCursor<T>([], [], 0, 0)
    }

    return new InMemorySqlStorageCursor<T>([], [], 0, 0)
  }

  private evalCondition(row: Record<string, any>, conditionStr: string, bindings: any[]): boolean {
    const parts = conditionStr.split(/\s+AND\s+/i)
    for (const part of parts) {
      const match = part.trim().match(/([^\s<>=!]+)\s*(=|!=|<>|>|<|>=|<=|LIKE)\s*([\s\S]+)/i)
      if (!match) continue
      const col = match[1].replace(/["`]/g, "").trim()
      const op = match[2].toUpperCase()
      const valExpr = match[3].trim()

      let targetVal: any
      if (valExpr === "?") {
        targetVal = bindings.shift()
      } else if (valExpr.startsWith("'") && valExpr.endsWith("'")) {
        targetVal = valExpr.slice(1, -1)
      } else if (!isNaN(Number(valExpr))) {
        targetVal = Number(valExpr)
      } else {
        targetVal = valExpr
      }

      const actual = row[col]
      if (op === "=" && actual !== targetVal) return false
      if ((op === "!=" || op === "<>") && actual === targetVal) return false
      if (op === ">" && !(actual > targetVal)) return false
      if (op === "<" && !(actual < targetVal)) return false
      if (op === ">=" && !(actual >= targetVal)) return false
      if (op === "<=" && !(actual <= targetVal)) return false
      if (op === "LIKE") {
        const pattern = String(targetVal).replace(/%/g, ".*").replace(/_/g, ".")
        if (!new RegExp(`^${pattern}$`, "i").test(String(actual || ""))) return false
      }
    }
    return true
  }
}

// ── In-Memory Simulation Storage ────────────────────────────────────────────────

export class InMemoryDurableObjectStorage implements DurableObjectStorage {
  private store = new Map<string, any>()
  private alarmTime: number | null = null
  public readonly sql: SqlStorage = new InMemorySqlStorage()

  async get<T = unknown>(keyOrKeys: string | string[]): Promise<any> {
    if (Array.isArray(keyOrKeys)) {
      const result = new Map<string, T>()
      for (const k of keyOrKeys) {
        if (this.store.has(k)) {
          result.set(k, this.clone(this.store.get(k)))
        }
      }
      return result
    }
    const val = this.store.get(keyOrKeys)
    return val !== undefined ? this.clone(val) : undefined
  }

  async put<T = unknown>(keyOrEntries: string | Record<string, T>, value?: T): Promise<void> {
    if (typeof keyOrEntries === "object" && keyOrEntries !== null) {
      for (const [k, v] of Object.entries(keyOrEntries)) {
        this.store.set(k, this.clone(v))
      }
      return
    }
    this.store.set(keyOrEntries, this.clone(value))
  }

  async delete(keyOrKeys: string | string[]): Promise<any> {
    if (Array.isArray(keyOrKeys)) {
      let count = 0
      for (const k of keyOrKeys) {
        if (this.store.delete(k)) count++
      }
      return count
    }
    return this.store.delete(keyOrKeys)
  }

  async deleteAll(): Promise<void> {
    this.store.clear()
  }

  async list<T = unknown>(options?: {
    start?: string
    startAfter?: string
    end?: string
    prefix?: string
    reverse?: boolean
    limit?: number
  }): Promise<Map<string, T>> {
    let keys = Array.from(this.store.keys()).sort()
    if (options?.reverse) keys.reverse()

    if (options?.prefix) {
      keys = keys.filter((k) => k.startsWith(options.prefix!))
    }
    if (options?.start) {
      keys = keys.filter((k) => k >= options.start!)
    }
    if (options?.startAfter) {
      keys = keys.filter((k) => k > options.startAfter!)
    }
    if (options?.end) {
      keys = keys.filter((k) => k < options.end!)
    }
    if (options?.limit) {
      keys = keys.slice(0, options.limit)
    }

    const result = new Map<string, T>()
    for (const k of keys) {
      result.set(k, this.clone(this.store.get(k)))
    }
    return result
  }

  async transaction<T>(closure: (txn: DurableObjectStorage) => Promise<T>): Promise<T> {
    return await closure(this)
  }

  async setAlarm(scheduledTime: number | Date): Promise<void> {
    this.alarmTime = typeof scheduledTime === "number" ? scheduledTime : scheduledTime.getTime()
  }

  async getAlarm(): Promise<number | null> {
    return this.alarmTime
  }

  async deleteAlarm(): Promise<void> {
    this.alarmTime = null
  }

  private clone<T>(val: T): T {
    if (val === undefined || val === null || typeof val !== "object") return val
    try {
      return structuredClone(val)
    } catch {
      return JSON.parse(JSON.stringify(val))
    }
  }
}

class InMemoryDurableObjectId implements DurableObjectId {
  constructor(public readonly nameStr: string) {}

  toString(): string {
    return this.nameStr
  }

  equals(other: DurableObjectId): boolean {
    return this.nameStr === other.toString()
  }

  get name(): string {
    return this.nameStr
  }
}

export class InMemoryDurableObjectState implements DurableObjectState {
  id: DurableObjectId
  storage: DurableObjectStorage
  private webSockets: WebSocket[] = []

  constructor(name: string) {
    this.id = new InMemoryDurableObjectId(name)
    this.storage = new InMemoryDurableObjectStorage()
  }

  waitUntil(_promise: Promise<unknown>): void {
    // In-memory simulation: no-op, promise runs in background
  }

  async blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> {
    return await callback()
  }

  acceptWebSocket(ws: WebSocket): void {
    this.webSockets.push(ws)
  }

  getWebSockets(): WebSocket[] {
    return this.webSockets
  }
}

// ── Registry for Local Simulation ───────────────────────────────────────────────

const durableObjectRegistry = new Map<string, DurableObjectClass>()
const simulatedInstances = new Map<string, any>()

/** Register a Durable Object class in the local simulation registry. */
export function registerDurableObject(name: string, doClass: DurableObjectClass): void {
  const normalized = name.toUpperCase().replace(/[-_]/g, "")
  durableObjectRegistry.set(normalized, doClass)
  durableObjectRegistry.set(name, doClass)
}

/** Clear all in-memory Durable Object instances and registered classes (useful in tests). */
export function clearDurableObjectStore(): void {
  simulatedInstances.clear()
  durableObjectRegistry.clear()
}

// ── defineDurableObject Factory ─────────────────────────────────────────────────

/**
 * Defines a modern Cloudflare Durable Object with Remote Procedure Call (RPC) support.
 *
 * Supports both object-literal syntax (with `this.storage`, `this.state`, and `this.env`) and class
 * syntax.
 *
 * @example
 *   Object-literal syntax with RPC methods:
 *   ```ts
 *   export default defineDurableObject({
 *   async increment(by: number = 1) {
 *   const current = (await this.storage.get<number>("count")) || 0
 *   const next = current + by
 *   await this.storage.put("count", next)
 *   return next
 *   },
 *   async getCount() {
 *   return (await this.storage.get<number>("count")) || 0
 *   }
 *   })
 *   ```
 *
 * @example
 *   Class syntax:
 *   ```ts
 *   export default defineDurableObject(class CounterDO {
 *   constructor(public state: DurableObjectState, public env: Record<string, any>) {}
 *   async increment(by: number = 1) {
 *   const current = (await this.state.storage.get<number>("count")) || 0
 *   await this.state.storage.put("count", current + by)
 *   return current + by
 *   }
 *   })
 *   ```
 */
export function defineDurableObject<T extends Record<string, any>>(
  definitionOrClass: DurableObjectDefinition<T>,
): DurableObjectClass<T> {
  let GeneratedClass: DurableObjectClass<T>

  if (typeof definitionOrClass === "function") {
    // Class-based definition
    const BaseClass = definitionOrClass as DurableObjectClass<T>

    GeneratedClass = class extends (BaseClass as any) {
      state: DurableObjectState
      storage: DurableObjectStorage
      sql: SqlStorage
      env: Record<string, any>
      id: DurableObjectId

      constructor(state: DurableObjectState, env: Record<string, any>) {
        super(state, env)
        this.state = state
        this.storage = state?.storage
        this.sql = state?.storage?.sql
        this.env = env || {}
        this.id = state?.id
      }

      async fetch(request: Request): Promise<Response> {
        // Built-in HTTP RPC dispatcher fallback
        const rpcRes = await dispatchHttpRpc(this, request)
        if (rpcRes) return rpcRes

        if (typeof (super.fetch as any) === "function") {
          return await (super.fetch as any)(request)
        }
        return new Response("Not Found", { status: 404 })
      }
    } as any
  } else {
    // Object-literal definition
    const definition = definitionOrClass as T

    GeneratedClass = class {
      state: DurableObjectState
      storage: DurableObjectStorage
      sql: SqlStorage
      env: Record<string, any>
      id: DurableObjectId

      constructor(state: DurableObjectState, env: Record<string, any>) {
        this.state = state
        this.storage = state?.storage
        this.sql = state?.storage?.sql
        this.env = env || {}
        this.id = state?.id

        // Bind all user-defined methods
        for (const [key, val] of Object.entries(definition)) {
          if (typeof val === "function") {
            ;(this as any)[key] = val.bind(this)
          } else {
            ;(this as any)[key] = val
          }
        }
      }

      waitUntil(promise: Promise<unknown>): void {
        this.state?.waitUntil?.(promise)
      }

      async blockConcurrencyWhile<R>(callback: () => Promise<R>): Promise<R> {
        if (typeof this.state?.blockConcurrencyWhile === "function") {
          return await this.state.blockConcurrencyWhile(callback)
        }
        return await callback()
      }

      async fetch(request: Request): Promise<Response> {
        // Built-in HTTP RPC dispatcher fallback
        const rpcRes = await dispatchHttpRpc(this, request)
        if (rpcRes) return rpcRes

        if (typeof (this as any).handleFetch === "function") {
          return await (this as any).handleFetch(request)
        }
        return new Response("Not Found", { status: 404 })
      }
    } as any

    // Copy prototype methods to GeneratedClass prototype
    for (const [key, val] of Object.entries(definition)) {
      if (typeof val === "function") {
        ;(GeneratedClass.prototype as any)[key] = val
      }
    }
  }

  // Auto-register under definition name if provided
  const doName = (definitionOrClass as any).name || (definitionOrClass as any).className
  if (doName && doName !== "default" && doName !== "GeneratedClass") {
    registerDurableObject(doName, GeneratedClass)
  }

  return GeneratedClass
}

async function dispatchHttpRpc(instance: any, request: Request): Promise<Response | null> {
  const url = new URL(request.url)
  const prefixes = ["/__rpc/", "/rpc/"]
  const prefix = prefixes.find((p) => url.pathname.startsWith(p))
  if (!prefix) return null

  const methodName = url.pathname.slice(prefix.length)
  if (typeof instance[methodName] !== "function") {
    return Response.json(
      { success: false, error: `Method "${methodName}" not found on Durable Object` },
      { status: 404 },
    )
  }

  try {
    let args: any[] = []
    if (request.method === "POST") {
      const body = await request.json().catch(() => [])
      args = Array.isArray(body) ? body : [body]
    }
    const result = await instance[methodName](...args)
    return Response.json({ success: true, result })
  } catch (err: any) {
    return Response.json({ success: false, error: err?.message || String(err) }, { status: 500 })
  }
}

// ── In-Memory Simulated Namespace ───────────────────────────────────────────────

function createSimulatedNamespace<T>(
  bindingNameOrClass: string | DurableObjectClass<T>,
): DurableObjectNamespace<T> {
  const instances = new Map<string, any>()
  const isClass = typeof bindingNameOrClass === "function"
  const bindingName = isClass
    ? (bindingNameOrClass as any).name || "AnonymousDO"
    : String(bindingNameOrClass)

  const getOrCreateInstance = (idString: string) => {
    let instance = instances.get(idString)
    if (!instance) {
      let DOClass: any = isClass ? bindingNameOrClass : undefined
      if (!DOClass) {
        const normalized = bindingName.toUpperCase().replace(/[-_]/g, "")
        DOClass =
          durableObjectRegistry.get(normalized) ||
          durableObjectRegistry.get(bindingName) ||
          Array.from(durableObjectRegistry.values())[0]
      }

      const state = new InMemoryDurableObjectState(idString)
      const env = getCloudflareEnv()

      if (DOClass) {
        instance = new DOClass(state, env)
      } else {
        // Fallback default DO instance
        instance = {
          state,
          storage: state.storage,
          env,
          id: state.id,
          async fetch(req: Request) {
            return dispatchHttpRpc(this, req) || new Response("OK")
          },
        }
      }
      instances.set(idString, instance)
    }
    return instance
  }

  const createStub = (id: DurableObjectId): DurableObjectRPCStub<T> => {
    const idString = id.toString()
    const instance = getOrCreateInstance(idString)

    const baseStub: DurableObjectStub = {
      id,
      name: (id as any).name || idString,
      fetch: (req: Request | string, init?: RequestInit) => {
        const request = typeof req === "string" ? new Request(req, init) : req
        if (typeof instance.fetch === "function") {
          return instance.fetch(request)
        }
        return Promise.resolve(new Response("OK"))
      },
    }

    return new Proxy(baseStub, {
      get(target, prop, receiver) {
        if (prop in target) {
          return Reflect.get(target, prop, receiver)
        }
        // Direct RPC method execution against instance
        if (typeof instance[prop] === "function") {
          return async (...args: any[]) => {
            return await instance[prop](...args)
          }
        }
        return instance[prop]
      },
    }) as DurableObjectRPCStub<T>
  }

  return {
    newUniqueId: () => new InMemoryDurableObjectId(`uid_${crypto.randomUUID()}`),
    idFromName: (name: string) => new InMemoryDurableObjectId(name),
    idFromString: (id: string) => new InMemoryDurableObjectId(id),
    get: (id: DurableObjectId) => createStub(id),
    getByName: (name: string) => createStub(new InMemoryDurableObjectId(name)),
  }
}

// ── useDurableObject & getDurableObjectNamespace ────────────────────────────────

/**
 * Access a typed Cloudflare Durable Object Namespace.
 *
 * @param bindingName Binding name (e.g. "COUNTER", "FLARE_ROOM_DO") or Durable Object class
 * @param event Optional event context
 */
export function getDurableObjectNamespace<T = Record<string, any>>(
  bindingName: string | DurableObjectClass<T>,
  event?: CFEvent,
): DurableObjectNamespace<T> {
  if (typeof bindingName === "function") {
    return createSimulatedNamespace<T>(bindingName)
  }

  const resolved = resolveRuntimeBinding("do", bindingName, bindingName)
  const env = getCloudflareEnv(event)
  const nativeNs = env[resolved] || env[bindingName]

  if (nativeNs && typeof nativeNs.get === "function") {
    // Native Cloudflare Workers DO namespace
    return {
      newUniqueId: (opts) => nativeNs.newUniqueId(opts),
      idFromName: (name) => nativeNs.idFromName(name),
      idFromString: (id) => nativeNs.idFromString(id),
      get: (id) => wrapNativeStubRpc<T>(nativeNs.get(id)),
      getByName: (name) => wrapNativeStubRpc<T>(nativeNs.get(nativeNs.idFromName(name))),
    }
  }

  // Fallback to local in-memory simulation
  return createSimulatedNamespace<T>(resolved)
}

/**
 * Wraps a native Cloudflare Durable Object Stub with a modern RPC proxy.
 *
 * Forwards method calls directly to Cloudflare Workers RPC, with a fallback to HTTP fetch RPC
 * (`/__rpc/<method>`) if native method is not directly on target.
 */
function wrapNativeStubRpc<T>(stub: DurableObjectStub): DurableObjectRPCStub<T> {
  return new Proxy(stub, {
    get(target, prop, receiver) {
      if (prop in target) {
        const val = Reflect.get(target, prop, receiver)
        return typeof val === "function" ? val.bind(target) : val
      }

      // Modern direct RPC method call
      return async (...args: any[]) => {
        if (typeof (target as any)[prop] === "function") {
          return await (target as any)[prop](...args)
        }

        // Fallback HTTP RPC
        const res = await target.fetch(
          new Request(`https://durable-object.local/__rpc/${String(prop)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(args),
          }),
        )
        const json = await res.json()
        if (!json.success) {
          throw new Error(json.error || `RPC execution failed for "${String(prop)}"`)
        }
        return json.result
      }
    },
  }) as DurableObjectRPCStub<T>
}

/**
 * Access a modern typed Durable Object RPC stub by binding name and ID or name.
 *
 * @example
 *   ;```ts
 *   const counter = useDurableObject<CounterDO>("COUNTER", "user_42", event)
 *   const count = await counter.increment(5) // Direct RPC call!
 *   ```
 */
export function useDurableObject<T = Record<string, any>>(
  bindingName: string | DurableObjectClass<T>,
  idOrName: string | DurableObjectId,
  event?: CFEvent,
): DurableObjectRPCStub<T> {
  const ns = getDurableObjectNamespace<T>(bindingName, event)
  const id = typeof idOrName === "string" ? ns.idFromName(idOrName) : idOrName
  return ns.get(id)
}
