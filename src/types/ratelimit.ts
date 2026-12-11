export interface RateLimitConfig {
  /**
   * Max number of requests permitted within the time window.
   *
   * @default 100
   */
  limit?: number

  /**
   * Period window in seconds: must be 10 or 60.
   *
   * @default 60
   */
  period?: 10 | 60

  /**
   * Unique namespace ID grouping rate limit counters.
   *
   * @default 1001
   */
  namespaceId?: number
}

export interface AppRateLimitRule {
  /** Max requests permitted in the time window */
  max?: number
  /** Time window (e.g. '1m', '10s', '1h', or seconds) */
  window?: string | number
  /** Optional custom identifier/key or grouping */
  key?: string
}

export interface RateLimitCheckResult {
  /** Whether the request is permitted */
  success: boolean
  /** Number of remaining requests permitted in the current window */
  remaining: number
  /** Max limit for this window */
  limit: number
  /** Seconds until the rate limit window resets */
  reset: number
}

export interface CheckRateLimitOptions extends AppRateLimitRule {
  /** Optional custom identifier/key to rate limit against (defaults to client IP + route path) */
  key?: string
  /** Storage backend override ('auto' | 'kv' | 'memory') */
  backend?: "auto" | "kv" | "memory"
  /** Custom binding name override */
  binding?: string
  /** Custom error message when rate limit is exceeded */
  message?: string
  /** Explicit event context */
  event?: any
}

export interface AppRateLimitOptions extends RateLimitConfig {
  /** Whether edge rate limiting is enabled. */
  enabled?: boolean

  /** Whether rate limiting applies globally to all routes not matched by `rules`. */
  global?: boolean

  /**
   * Max requests permitted within default window.
   *
   * @default 100
   */
  max?: number

  /**
   * Default time window (e.g. '1m', '10s', '1h', or seconds).
   *
   * @default "1m"
   */
  window?: string | number

  /** IP whitelist that bypasses rate limiting. */
  ipWhitelist?: string[]

  /**
   * Per-route rate limiting rules mapping path patterns to rules.
   *
   * @example
   *   rules: {
   *   '/api/auth/**': { max: 5, window: '1m' },
   *   '/api/search': { max: 30, window: '1m' },
   *   }
   */
  rules?: Record<string, AppRateLimitRule>

  /**
   * Storage backend for rate limit counters.
   *
   * - 'auto': uses native Cloudflare RateLimiter binding if available, falls back to KV or memory
   * - 'kv': Cloudflare KV
   * - 'memory': in-memory sliding window
   *
   * @default "auto"
   */
  backend?: "auto" | "kv" | "memory"
}
