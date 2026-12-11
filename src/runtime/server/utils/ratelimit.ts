import { createError, getRequestHeader, getRequestURL, type RequestEvent } from "nuxt/server"

import type { AppRateLimitRule } from "../../../types"
import { getKVBinding } from "../../kv"
import { getRateLimitBinding } from "../../ratelimit"

function setResponseHeaderSafe(event: RequestEvent | any, name: string, value: string) {
  if (!event) return
  try {
    if (typeof event.node?.res?.setHeader === "function") {
      event.node.res.setHeader(name, value)
    } else if (event.headers && typeof event.headers.set === "function") {
      event.headers.set(name, value)
    } else if (event.response?.headers && typeof event.response.headers.set === "function") {
      event.response.headers.set(name, value)
    }
  } catch {}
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
  event?: RequestEvent
}

// In-memory sliding window cache for local development, node, or fallback (capped to prevent unbounded memory growth)
const MEMORY_STORE_MAX_KEYS = 5000
const memoryStore = new Map<string, number[]>()

function pruneMemoryStore(now: number, maxAgeMs: number) {
  if (memoryStore.size <= MEMORY_STORE_MAX_KEYS) return
  for (const [key, timestamps] of memoryStore.entries()) {
    if (timestamps.length === 0 || now - (timestamps[timestamps.length - 1] ?? 0) >= maxAgeMs) {
      memoryStore.delete(key)
    }
  }
  if (memoryStore.size > MEMORY_STORE_MAX_KEYS) {
    const toDelete = memoryStore.size - MEMORY_STORE_MAX_KEYS
    let count = 0
    for (const key of memoryStore.keys()) {
      if (count++ >= toDelete) break
      memoryStore.delete(key)
    }
  }
}

/** Parses duration string (e.g. '10s', '1m', '15m', '1h', '1d') or number into seconds. */
export function parseRateLimitWindow(
  window: string | number | undefined,
  defaultSeconds = 60,
): number {
  if (window === undefined || window === null) return defaultSeconds
  if (typeof window === "number") return Math.max(1, Math.floor(window))

  const trimmed = window.trim().toLowerCase()
  const match = trimmed.match(
    /^(\d+(?:\.\d+)?)\s*(s|sec|seconds|m|min|minutes|h|hr|hours|d|days)?$/,
  )
  if (!match) {
    const parsed = Number(trimmed)
    return isNaN(parsed) ? defaultSeconds : Math.max(1, Math.floor(parsed))
  }

  const value = parseFloat(match[1]!)
  const unit = match[2] || "s"

  switch (unit) {
    case "s":
    case "sec":
    case "seconds":
      return Math.max(1, Math.floor(value))
    case "m":
    case "min":
    case "minutes":
      return Math.max(1, Math.floor(value * 60))
    case "h":
    case "hr":
    case "hours":
      return Math.max(1, Math.floor(value * 3600))
    case "d":
    case "days":
      return Math.max(1, Math.floor(value * 86400))
    default:
      return defaultSeconds
  }
}

function getHeaderSafe(event: any, name: string): string | undefined {
  if (!event) return undefined
  try {
    const val = getRequestHeader(event, name)
    if (val) return val
  } catch {}
  if (event.headers && typeof event.headers.get === "function") {
    const val = event.headers.get(name)
    if (val) return val
  }
  const headers = event.node?.req?.headers || event.req?.headers || event.headers
  if (headers && typeof headers === "object") {
    const val = headers[name.toLowerCase()] || headers[name]
    if (typeof val === "string") return val
    if (Array.isArray(val) && val[0]) return val[0]
  }
  return undefined
}

function sanitizeClientIp(ip: string | undefined): string | null {
  if (!ip || typeof ip !== "string") return null
  const trimmed = ip.trim()
  if (!trimmed) return null
  // Strip control characters, carriage returns, newlines, null bytes
  const cleaned = trimmed.replace(/[\r\n\0\t\s]/g, "").slice(0, 64)
  // Validate IPv4, IPv6, or localhost
  if (/^[a-fA-F0-9:.]+$/.test(cleaned)) {
    return cleaned
  }
  return null
}

/** Extracts the client IP address from request headers or socket. */
export function getClientIp(event: RequestEvent | any): string {
  if (!event) return "127.0.0.1"

  // Standard Cloudflare IP header
  const cfIp = sanitizeClientIp(getHeaderSafe(event, "cf-connecting-ip"))
  if (cfIp) return cfIp

  // Proxies / Load Balancers
  const xForwardedFor = getHeaderSafe(event, "x-forwarded-for")
  if (xForwardedFor && typeof xForwardedFor === "string") {
    const firstIp = sanitizeClientIp(xForwardedFor.split(",")[0])
    if (firstIp) return firstIp
  }

  const xRealIp = sanitizeClientIp(getHeaderSafe(event, "x-real-ip"))
  if (xRealIp) return xRealIp

  const req = event.node?.req || event.req || event
  const socketIp = sanitizeClientIp(req.socket?.remoteAddress)
  return socketIp || "127.0.0.1"
}

