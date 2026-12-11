import type { CachedFunctionOptions, RememberCacheOptions } from "../../../types"
import { getKVBinding } from "../../kv"

export type { CachedFunctionOptions, RememberCacheOptions }

const CACHE_KEY_PREFIX = "cache:"
const memoryCache = new Map<string, { value: unknown; expiresAt?: number }>()

/**
 * NuxtFlare-native persistent Edge Cache storage (zero Nitro dependency). Backed by Cloudflare KV
 * (`CACHE` or default `KV` binding) in production and in-memory Map in dev.
 */
export function useCacheStorage() {
  let kv: ReturnType<typeof getKVBinding> | null = null
  try {
    kv = getKVBinding("CACHE")
  } catch {
    try {
      kv = getKVBinding()
    } catch {
      kv = null
    }
  }
  return {
    async getItem<T = unknown>(key: string): Promise<T | null> {
      if (kv) {
        const raw = await kv.get(`${CACHE_KEY_PREFIX}${key}`, { type: "json" }).catch(() => null)
        return (raw as T | null) ?? null
      }
      const entry = memoryCache.get(key)
      if (!entry) return null
      if (entry.expiresAt && Date.now() > entry.expiresAt) {
        memoryCache.delete(key)
        return null
      }
      return entry.value as T
    },
    async setItem(key: string, value: unknown, opts?: { ttl?: number }): Promise<void> {
      if (kv) {
        const ttl = opts?.ttl && opts.ttl >= 60 ? opts.ttl : undefined
        await kv.put(
          `${CACHE_KEY_PREFIX}${key}`,
          JSON.stringify(value),
          ttl ? { expirationTtl: ttl } : undefined,
        )
        return
      }
      memoryCache.set(key, {
        value,
        expiresAt: opts?.ttl ? Date.now() + opts.ttl * 1000 : undefined,
      })
    },
    async hasItem(key: string): Promise<boolean> {
      const val = await this.getItem(key)
      return val !== null
    },
    async removeItem(key: string): Promise<void> {
      if (kv) {
        await kv.delete(`${CACHE_KEY_PREFIX}${key}`).catch(() => {})
        return
      }
      memoryCache.delete(key)
    },
    async getKeys(): Promise<string[]> {
      if (kv) {
        const res = await kv.list({ prefix: CACHE_KEY_PREFIX }).catch(() => ({ keys: [] }))
        return (res.keys || []).map((k: { name: string }) => k.name.slice(CACHE_KEY_PREFIX.length))
      }
      return Array.from(memoryCache.keys())
    },
    async clear(): Promise<void> {
      if (kv) {
        const keys = await this.getKeys()
        await Promise.all(keys.map((k) => kv.delete(`${CACHE_KEY_PREFIX}${k}`).catch(() => {})))
        return
      }
      memoryCache.clear()
    },
  }
}

/** Parses duration strings like '15m', '1h', '7d' or raw seconds into integer seconds. */
export function parseDurationSeconds(duration: string | number): number {
  if (typeof duration === "number") return duration
  const match = duration.trim().match(/^(\d+(?:\.\d+)?)\s*(s|m|h|d|w)?$/i)
  if (!match) return Number(duration) || 3600
  const num = parseFloat(match[1])
  const unit = (match[2] || "s").toLowerCase()
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
    w: 604800,
  }
  return Math.round(num * (multipliers[unit] || 1))
}

export interface CachedEntry<T> {
  value: T
  expiresAt: number
  swrUntil?: number
  tags?: string[]
}

const TAG_INDEX_PREFIX = "_tag:"

