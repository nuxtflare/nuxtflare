import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type {
  NuxtFlareRateLimit,
  RateLimitOptions,
  RateLimitResult,
  RateLimiterBinding,
} from "./types/ratelimit"

export type * from "./types/ratelimit"

/**
 * Returns the raw Cloudflare RateLimiter binding from the active environment.
 *
 * @param bindingName Optional Cloudflare RateLimiter binding name (defaults to 'RATE_LIMITER')
 * @param event Optional event context
 */
export function getRateLimitBinding(bindingName?: string, event?: CFEvent): RateLimiterBinding {
  const resolvedBinding = resolveRuntimeBinding("ratelimit", bindingName, "RATE_LIMITER")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare RateLimiter binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_RATELIMIT_BINDING environment variable.`,
    )
  }

  return binding as RateLimiterBinding
}

/** Creates a typed RateLimiter client for a specific binding and optional event. */
export function createRateLimit(bindingName?: string, event?: CFEvent): NuxtFlareRateLimit {
  const resolvedBinding = resolveRuntimeBinding("ratelimit", bindingName, "RATE_LIMITER")

  const getLimiter = () => getRateLimitBinding(resolvedBinding, event)

  return {
    limit: (options: RateLimitOptions): Promise<RateLimitResult> => {
      return getLimiter().limit(options)
    },
    raw: (bName?: string): RateLimiterBinding => {
      return getRateLimitBinding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare RateLimiter client.
 *
 * @param bindingName Optional RateLimiter binding name (defaults to 'RATE_LIMITER')
 * @param event Optional event context
 */
export const useRateLimit: (bindingName?: string, event?: CFEvent) => NuxtFlareRateLimit =
  createRateLimit

/** Auto-imported `rateLimit` instance for direct Cloudflare RateLimiter operations. */
export const rateLimit: NuxtFlareRateLimit = new Proxy({} as NuxtFlareRateLimit, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getRateLimitBinding(bindingName)
    }
    const instance = createRateLimit()
    const val = (instance as any)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
})

export {
  checkRateLimit,
  assertRateLimit,
  getClientIp,
  defineRateLimitedEventHandler,
  parseRateLimitWindow,
  type RateLimitCheckResult,
  type CheckRateLimitOptions,
  type RateLimitHandlerOptions,
} from "./server/utils/ratelimit"