/**
 * Evaluates whether a request or key is within the allowed rate limit.
 *
 * @example
 *   ;```ts
 *   const res = await checkRateLimit(event, { max: 10, window: "1m" })
 *   if (!res.success) {
 *     // exceeded
 *   }
 *   ```
 */
export async function checkRateLimit(
  eventOrKey: RequestEvent | string | any,
  options?: CheckRateLimitOptions,
): Promise<RateLimitCheckResult> {
  const isEvent =
    eventOrKey &&
    typeof eventOrKey === "object" &&
    ("node" in eventOrKey || "headers" in eventOrKey || "req" in eventOrKey)
  const event = isEvent ? eventOrKey : options?.event
  const max = options?.max ?? 100
  const windowSecs = parseRateLimitWindow(options?.window, 60)
  const backend = options?.backend ?? "auto"

  let limitKey: string
  if (options?.key) {
    limitKey = options.key
  } else if (isEvent) {
    const ip = getClientIp(event)
    let pathname = ""
    try {
      pathname = getRequestURL(event).pathname
    } catch {
      pathname = event.path || "/"
    }
    limitKey = `${ip}:${pathname}`
  } else if (typeof eventOrKey === "string" && eventOrKey.trim()) {
    limitKey = eventOrKey.trim()
  } else {
    limitKey = "anonymous"
  }

  // 1. Backend: 'auto' - Try Cloudflare native RateLimiter binding if available
  if (backend === "auto") {
    try {
      const binding = getRateLimitBinding(options?.binding, event)
      if (binding && typeof binding.limit === "function") {
        const result = await binding.limit({ key: limitKey })
        return {
          success: result.success,
          remaining: result.success ? 1 : 0,
          limit: max,
          reset: windowSecs,
        }
      }
    } catch {
      // Native limiter not configured or bound, seamlessly fallback to KV / memory
    }
  }

  // 2. Backend: 'kv' or 'auto' (with KV available)
  if (backend === "kv" || backend === "auto") {
    try {
      const kv = getKVBinding(options?.binding, event)
      if (kv && typeof kv.get === "function") {
        const now = Date.now()
        const windowMs = windowSecs * 1000
        const kvKey = `_rl:${limitKey}`

        // Use a sliding-window approach identical to the in-memory backend: store a JSON array of
        // timestamps. KV TTL is set to the window size so entries self-expire automatically.
        const raw = await kv.get(kvKey)
        let timestamps: number[] = []
        if (typeof raw === "string" && raw) {
          try {
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) timestamps = parsed
          } catch {}
        }

        // Prune timestamps outside the current window
        timestamps = timestamps.filter((t) => typeof t === "number" && now - t < windowMs)

        const reset =
          timestamps.length > 0 ? Math.ceil((timestamps[0]! + windowMs - now) / 1000) : windowSecs

        if (timestamps.length >= max) {
          if (timestamps.length > max) {
            timestamps = timestamps.slice(-max)
            await kv.put(kvKey, JSON.stringify(timestamps), {
              expirationTtl: Math.max(60, windowSecs + 10),
            })
          }
          return {
            success: false,
            remaining: 0,
            limit: max,
            reset: Math.max(1, reset),
          }
        }

        timestamps.push(now)
        if (timestamps.length > max) {
          timestamps = timestamps.slice(-max)
        }
        await kv.put(kvKey, JSON.stringify(timestamps), {
          expirationTtl: Math.max(60, windowSecs + 10),
        })

        return {
          success: true,
          remaining: Math.max(0, max - timestamps.length),
          limit: max,
          reset: Math.max(1, reset),
        }
      }
    } catch {
      // KV not configured or bound, seamlessly fallback to in-memory sliding window
    }
  }

  // 3. Backend: 'memory' or local fallback
  const now = Date.now()
  const windowMs = windowSecs * 1000
  let timestamps = memoryStore.get(limitKey) || []

  // Prune expired timestamps
  timestamps = timestamps.filter((t) => now - t < windowMs)

  if (timestamps.length === 0) {
    memoryStore.delete(limitKey)
  }

  const reset =
    timestamps.length > 0 ? Math.ceil((timestamps[0]! + windowMs - now) / 1000) : windowSecs

  if (timestamps.length >= max) {
    memoryStore.set(limitKey, timestamps)
    return {
      success: false,
      remaining: 0,
      limit: max,
      reset: Math.max(1, reset),
    }
  }

  pruneMemoryStore(now, windowMs)
  timestamps.push(now)
  memoryStore.set(limitKey, timestamps)

  return {
    success: true,
    remaining: Math.max(0, max - timestamps.length),
    limit: max,
    reset: Math.max(1, reset),
  }
}

