/**
 * Cloudflare Edge Test Harness & Mock Factory for NuxtFlare.
 *
 * Provides in-memory simulated Cloudflare Workers primitives (D1, KV, R2 Blob, Durable Objects, AI
 * Gateway) so developers can write unit and integration tests without needing remote Cloudflare
 * deployments or separate heavy dependencies.
 */

import { setCloudflareEnv } from "./bindings"

export interface MockD1PreparedStatement {
  bind(...values: any[]): MockD1PreparedStatement
  first<T = unknown>(colName?: string): Promise<T | null>
  all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta: any }>
  run(): Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }>
  raw<T = unknown>(): Promise<T[]>
}

export interface MockD1Database {
  prepare(query: string): MockD1PreparedStatement
  batch<T = unknown>(
    statements: MockD1PreparedStatement[],
  ): Promise<Array<{ results: T[]; success: boolean }>>
  exec(query: string): Promise<{ count: number; duration: number }>
  dump(): Promise<ArrayBuffer>
  withSession?(bookmark?: string): MockD1DatabaseSession
  _tables: Map<string, any[]>
  _queries: string[]
}

export interface MockD1DatabaseSession extends MockD1Database {
  getBookmark(): string | null
}

export interface MockKVNamespace {
  get(key: string, options?: any): Promise<any>
  getWithMetadata(key: string, options?: any): Promise<{ value: any; metadata: any }>
  put(key: string, value: any, options?: any): Promise<void>
  delete(key: string): Promise<void>
  list(options?: any): Promise<{
    keys: Array<{ name: string; expiration?: number; metadata?: any }>
    list_complete: boolean
    cursor?: string
  }>
  _store: Map<string, { value: any; metadata?: any; expiration?: number }>
}

export interface MockR2Bucket {
  get(key: string): Promise<any>
  put(key: string, value: any, options?: any): Promise<any>
  delete(keys: string | string[]): Promise<void>
  list(options?: any): Promise<any>
  head(key: string): Promise<any>
  createMultipartUpload(key: string, options?: any): Promise<any>
  resumeMultipartUpload(key: string, uploadId: string): any
  createPresignedUrl(key: string, options?: any): Promise<string>
  _store: Map<string, any>
}

export interface MockVectorizeIndex {
  query(
    vector: import("./types/vectorize").VectorizeVectorValues,
    options?: import("./types/vectorize").VectorizeQueryOptions,
  ): Promise<import("./types/vectorize").VectorizeQueryResult>
  insert(
    vectors: import("./types/vectorize").VectorizeVector[],
  ): Promise<import("./types/vectorize").VectorizeAsyncMutation>
  upsert(
    vectors: import("./types/vectorize").VectorizeVector[],
  ): Promise<import("./types/vectorize").VectorizeAsyncMutation>
  deleteByIds(ids: string[]): Promise<import("./types/vectorize").VectorizeAsyncMutation>
  getByIds(ids: string[]): Promise<import("./types/vectorize").VectorizeVector[]>
  describe(): Promise<import("./types/vectorize").VectorizeIndexDetails>
  _vectors: Map<string, import("./types/vectorize").VectorizeVector>
}

export interface MockQueue<T = any> {
  send(message: T, options?: import("./types/queue").QueueSendOptions): Promise<void>
  sendBatch(
    messages: Iterable<import("./types/queue").MessageSendRequest<T>>,
    options?: import("./types/queue").QueueSendBatchOptions,
  ): Promise<void>
  _messages: Array<{ body: T; options?: import("./types/queue").QueueSendOptions }>
  _batches: Array<{
    messages: import("./types/queue").MessageSendRequest<T>[]
    options?: import("./types/queue").QueueSendBatchOptions
  }>
  simulateBatch(options?: {
    queue?: string
    messages?: Array<{
      id?: string
      body: T
      attempts?: number
      timestamp?: Date
    }>
  }): import("./types/queue").QueueMessageBatch<T>
}

export interface MockBrowserBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
  _sessions: Array<{ id: string; options?: any }>
  _isMock: true
}

export function createMockBrowserBinding(): MockBrowserBinding {
  const sessions: Array<{ id: string; options?: any }> = []
  return {
    async fetch(_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    },
    _sessions: sessions,
    _isMock: true,
  }
}

