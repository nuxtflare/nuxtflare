import type { RequestEvent } from "nuxt/server"

export * from "./d1"
export * from "./r2"
export * from "./drizzle"
export * from "./email"
export * from "./ai"
export * from "./vectorize"
export * from "./queue"
export * from "./analytics"
export * from "./ratelimit"
export * from "./hyperdrive"
export * from "./browser"
export * from "./images"
export * from "./secrets-store"
export * from "./version-metadata"
export * from "./auth"
export * from "./durable-object"
export * from "./service"
export * from "./workflows"
export * from "./mcp"

/** Cloudflare Execution Context for waitUntil and passThroughOnException. */
export interface CFExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
  [key: string]: unknown
}

/** Cloudflare environment and execution context container attached to events. */
export interface CloudflareEventContext {
  env: Record<string, unknown>
  context?: CFExecutionContext
  [key: string]: unknown
}

/** Context container found on Nuxt 5 `RequestEvent`, H3 `H3Event`, and Nitro events. */
export interface CFEventContext {
  cloudflare?: CloudflareEventContext
  [key: string]: unknown
}

/**
 * Server event type: supports modern Nuxt 5 `RequestEvent`, Nitro / H3 events, and objects with a
 * request context container.
 */
export type CFEvent =
  | RequestEvent
  | {
      context?: CFEventContext
      env?: Record<string, unknown>
      platform?: { env?: Record<string, unknown>; context?: unknown }
      [key: string]: unknown
    }

// ---------------------------------------------------------------------------
// Cloudflare KV native types (subset of @cloudflare/workers-types)
// ---------------------------------------------------------------------------

export interface KVNamespaceListKey<Metadata = unknown> {
  name: string
  expiration?: number
  metadata?: Metadata
}

export interface KVNamespaceListResult<Metadata = unknown> {
  keys: KVNamespaceListKey<Metadata>[]
  list_complete: boolean
  cursor?: string
}

export interface KVNamespacePutOptions {
  expiration?: number
  expirationTtl?: number
  metadata?: unknown
}

export interface KVNamespace {
  get(
    key: string,
    options?: { type?: "text" | "json" | "arrayBuffer" | "stream" },
  ): Promise<unknown>
  getWithMetadata<M = unknown>(
    key: string,
    options?: { type?: "text" | "json" | "arrayBuffer" | "stream" },
  ): Promise<{ value: unknown; metadata: M | null }>
  put(
    key: string,
    value: string | ArrayBuffer | ReadableStream,
    options?: KVNamespacePutOptions,
  ): Promise<void>
  delete(key: string): Promise<void>
  list(options?: {
    prefix?: string
    limit?: number
    cursor?: string
  }): Promise<KVNamespaceListResult<unknown>>
}

// ---------------------------------------------------------------------------
// KV option types
// ---------------------------------------------------------------------------

export interface KVSetOptions {
  /** Time to live in seconds (minimum 60 for Cloudflare KV) */
  ttl?: number
  /** Alias for ttl (seconds) */
  ex?: number
  /** Absolute Unix timestamp (seconds) when the key should expire */
  expiration?: number
  /** Arbitrary metadata attached alongside the value in Cloudflare KV */
  metadata?: unknown
}

export interface KVGetOptions {
  /**
   * Return type for the value:
   *
   * - `"json"` (default): auto-deserializes JSON back to the original type
   * - `"text"`: returns the raw stored string
   * - `"arrayBuffer"`: returns raw bytes as ArrayBuffer
   * - `"stream"`: returns a ReadableStream
   */
  type?: "json" | "text" | "arrayBuffer" | "stream"

  /**
   * Time-to-live in seconds for edge PoP cache caching this KV read. Minimum is 60 seconds per
   * Cloudflare KV specifications.
   */
  cacheTtl?: number
}

export interface KVListOptions {
  /** Only return keys with this prefix */
  prefix?: string
  /** Maximum number of keys per page (max 1000, default 1000) */
  limit?: number
  /** Pagination cursor from a previous list() call */
  cursor?: string
}