/**
 * Asserts that a request or key is within the rate limit. If exceeded, automatically sets standard
 * rate limit headers and throws an HTTP 429 error.
 *
 * @example
 *   ;```ts
 *   await assertRateLimit(event, { max: 5, window: "1m" })
 *   ```
 */
export async function assertRateLimit(
  eventOrKey: RequestEvent | string | any,
  options?: CheckRateLimitOptions,
): Promise<RateLimitCheckResult> {
  const isEvent =
    eventOrKey &&
    typeof eventOrKey === "object" &&
    ("node" in eventOrKey || "headers" in eventOrKey || "req" in eventOrKey)
  const event = isEvent ? eventOrKey : options?.event

  const result = await checkRateLimit(eventOrKey, options)

  // Attach rate limit headers to response if event is available
  if (event) {
    setResponseHeaderSafe(event, "X-RateLimit-Limit", String(result.limit))
    setResponseHeaderSafe(event, "X-RateLimit-Remaining", String(result.remaining))
    setResponseHeaderSafe(event, "X-RateLimit-Reset", String(result.reset))
  }

  if (!result.success) {
    if (event) {
      setResponseHeaderSafe(event, "Retry-After", String(result.reset))
    }

    throw createError({
      statusCode: 429,
      statusMessage: "Too Many Requests",
      message: options?.message || "Rate limit exceeded. Please try again later.",
      data: result,
    })
  }

  return result
}

export interface RateLimitHandlerOptions extends CheckRateLimitOptions {
  /** Custom key extractor from request event (defaults to client IP + route path) */
  getKey?: (event: RequestEvent) => string | Promise<string>
  /** Custom HTTP status code when rate limit is exceeded (defaults to 429) */
  statusCode?: number
  /** Custom HTTP status message when rate limit is exceeded (defaults to 'Too Many Requests') */
  statusMessage?: string
  /** Custom hook invoked when rate limit is exceeded before throwing */
  onRateLimited?: (event: RequestEvent, result: RateLimitCheckResult) => any | Promise<any>
}

/**
 * Higher-order event handler for Nitro/Nuxt that automatically applies edge rate limiting.
 *
 * @example
 *   ;```ts
 *   export default defineRateLimitedEventHandler(
 *     {
 *       max: 5,
 *       window: "1m",
 *       message: "Slow down! Maximum 5 requests per minute allowed.",
 *     },
 *     async (event) => {
 *       return { message: "Hello world" }
 *     },
 *   )
 *   ```
 */
export function defineRateLimitedEventHandler<T = any>(
  optionsOrHandler: RateLimitHandlerOptions | ((event: RequestEvent) => Promise<T> | T),
  maybeHandler?: (event: RequestEvent) => Promise<T> | T,
): (event: RequestEvent) => Promise<T> {
  let options: RateLimitHandlerOptions = {}
  let handler: (event: RequestEvent) => Promise<T> | T

  if (typeof optionsOrHandler === "function") {
    handler = optionsOrHandler
    options = {}
  } else {
    options = optionsOrHandler || {}
    handler = maybeHandler!
  }

  return async (event: RequestEvent): Promise<T> => {
    let key = options.key
    if (!key && typeof options.getKey === "function") {
      key = await options.getKey(event)
    }

    const checkOpts: CheckRateLimitOptions = {
      ...options,
      key,
      event,
    }

    const result = await checkRateLimit(event, checkOpts)

    setResponseHeaderSafe(event, "X-RateLimit-Limit", String(result.limit))
    setResponseHeaderSafe(event, "X-RateLimit-Remaining", String(result.remaining))
    setResponseHeaderSafe(event, "X-RateLimit-Reset", String(result.reset))

    if (!result.success) {
      setResponseHeaderSafe(event, "Retry-After", String(result.reset))

      if (typeof options.onRateLimited === "function") {
        await options.onRateLimited(event, result)
      }

      throw createError({
        statusCode: options.statusCode || 429,
        statusMessage: options.statusMessage || "Too Many Requests",
        message: options.message || "Rate limit exceeded. Please try again later.",
        data: result,
      })
    }

    return await handler(event)
  }
}