export interface MockServiceBinding {
  fetch(input: RequestInfo | URL | string, init?: RequestInit): Promise<Response>
  _calls: Array<{ input: string; init?: RequestInit }>
  [key: string]: any
}

export function createMockServiceBinding(
  handlerOrRpc?: ((req: Request) => Promise<Response> | Response) | Record<string, Function>,
): MockServiceBinding {
  const calls: Array<{ input: string; init?: RequestInit }> = []

  const binding: any = {
    _calls: calls,
    async fetch(input: RequestInfo | URL | string, init?: RequestInit): Promise<Response> {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : (input as Request).url
      calls.push({ input: urlStr, init })

      if (typeof handlerOrRpc === "function") {
        const req = input instanceof Request ? input : new Request(urlStr, init)
        return handlerOrRpc(req)
      }

      // Check if it's an internal RPC call
      if (urlStr.includes("/__rpc/") && handlerOrRpc && typeof handlerOrRpc === "object") {
        const methodName = urlStr.split("/__rpc/")[1]
        const fn = handlerOrRpc[methodName]
        if (typeof fn === "function") {
          let bodyArgs: any[] = []
          try {
            const bodyStr = init?.body
              ? typeof init.body === "string"
                ? init.body
                : JSON.stringify(init.body)
              : "{}"
            const parsed = JSON.parse(bodyStr)
            bodyArgs = parsed.args || []
          } catch {}
          const result = await fn(...bodyArgs)
          return new Response(JSON.stringify({ result }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        }
      }

      return new Response(JSON.stringify({ ok: true, url: urlStr }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    },
  }

  // Attach direct RPC methods if an RPC object is passed
  if (handlerOrRpc && typeof handlerOrRpc === "object" && typeof handlerOrRpc !== "function") {
    for (const [key, fn] of Object.entries(handlerOrRpc)) {
      if (typeof fn === "function") {
        binding[key] = fn
      }
    }
  }

  return binding as MockServiceBinding
}

export interface EdgeTestContextOptions {
  bindings?: Record<string, any>
  d1BindingName?: string
  kvBindingName?: string
  r2BindingName?: string
  aiBindingName?: string
  vectorizeBindingName?: string
  queueBindingName?: string
  browserBindingName?: string
  services?: Record<
    string,
    ((req: Request) => Promise<Response> | Response) | Record<string, Function>
  >
}

export interface EdgeTestContext {
  env: Record<string, any>
  db: MockD1Database
  kv: MockKVNamespace
  blob: MockR2Bucket
  vectorize: MockVectorizeIndex
  queue: MockQueue
  browser: MockBrowserBinding
  createServiceBinding: (
    name: string,
    handlerOrRpc?: ((req: Request) => Promise<Response> | Response) | Record<string, Function>,
  ) => MockServiceBinding
  cleanup: () => void
  createMockEvent: (req?: {
    url?: string
    method?: string
    headers?: Record<string, string>
    body?: any
  }) => any
}

/** Creates an in-memory mock Cloudflare D1 database. */
export function createMockD1Database(): MockD1Database {
  const tables = new Map<string, any[]>()
  const queries: string[] = []

  const createStatement = (sql: string, _boundValues: any[] = []): MockD1PreparedStatement => {
    return {
      bind(...values: any[]) {
        return createStatement(sql, values)
      },
      async first<T = unknown>(colName?: string): Promise<T | null> {
        queries.push(sql)
        const allRes = await this.all<any>()
        const firstRow = allRes.results[0] || null
        if (!firstRow) return null
        return colName ? (firstRow[colName] ?? null) : (firstRow as T)
      },
      async all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta: any }> {
        queries.push(sql)
        // Basic mock response
        return {
          results: [] as T[],
          success: true,
          meta: { duration: 1, served_by: "flare-edge-mock" },
        }
      },
      async run() {
        queries.push(sql)
        return {
          success: true,
          meta: { changes: 1, last_row_id: 1 },
        }
      },
      async raw<T = unknown>() {
        queries.push(sql)
        return [] as T[]
      },
    }
  }

  return {
    prepare(query: string) {
      return createStatement(query)
    },
    async batch<T = unknown>(
      statements: MockD1PreparedStatement[],
    ): Promise<Array<{ results: T[]; success: boolean }>> {
      const results = []
      for (const stmt of statements) {
        results.push((await stmt.all<T>()) as { results: T[]; success: boolean })
      }
      return results
    },
    async exec(query: string) {
      queries.push(query)
      return { count: 1, duration: 1 }
    },
    async dump() {
      return new ArrayBuffer(0)
    },
    withSession(bookmark?: string): MockD1DatabaseSession {
      const sessionQueries: string[] = []
      let currentBookmark = bookmark || "mock-session-bm-1"
      return {
        prepare(query: string) {
          return {
            bind(..._values: any[]) {
              return this
            },
            async first<T = unknown>(colName?: string): Promise<T | null> {
              sessionQueries.push(query)
              queries.push(query)
              return null
            },
            async all<T = unknown>(): Promise<{ results: T[]; success: boolean; meta: any }> {
              sessionQueries.push(query)
              queries.push(query)
              return {
                results: [] as T[],
                success: true,
                meta: { duration: 1, served_by: "d1-replica-session-mock" },
              }
            },
            async run() {
              sessionQueries.push(query)
              queries.push(query)
              currentBookmark = `mock-session-bm-${Date.now()}`
              return { success: true, meta: { changes: 1, last_row_id: 1 } }
            },
            async raw<T = unknown>(): Promise<T[]> {
              sessionQueries.push(query)
              queries.push(query)
              return [] as T[]
            },
          }
        },
        async batch<T = unknown>(statements: MockD1PreparedStatement[]) {
          const results = []
          for (const stmt of statements) {
            results.push((await stmt.all<T>()) as { results: T[]; success: boolean })
          }
          return results
        },
        async exec(query: string) {
          sessionQueries.push(query)
          queries.push(query)
          return { count: 1, duration: 1 }
        },
        async dump() {
          return new ArrayBuffer(0)
        },
        getBookmark() {
          return currentBookmark
        },
        _tables: tables,
        _queries: sessionQueries,
      }
    },
    _tables: tables,
    _queries: queries,
  }
}

/** Creates an in-memory mock Cloudflare KV namespace. */
export function createMockKVNamespace(): MockKVNamespace {
  const store = new Map<string, { value: any; metadata?: any; expiration?: number }>()

  return {
    async get(key: string, options?: any) {
      const item = store.get(key)
      if (!item) return null
      if (item.expiration && item.expiration < Math.floor(Date.now() / 1000)) {
        store.delete(key)
        return null
      }
      const type = typeof options === "string" ? options : options?.type || "text"
      if (type === "json") {
        try {
          return typeof item.value === "string" ? JSON.parse(item.value) : item.value
        } catch {
          return null
        }
      }
      return item.value
    },
    async getWithMetadata(key: string, options?: any) {
      const val = await this.get(key, options)
      const item = store.get(key)
      return { value: val, metadata: item?.metadata ?? null }
    },
    async put(key: string, value: any, options?: any) {
      let expiration: number | undefined
      if (options?.expiration) expiration = Number(options.expiration)
      else if (options?.expirationTtl)
        expiration = Math.floor(Date.now() / 1000) + Number(options.expirationTtl)

      store.set(key, {
        value: typeof value === "object" ? JSON.stringify(value) : String(value),
        metadata: options?.metadata,
        expiration,
      })
    },
    async delete(key: string) {
      store.delete(key)
    },
    async list(options?: any) {
      const prefix = options?.prefix || ""
      const limit = options?.limit || 1000
      const matched = Array.from(store.entries())
        .filter(([k]) => k.startsWith(prefix))
        .slice(0, limit)
        .map(([k, item]) => ({
          name: k,
          expiration: item.expiration,
          metadata: item.metadata,
        }))

      return {
        keys: matched,
        list_complete: true,
      }
    },
    _store: store,
  }
}

/** Creates an in-memory mock Cloudflare R2 bucket. */
export function createMockR2Bucket(): MockR2Bucket {
  const store = new Map<string, any>()

  return {
    async get(key: string) {
      const item = store.get(key)
      if (!item) return null
      return {
        key,
        size: item.size || 0,
        etag: item.etag || "mock-etag",
        httpEtag: item.etag || "mock-etag",
        httpMetadata: item.httpMetadata || {},
        customMetadata: item.customMetadata || {},
        uploaded: item.uploaded || new Date(),
        async arrayBuffer() {
          return item.data?.buffer
            ? item.data.buffer.slice(
                item.data.byteOffset,
                item.data.byteOffset + item.data.byteLength,
              )
            : new ArrayBuffer(0)
        },
        async text() {
          return new TextDecoder().decode(item.data || new Uint8Array(0))
        },
        async json() {
          return JSON.parse(await this.text())
        },
        async blob() {
          return new Blob([item.data || new Uint8Array(0)], {
            type: item.httpMetadata?.contentType || "application/octet-stream",
          })
        },
        writeHttpMetadata(headers: Headers) {
          if (item.httpMetadata?.contentType) {
            headers.set("content-type", item.httpMetadata.contentType)
          }
          if (item.httpMetadata?.cacheControl) {
            headers.set("cache-control", item.httpMetadata.cacheControl)
          }
          if (item.httpMetadata?.contentDisposition) {
            headers.set("content-disposition", item.httpMetadata.contentDisposition)
          }
        },
        body: item.data
          ? new ReadableStream({
              start(controller) {
                controller.enqueue(item.data)
                controller.close()
              },
            })
          : null,
      }
    },
    async put(key: string, value: any, options?: any) {
      let rawData: Uint8Array
      if (typeof value === "string") {
        rawData = new TextEncoder().encode(value)
      } else if (value instanceof Uint8Array) {
        rawData = value
      } else if (value instanceof ArrayBuffer) {
        rawData = new Uint8Array(value)
      } else if (value && typeof (value as any).arrayBuffer === "function") {
        rawData = new Uint8Array(await value.arrayBuffer())
      } else if (value && typeof (value as any).getReader === "function") {
        const reader = (value as ReadableStream<Uint8Array>).getReader()
        const chunks: Uint8Array[] = []
        let done = false
        while (!done) {
          const r = await reader.read()
          done = r.done
          if (r.value) chunks.push(r.value)
        }
        const total = chunks.reduce((acc, c) => acc + c.byteLength, 0)
        rawData = new Uint8Array(total)
        let offset = 0
        for (const c of chunks) {
          rawData.set(c, offset)
          offset += c.byteLength
        }
      } else {
        rawData = new Uint8Array(0)
      }

      const obj = {
        key,
        size: rawData.byteLength,
        etag: `mock-r2-etag-${Date.now()}`,
        httpEtag: `mock-r2-etag-${Date.now()}`,
        httpMetadata: options?.httpMetadata || {},
        customMetadata: options?.customMetadata || {},
        data: rawData,
        uploaded: new Date(),
        writeHttpMetadata(headers: Headers) {
          if (options?.httpMetadata?.contentType) {
            headers.set("content-type", options.httpMetadata.contentType)
          }
        },
      }
      store.set(key, obj)
      return obj
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys]
      for (const k of list) store.delete(k)
    },
    async list(options?: any) {
      const prefix = options?.prefix || ""
      const objects = Array.from(store.values()).filter((o) => o.key.startsWith(prefix))
      return {
        objects,
        truncated: false,
      }
    },
    async head(key: string) {
      return this.get(key)
    },
    async createMultipartUpload(key: string) {
      return {
        uploadId: `mock_mp_${Date.now()}`,
        key,
      }
    },
    resumeMultipartUpload(key: string, uploadId: string) {
      return {
        uploadId,
        key,
        uploadPart: async (num: number) => ({ partNumber: num, etag: `etag_${num}` }),
        abort: async () => {},
        complete: async () => ({ key, size: 0, etag: "complete-etag" }),
      }
    },
    async createPresignedUrl(key: string, options?: any) {
      const expiresIn = options?.expiresIn || 900
      return `https://mock-r2.cloudflarestorage.com/${encodeURIComponent(key)}?expires=${expiresIn}`
    },
    _store: store,
  }
}

function computeCosineSimilarity(
  a: number[] | Float32Array | Float64Array,
  b: number[] | Float32Array | Float64Array,
): number {
  if (!a || !b || a.length !== b.length) return 0
  let dotProduct = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  if (normA === 0 || normB === 0) return 0
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB))
}