export interface KVNamespaceConfig<Keys extends Record<string, any> = Record<string, any>> {
  /** Cloudflare KV binding name override (defaults to `KV` or `<NAME>_KV`) */
  binding?: string
  /** Cloudflare KV namespace ID override */
  id?: string
  /** Default TTL for writes in this namespace (seconds or duration string like `'24h'`, `'15m'`) */
  ttl?: string | number
  /** Per-key or per-prefix default TTLs (e.g. `{ "csrf:": "15m", "session:": "7d" }`) */
  ttls?: Partial<Record<string, string | number>>
  /** @internal Phantom type marker for key inference */
  readonly __keys?: Keys
}

/**
 * Extract concrete keys plus prefix suggestions (e.g. `dashboard:`) from template-literal index
 * signatures.
 */
export type KVKeySuggestions<Keys extends Record<string, any>> = {
  [K in keyof Keys & string]: K extends `${infer Prefix}:${infer Rest}`
    ? string extends Rest
      ? `${Prefix}:`
      : K
    : K
}[keyof Keys & string]

export interface NuxtFlareKV<Keys extends Record<string, any> = Record<string, any>> {
  /**
   * Get a value from KV. Defaults to JSON deserialization. Pass `{ type: "text" | "arrayBuffer" |
   * "stream" }` for binary/raw access.
   *
   * @template T Expected return type (default: `unknown`)
   */
  get<K extends keyof Keys & string>(key: K, options?: KVGetOptions): Promise<Keys[K] | null>
  get<T = unknown>(
    key: KVKeySuggestions<Keys> | (string & {}),
    options?: KVGetOptions,
  ): Promise<T | null>

  /**
   * Get a value from KV, or store and return `defaultValue` if the key does not exist. Accepts
   * either a static value or a lazy factory function.
   */
  getOrSet<K extends keyof Keys & string>(
    key: K,
    defaultValue: Keys[K] | (() => Keys[K] | Promise<Keys[K]>),
    options?: KVSetOptions & KVGetOptions,
  ): Promise<Keys[K]>
  getOrSet<T = unknown>(
    key: KVKeySuggestions<Keys> | (string & {}),
    defaultValue: T | (() => T | Promise<T>),
    options?: KVSetOptions & KVGetOptions,
  ): Promise<T>

  /** Store a value in KV. Objects and arrays are auto-serialized to JSON. Strings are stored as-is. */
  set<K extends keyof Keys & string>(key: K, value: Keys[K], options?: KVSetOptions): Promise<void>
  set(
    key: KVKeySuggestions<Keys> | (string & {}),
    value: unknown,
    options?: KVSetOptions,
  ): Promise<void>

  /** Alias for set (Cloudflare / Void parity) */
  put<K extends keyof Keys & string>(key: K, value: Keys[K], options?: KVSetOptions): Promise<void>
  put(
    key: KVKeySuggestions<Keys> | (string & {}),
    value: unknown,
    options?: KVSetOptions,
  ): Promise<void>

  /** Check if a key exists in KV */
  has(key: KVKeySuggestions<Keys> | (string & {})): Promise<boolean>

  /** Delete a key from KV */
  delete(key: KVKeySuggestions<Keys> | (string & {})): Promise<boolean>

  /** Alias for delete */
  del(key: KVKeySuggestions<Keys> | (string & {})): Promise<boolean>

  /**
   * List all keys, transparently handling CF KV's 1000-key cursor pagination. Pass a `prefix` to
   * filter keys by prefix.
   */
  keys(prefix?: string): Promise<string[]>

  /**
   * Raw paginated list — returns one page of keys plus a cursor for continuation. Use this when you
   * need manual pagination control.
   */
  list(options?: KVListOptions): Promise<KVNamespaceListResult<unknown>>

  /**
   * Delete all keys (or all keys matching a prefix). Handles pagination internally; deletes
   * concurrently.
   */
  clear(prefix?: string): Promise<void>