function matchesCachePattern(pattern: string, targetKey: string): boolean {
  if (pattern === targetKey) return true

  let norm = pattern.replace(/^\/+/, "")
  if (!norm.includes("*")) {
    norm = `*${norm}*`
  }

  const escaped = norm
    .replace(/[.+^$(){}|[\]\\]/g, "\\$&")
    .replace(/\*\*/g, ".*")
    .replace(/\*/g, ".*")
    .replace(/\//g, "[:/]")

  const re = new RegExp(escaped, "i")
  return re.test(targetKey)
}

/**
 * Invalidate or purge a specific key, prefix, wildcard pattern, or all entries from the edge cache.
 *
 * @param pattern Optional cache key, route path, or wildcard (e.g. '/api/products/**',
 *   'dashboard:*'). If omitted, clears the entire edge cache.
 * @returns Array of keys that were purged from storage.
 */
export async function purgeCache(pattern?: string): Promise<string[]> {
  const storage = useCacheStorage()
  if (!storage) return []

  if (!pattern) {
    const allKeys: string[] = (await storage.getKeys()) || []
    await storage.clear()
    return allKeys
  }

  // Check exact key match first
  if (await storage.hasItem(pattern)) {
    await storage.removeItem(pattern)
    return [pattern]
  }

  // Fetch all keys from unstorage to match patterns
  const allKeys: string[] = (await storage.getKeys()) || []
  const matchedKeys = allKeys.filter((k) => matchesCachePattern(pattern, k))

  if (matchedKeys.length > 0) {
    await Promise.all(matchedKeys.map((k) => storage.removeItem(k)))
  }

  return matchedKeys
}

/**
 * Purge all cache items associated with one or more semantic cache tags.
 *
 * @example
 *   ;```ts
 *   await purgeCacheTag("posts", "author:123")
 *   ```
 */
export async function purgeCacheTag(...tags: string[]): Promise<string[]> {
  const storage = useCacheStorage()
  if (!storage || tags.length === 0) return []

  const purgedKeys = new Set<string>()

  for (const tag of tags) {
    const tagIndexKey = `${TAG_INDEX_PREFIX}${tag}`
    try {
      const keysForTag = (await storage.getItem(tagIndexKey)) as string[] | null
      if (Array.isArray(keysForTag)) {
        for (const k of keysForTag) {
          await storage.removeItem(k)
          purgedKeys.add(k)
        }
      }
      await storage.removeItem(tagIndexKey)
    } catch {}
  }

  return Array.from(purgedKeys)
}

function serializeCacheArg(arg: any): string {
  if (arg === null || arg === undefined) return ""
  if (typeof arg === "object") {
    try {
      return JSON.stringify(arg)
    } catch {
      return String(arg)
    }
  }
  return String(arg)
}

function resolveFunctionCacheKey(
  fn: Function,
  opts?: RememberCacheOptions<any>,
  args: any[] = [],
): string {
  if (opts?.getKey) {
    const custom = opts.getKey(...args)
    const prefix = opts.name || (typeof opts.key === "string" ? opts.key : "") || fn.name || "cache"
    return `${prefix}:${custom}`.replace(/^:+|:+$/g, "")
  }

  if (typeof opts?.key === "function") {
    return opts.key(...args)
  }

  if (typeof opts?.key === "string") {
    if (args.length === 0) return opts.key
    return `${opts.key}:${args.map(serializeCacheArg).join(":")}`
  }

  if (opts?.name) {
    if (args.length === 0) return opts.name
    return `${opts.name}:${args.map(serializeCacheArg).join(":")}`
  }

  const base = fn.name || "cache"
  if (args.length === 0) return base
  return `${base}:${args.map(serializeCacheArg).join(":")}`
}

function resolveDurationSec(opts?: RememberCacheOptions<any>): number {
  const duration = opts?.maxAge ?? opts?.ttl
  return duration ? parseDurationSeconds(duration) : 3600
}

function resolveSwrSec(opts?: RememberCacheOptions<any>, ttlSec: number = 3600): number {
  if (opts?.swr === true) {
    return ttlSec * 2
  }
  if (opts?.swr) {
    return parseDurationSeconds(opts.swr)
  }
  return 0
}

function resolveCacheTags(
  opts?: RememberCacheOptions<any>,
  args: any[] = [],
): string[] | undefined {
  if (typeof opts?.tags === "function") {
    return opts.tags(...args)
  }
  if (Array.isArray(opts?.tags) && opts.tags.length > 0) {
    return opts.tags
  }
  return undefined
}

function createCachedFunction<T, Args extends any[] = any[]>(
  fn: (...args: Args) => Promise<T> | T,
  opts?: RememberCacheOptions<Args>,
): (...args: Args) => Promise<T> {
  const ttlSec = resolveDurationSec(opts)
  const swrSec = resolveSwrSec(opts, ttlSec)

  return async (...args: Args): Promise<T> => {
    const storage = useCacheStorage()
    if (!storage) {
      return await fn(...args)
    }

    const key = resolveFunctionCacheKey(fn, opts, args)
    const cleanKey = key.replace(/^\/+/, "")
    const tags = resolveCacheTags(opts, args)

    try {
      const raw = await storage.getItem(cleanKey)
      if (raw !== null && typeof raw === "object" && "value" in raw && "expiresAt" in raw) {
        const entry = raw as CachedEntry<T>
        const now = Date.now()

        // Fresh cache hit
        if (now < entry.expiresAt) {
          return entry.value
        }

        // SWR window: serve stale entry immediately and revalidate in background
        if (entry.swrUntil && now < entry.swrUntil) {
          Promise.resolve(fn(...args))
            .then(async (freshValue) => {
              await setCacheItem(cleanKey, freshValue, {
                ttl: ttlSec,
                swr: swrSec,
                tags,
              })
            })
            .catch(() => {})

          return entry.value
        }
      } else if (raw !== null && raw !== undefined) {
        return raw as T
      }
    } catch {}

    const value = await fn(...args)

    try {
      await setCacheItem(cleanKey, value, {
        ttl: ttlSec,
        swr: swrSec,
        tags,
      })
    } catch {}

    return value
  }
}

/**
 * Factory pattern: define a reusable cached function backed by Cloudflare KV / edge cache. Matches
 * Nitro's `defineCachedFunction` convention with enhanced support for human duration strings ('5m',
 * '1h', '7d'), SWR windows, and semantic tags.
 *
 * @example
 *   ;```ts
 *   export const getStats = defineCachedFunction(fetchStats, {
 *     key: "dashboard:stats",
 *     maxAge: 60 * 5,
 *   })
 *   const stats = await getStats()
 *   ```
 */
export function defineCachedFunction<T, Args extends any[] = any[]>(
  fn: (...args: Args) => Promise<T> | T,
  options?: CachedFunctionOptions<Args>,
): (...args: Args) => Promise<T> {
  return createCachedFunction(fn, options)
}

/**
 * Inline execution: fetch and cache data immediately, or retrieve fresh from cache. Supports inline
 * key/options/fetcher calls or fetcher-first options.
 *
 * @example
 *   ;```ts
 *   // Direct inline execution:
 *   const stats = await rememberCache("stats", { maxAge: "5m" }, fetchStats)
 *   const user = await rememberCache("user:123", "1h", () => fetchUser(123))
 *   ```
 */
export function rememberCache<T>(
  key: string,
  ttlOrOptions: number | string | RememberCacheOptions,
  fetcher: () => Promise<T> | T,
): Promise<T>
export function rememberCache<T>(
  key: string,
  fetcher: () => Promise<T> | T,
  ttlOrOptions?: number | string | RememberCacheOptions,
): Promise<T>
export function rememberCache<T, Args extends any[] = any[]>(
  fn: (...args: Args) => Promise<T> | T,
  options?: RememberCacheOptions<Args>,
): ((...args: Args) => Promise<T>) & Promise<T>
export function rememberCache<T, Args extends any[] = any[]>(
  arg1: string | ((...args: Args) => Promise<T> | T),
  arg2?: any,
  arg3?: any,
): any {
  // Case 1: First arg is key string
  if (typeof arg1 === "string") {
    let fetcher: ((...args: Args) => Promise<T> | T) | undefined
    let opts: RememberCacheOptions<Args> = {}

    if (typeof arg2 === "function") {
      fetcher = arg2
      opts = typeof arg3 === "object" ? arg3 : arg3 !== undefined ? { maxAge: arg3 } : {}
    } else if (typeof arg3 === "function") {
      fetcher = arg3
      opts = typeof arg2 === "object" ? arg2 : arg2 !== undefined ? { maxAge: arg2 } : {}
    }

    if (!fetcher) {
      throw new TypeError("rememberCache requires a fetcher function")
    }

    const cachedFn = createCachedFunction(fetcher, { key: arg1, ...opts })
    return (cachedFn as any)()
  }

  // Case 2: First arg is fetcher function
  if (typeof arg1 === "function") {
    const opts: RememberCacheOptions<Args> =
      typeof arg2 === "object" ? arg2 : arg2 !== undefined ? { maxAge: arg2 } : {}
    const cachedFn = createCachedFunction(arg1, opts)
    const callable: any = (...args: Args) => cachedFn(...args)
    // eslint-disable-next-line unicorn/no-thenable
    callable.then = (onResolve: any, onReject: any) => (cachedFn as any)().then(onResolve, onReject)
    callable.catch = (onReject: any) => (cachedFn as any)().catch(onReject)
    return callable
  }

  throw new TypeError("Invalid arguments passed to rememberCache")
}

/** Retrieves a typed value from the edge cache if not expired. */
export async function getCacheItem<T = unknown>(key: string): Promise<T | null> {
  const storage = useCacheStorage()
  if (!storage) return null
  const cleanKey = key.replace(/^\/+/, "")
  try {
    const raw = await storage.getItem(cleanKey)
    if (raw !== null && typeof raw === "object" && "value" in raw && "expiresAt" in raw) {
      const entry = raw as CachedEntry<T>
      const now = Date.now()
      if (now < entry.expiresAt || (entry.swrUntil && now < entry.swrUntil)) {
        return entry.value
      }
      await storage.removeItem(cleanKey)
      return null
    }
    return raw as T
  } catch {
    return null
  }
}

/** Stores a typed value in the edge cache with an expiration TTL, optional SWR window, and tags. */
export async function setCacheItem<T = unknown>(
  key: string,
  value: T,
  ttlOrOptions?: number | string | RememberCacheOptions,
): Promise<void> {
  const storage = useCacheStorage()
  if (!storage) return
  const cleanKey = key.replace(/^\/+/, "")

  const opts: RememberCacheOptions =
    typeof ttlOrOptions === "object" ? ttlOrOptions : { maxAge: ttlOrOptions }

  const durationSec = resolveDurationSec(opts)
  const swrSec = resolveSwrSec(opts, durationSec)

  const now = Date.now()
  const expiresAt = now + durationSec * 1000
  const swrUntil = swrSec > 0 ? expiresAt + swrSec * 1000 : undefined
  const tags = resolveCacheTags(opts)

  const entry: CachedEntry<T> = {
    value,
    expiresAt,
    ...(swrUntil ? { swrUntil } : {}),
    ...(tags ? { tags } : {}),
  }

  await storage.setItem(cleanKey, entry)

  // Index tags for tag-based invalidation
  if (tags && tags.length > 0) {
    for (const tag of tags) {
      const tagIndexKey = `${TAG_INDEX_PREFIX}${tag}`
      try {
        const existing = (await storage.getItem(tagIndexKey)) as string[] | null
        const set = new Set<string>(Array.isArray(existing) ? existing : [])
        set.add(cleanKey)
        await storage.setItem(tagIndexKey, Array.from(set))
      } catch {}
    }
  }
}

/** Removes an item from the edge cache by key. */
export async function removeCacheItem(key: string): Promise<void> {
  const storage = useCacheStorage()
  if (!storage) return
  const cleanKey = key.replace(/^\/+/, "")
  await storage.removeItem(cleanKey)
}

/** Checks whether an unexpired key exists in the edge cache. */
export async function hasCacheItem(key: string): Promise<boolean> {
  const storage = useCacheStorage()
  if (!storage) return false
  const cleanKey = key.replace(/^\/+/, "")
  try {
    const raw = await storage.getItem(cleanKey)
    if (raw !== null && typeof raw === "object" && "value" in raw && "expiresAt" in raw) {
      const entry = raw as CachedEntry<unknown>
      const now = Date.now()
      return now < entry.expiresAt || Boolean(entry.swrUntil && now < entry.swrUntil)
    }
    return await storage.hasItem(cleanKey)
  } catch {
    return false
  }
}