/** Creates an in-memory mock Cloudflare Vectorize index for semantic vector search. */
export function createMockVectorizeIndex(options?: {
  dimensions?: number
  metric?: import("./types/vectorize").VectorizeDistanceMetric
}): MockVectorizeIndex {
  const vectors = new Map<string, import("./types/vectorize").VectorizeVector>()
  const metric = options?.metric || "cosine"
  const dimensions = options?.dimensions || 768

  return {
    async query(vector, queryOptions) {
      const topK = queryOptions?.topK ?? 5
      const namespace = queryOptions?.namespace
      const filter = queryOptions?.filter
      const returnValues = queryOptions?.returnValues ?? false
      const returnMetadata = queryOptions?.returnMetadata ?? true

      const queryArr = Array.isArray(vector) ? vector : Array.from(vector)
      const scored: Array<{
        id: string
        score: number
        values?: number[]
        namespace?: string
        metadata?: Record<string, any>
      }> = []

      for (const [id, vec] of vectors.entries()) {
        if (namespace && vec.namespace !== namespace) continue

        if (filter && vec.metadata) {
          let matchesFilter = true
          for (const [k, v] of Object.entries(filter)) {
            if (vec.metadata[k] !== v) {
              matchesFilter = false
              break
            }
          }
          if (!matchesFilter) continue
        }

        const vecArr = Array.isArray(vec.values) ? vec.values : Array.from(vec.values)
        const score = computeCosineSimilarity(queryArr, vecArr)
        const match: any = { id, score }
        if (returnValues) {
          match.values = vecArr
        }
        if (returnMetadata && vec.metadata) {
          match.metadata = vec.metadata
        }
        if (vec.namespace) {
          match.namespace = vec.namespace
        }
        scored.push(match)
      }

      scored.sort((a, b) => b.score - a.score)
      const matches = scored.slice(0, topK)
      return { matches, count: matches.length }
    },
    async insert(newVectors) {
      for (const v of newVectors) {
        vectors.set(v.id, v)
      }
      return { mutationId: `mock_mut_${Date.now()}` }
    },
    async upsert(newVectors) {
      for (const v of newVectors) {
        vectors.set(v.id, v)
      }
      return { mutationId: `mock_mut_${Date.now()}` }
    },
    async deleteByIds(ids) {
      for (const id of ids) {
        vectors.delete(id)
      }
      return { mutationId: `mock_mut_${Date.now()}` }
    },
    async getByIds(ids) {
      const list: import("./types/vectorize").VectorizeVector[] = []
      for (const id of ids) {
        const v = vectors.get(id)
        if (v) list.push(v)
      }
      return list
    },
    async describe() {
      return {
        dimensions,
        metric,
        vectorCount: vectors.size,
      }
    },
    _vectors: vectors,
  }
}