  /**
   * Create a scoped, typed KV map for managing collections sharing a common prefix (Void `kv.map`
   * compatibility). Automatically prefixes keys on write/read and strips prefixes on listing.
   *
   * @example
   *   ;```ts
   *   const sessions = kv.map<Session>("sessions")
   *   await sessions.put("abc", { userId: 1 }, { ttl: 3600 })
   *   const session = await sessions.get("abc")
   *   await sessions.delete("abc")
   *   ```
   */
  map<T = unknown>(prefix: string): NuxtFlareKVMap<T>

  /** Alias for get (Unstorage / NuxtHub compatibility) */
  getItem<K extends keyof Keys & string>(key: K, options?: KVGetOptions): Promise<Keys[K] | null>
  getItem<T = unknown>(
    key: KVKeySuggestions<Keys> | (string & {}),
    options?: KVGetOptions,
  ): Promise<T | null>

  /** Alias for set (Unstorage / NuxtHub compatibility) */
  setItem<K extends keyof Keys & string>(
    key: K,
    value: Keys[K],
    options?: KVSetOptions,
  ): Promise<void>
  setItem(
    key: KVKeySuggestions<Keys> | (string & {}),
    value: unknown,
    options?: KVSetOptions,
  ): Promise<void>

  /** Alias for has (Unstorage / NuxtHub compatibility) */
  hasItem(key: string): Promise<boolean>

  /** Alias for delete (Unstorage / NuxtHub compatibility) */
  removeItem(key: string): Promise<boolean>

  /** Alias for keys (Unstorage / NuxtHub compatibility) */
  getKeys(prefix?: string): Promise<string[]>

  /**
   * Get a value together with its metadata in a single CF KV round-trip. This is a Cloudflare
   * KV-native feature — no other KV provider supports it.
   *
   * @template T Value type
   * @template M Metadata type
   */
  getWithMetadata<T = unknown, M = unknown>(
    key: string,
    options?: KVGetOptions,
  ): Promise<{ value: T | null; metadata: M | null }>

  /** Access the raw underlying Cloudflare KVNamespace binding */
  raw(bindingName?: string): KVNamespace
}

/**
 * Scoped, typed KV map for managing prefixed collections (Void `kv.map` compatibility). Keys are
 * automatically prefixed upon write/read and stripped upon listing.
 */
export interface NuxtFlareKVMap<T = unknown> {
  /** The normalized namespace prefix for this map */
  readonly prefix: string

  /** Get a value from this map. Returns typed `T | null`. */
  get(key: string, options?: KVGetOptions): Promise<T | null>

  /** Get a value from this map, or store and return `defaultValue` if the key does not exist. */
  getOrSet(
    key: string,
    defaultValue: T | (() => T | Promise<T>),
    options?: KVSetOptions & KVGetOptions,
  ): Promise<T>

  /** Store a value in this map. Accepts `{ ttl, expiration, metadata }`. */
  set(key: string, value: T, options?: KVSetOptions): Promise<void>

  /** Alias for `set` (Cloudflare / Void parity) */
  put(key: string, value: T, options?: KVSetOptions): Promise<void>

  /** Check if a key exists in this map */
  has(key: string): Promise<boolean>

  /** Delete a key from this map */
  delete(key: string): Promise<boolean>

  /** Alias for `delete` */
  del(key: string): Promise<boolean>

  /**
   * List all keys within this map. Prefix is automatically stripped from returned keys. Pass
   * `subPrefix` to filter further within this namespace.
   */
  keys(subPrefix?: string): Promise<string[]>

  /** Paginated list within this map. Returned key names have the map prefix stripped. */
  list(options?: KVListOptions): Promise<KVNamespaceListResult<unknown>>

  /** Clear all keys in this map namespace (or all keys matching an optional subPrefix). */
  clear(subPrefix?: string): Promise<void>

  /** Get a value together with its metadata in a single round-trip. */
  getWithMetadata<M = unknown>(
    key: string,
    options?: KVGetOptions,
  ): Promise<{ value: T | null; metadata: M | null }>
}
