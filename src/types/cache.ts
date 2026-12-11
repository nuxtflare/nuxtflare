export interface CachedFunctionOptions<Args extends any[] = any[]> {
  /**
   * Unique cache key string or key generator function. If omitted, defaults to `name` or the
   * function name.
   */
  key?: string | ((...args: Args) => string)
  /** Key prefix or function name. Matches Nitro defineCachedFunction convention. */
  name?: string
  /**
   * Custom key generator function based on arguments. Matches Nitro defineCachedFunction
   * convention.
   */
  getKey?: (...args: Args) => string
  /**
   * Maximum age / TTL duration (e.g. 300, '5m', '1h', '7d'). Matches Nitro defineCachedFunction
   * convention.
   *
   * @default 3600
   */
  maxAge?: string | number
  /** Time-To-Live duration (alias for `maxAge`) */
  ttl?: string | number
  /** Stale-While-Revalidate duration allowing serving stale data during background fetch */
  swr?: string | number | boolean
  /** Semantic cache tags for group invalidation via purgeCacheTag() */
  tags?: string[] | ((...args: Args) => string[])
}

export type RememberCacheOptions<Args extends any[] = any[]> = CachedFunctionOptions<Args>

export interface CacheOptions {
  /**
   * Cloudflare KV binding name override for cache storage.
   *
   * @default "CACHE"
   */
  binding?: string

  /** Cloudflare KV namespace ID. Usually set via `CACHE_ID` env var instead. */
  id?: string

  /**
   * Key prefix for cache entries in KV.
   *
   * @default "nitro:cache:"
   */
  base?: string

  /**
   * Default Time-To-Live for cached items when not explicitly specified. Accepts number (seconds)
   * or human string (e.g. '1h', '30m', '1d').
   *
   * @default "1h"
   */
  defaultTtl?: string | number

  /**
   * Automatically configure Stale-While-Revalidate (SWR) headers for cached responses.
   *
   * @default true
   */
  swr?: boolean
}