/** Creates an in-memory mock Cloudflare Queue client for publishing and simulating consumer batches. */
export function createMockQueue<T = any>(queueName = "QUEUE"): MockQueue<T> {
  const sentMessages: Array<{ body: T; options?: import("./types/queue").QueueSendOptions }> = []
  const sentBatches: Array<{
    messages: import("./types/queue").MessageSendRequest<T>[]
    options?: import("./types/queue").QueueSendBatchOptions
  }> = []

  return {
    async send(message, options) {
      sentMessages.push({ body: message, options })
    },
    async sendBatch(messages, options) {
      const arr = Array.from(messages)
      sentBatches.push({ messages: arr, options })
      for (const m of arr) {
        sentMessages.push({
          body: m.body,
          options: { contentType: m.contentType, delaySeconds: m.delaySeconds },
        })
      }
    },
    _messages: sentMessages,
    _batches: sentBatches,
    simulateBatch(options) {
      const q = options?.queue || queueName
      const rawMsgs = options?.messages || []

      const messageObjects: import("./types/queue").QueueMessage<T>[] = rawMsgs.map((m, idx) => {
        let acknowledged = false
        let retried = false
        let retryOptions: any = undefined

        const msgObj: any = {
          id: m.id || `msg_${Date.now()}_${idx}`,
          timestamp: m.timestamp || new Date(),
          body: m.body,
          attempts: m.attempts ?? 1,
          ack() {
            acknowledged = true
          },
          retry(opts?: any) {
            retried = true
            retryOptions = opts
          },
          get _isAcked() {
            return acknowledged
          },
          get _isRetried() {
            return retried
          },
          get _retryOptions() {
            return retryOptions
          },
        }
        return msgObj
      })

      return {
        queue: q,
        messages: messageObjects,
        ackAll() {
          for (const m of messageObjects) m.ack()
        },
        retryAll(opts) {
          for (const m of messageObjects) m.retry(opts)
        },
      }
    },
  }
}

