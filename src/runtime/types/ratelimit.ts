export interface RateLimitOptions {
  /** The unique key to rate limit against (e.g. client IP, user ID, route path) */
  key: string
}

export interface RateLimitResult {
  /** Whether the request is permitted within the rate limit threshold */
  success: boolean
}

export interface RateLimiterBinding {
  /**
   * Evaluates the rate limit for the specified key.
   *
   * @param options The key to limit
   * @returns Object containing boolean `success` flag
   */
  limit(options: RateLimitOptions): Promise<RateLimitResult>
}

export interface NuxtFlareRateLimit extends RateLimiterBinding {
  /** Access the raw underlying Cloudflare RateLimiter binding. */
  raw(bindingName?: string): RateLimiterBinding
}