/**
 * Initializes an edge test context with simulated Cloudflare Worker bindings. Automatically mounts
 * mock bindings onto `getCloudflareEnv()`.
 *
 * @example
 *   ;```ts
 *   import { createEdgeTestContext } from "nuxtflare/test-utils"
 *
 *   describe("My Edge Route", () => {
 *     const edge = createEdgeTestContext()
 *     afterEach(() => edge.cleanup())
 *
 *     it("interacts with D1 and KV", async () => {
 *       await edge.kv.put("user:1", { name: "Alice" })
 *       expect(await edge.kv.get("user:1", "json")).toEqual({ name: "Alice" })
 *     })
 *   })
 *   ```
 */
export function createEdgeTestContext(options: EdgeTestContextOptions = {}): EdgeTestContext {
  const d1BindingName = options.d1BindingName || "DB"
  const kvBindingName = options.kvBindingName || "KV"
  const r2BindingName = options.r2BindingName || "BLOB"
  const aiBindingName = options.aiBindingName || "AI"
  const vectorizeBindingName = options.vectorizeBindingName || "VECTORIZE"
  const queueBindingName = options.queueBindingName || "QUEUE"
  const browserBindingName = options.browserBindingName || "BROWSER"

  const db = createMockD1Database()
  const kv = createMockKVNamespace()
  const blob = createMockR2Bucket()
  const vectorize = createMockVectorizeIndex()
  const queue = createMockQueue(queueBindingName)
  const browser = createMockBrowserBinding()

  const ai = {
    run: async (model: string, input: any) => {
      if (input && input.text) {
        const texts = Array.isArray(input.text) ? input.text : [input.text]
        return {
          data: texts.map((t: string) => {
            const vec = Array.from({ length: 768 }, () => 0)
            for (let i = 0; i < t.length; i++) {
              vec[i % 768] = (vec[i % 768] + t.charCodeAt(i)) / 1000
            }
            return vec
          }),
        }
      }
      return {
        response: `[Mock AI] Generated response for ${model}`,
      }
    },
  }

  const env: Record<string, any> = {
    [d1BindingName]: db,
    [kvBindingName]: kv,
    [r2BindingName]: blob,
    [aiBindingName]: ai,
    [vectorizeBindingName]: vectorize,
    [queueBindingName]: queue,
    [browserBindingName]: browser,
    ...options.bindings,
  }

  // Register any initial services passed via options.services
  if (options.services) {
    for (const [sName, sHandler] of Object.entries(options.services)) {
      env[sName] = createMockServiceBinding(sHandler)
    }
  }

  // Set global Cloudflare env
  setCloudflareEnv(env)

  const createServiceBinding = (
    name: string,
    handlerOrRpc?: ((req: Request) => Promise<Response> | Response) | Record<string, Function>,
  ): MockServiceBinding => {
    const mockService = createMockServiceBinding(handlerOrRpc)
    env[name] = mockService
    setCloudflareEnv(env)
    return mockService
  }

  const createMockEvent = (req?: {
    url?: string
    method?: string
    headers?: Record<string, string>
    body?: any
  }) => {
    const method = req?.method || "GET"
    const url = req?.url || "http://localhost/"
    const headers = new Headers(req?.headers || {})

    return {
      context: {
        cloudflare: { env },
      },
      env,
      node: {
        req: {
          method,
          url,
          headers: Object.fromEntries(headers.entries()),
        },
      },
      _body: req?.body,
      async readBody() {
        return req?.body || {}
      },
    }
  }

  const cleanup = () => {
    setCloudflareEnv({})
  }

  return {
    env,
    db,
    kv,
    blob,
    vectorize,
    queue,
    browser,
    createServiceBinding,
    cleanup,
    createMockEvent,
  }
}
