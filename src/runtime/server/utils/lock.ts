import { getCloudflareEnv } from "../../bindings"
import type { CFEvent } from "../../types/index"

export interface LockOptions {
  /**
   * Time-to-live for the lock, e.g. "5 minutes", "30 seconds", or milliseconds. Prevents deadlocks
   * if the isolate or worker terminates unexpectedly.
   *
   * @default "5 minutes" (300,000ms)
   */
  ttl?: string | number

  /** Optional event context for resolving Cloudflare bindings. */
  event?: CFEvent

  /** Custom lock token (identifier of the lock holder). Defaults to random UUID. */
  token?: string

  /**
   * Behavior when the lock cannot be acquired:
   *
   * - `"return"` (default): return null / false
   * - `"throw"`: throw a LockConflictError
   */
  onConflict?: "return" | "throw"
}

export interface LockHandle {
  key: string
  token: string
  expiresAt: number
}

// ── In-Memory Lock Store (Fast Edge Cache & Local/Test Parity) ──────────────────

interface StoredLock {
  token: string
  expiresAt: number
}

const memoryLocks = new Map<string, StoredLock>()

// Helper duration parser (ms)
function parseLockDuration(duration?: string | number): number {
  if (typeof duration === "number") return Math.max(1, duration)
  if (!duration || typeof duration !== "string") return 300_000 // default 5m

  const str = duration.trim().toLowerCase()
  const match = str.match(/^([\d.]+)\s*([a-z]+)$/)
  if (!match) {
    const num = Number(str)
    return isNaN(num) ? 300_000 : Math.max(1000, num)
  }

  const val = parseFloat(match[1]!)
  const unit = match[2]!

  switch (unit) {
    case "ms":
    case "millisecond":
    case "milliseconds":
      return Math.round(val)
    case "s":
    case "sec":
    case "secs":
    case "second":
    case "seconds":
      return Math.round(val * 1000)
    case "m":
    case "min":
    case "mins":
    case "minute":
    case "minutes":
      return Math.round(val * 60 * 1000)
    case "h":
    case "hr":
    case "hrs":
    case "hour":
    case "hours":
      return Math.round(val * 3600 * 1000)
    case "d":
    case "day":
    case "days":
      return Math.round(val * 86400 * 1000)
    default:
      return Math.max(1000, Math.round(val))
  }
}

/** Error thrown when a lock cannot be acquired and `onConflict: "throw"` is specified. */
export class LockConflictError extends Error {
  constructor(public readonly key: string) {
    super(`[flare:lock] Lock on resource "${key}" is already held.`)
    this.name = "LockConflictError"
  }
}

/**
 * Tries to acquire a distributed lock on the specified resource key.
 *
 * @param key Unique resource key to lock (e.g. `cron:cleanup`, `inventory:sync`)
 * @param options Lock configuration (ttl, token, event)
 * @returns `LockHandle` if successfully acquired, or `null` if the lock is held
 */
export async function acquireLock(key: string, options?: LockOptions): Promise<LockHandle | null> {
  const ttlMs = parseLockDuration(options?.ttl)
  const token = options?.token || crypto.randomUUID()
  const now = Date.now()
  const expiresAt = now + ttlMs

  // 1. Check in-memory store
  const existing = memoryLocks.get(key)
  if (existing && existing.expiresAt > now) {
    if (options?.onConflict === "throw") {
      throw new LockConflictError(key)
    }
    return null
  }

  // 2. Check Cloudflare KV binding if present
  let env: Record<string, any> = {}
  try {
    env = getCloudflareEnv(options?.event)
  } catch {}

  const kv = env["KV"] || env["FLARE_KV"]
  if (kv && typeof kv.get === "function" && typeof kv.put === "function") {
    try {
      const kvKey = `__flare_lock:${key}`
      const remoteVal = await kv.get(kvKey)
      if (remoteVal && remoteVal !== token) {
        if (options?.onConflict === "throw") {
          throw new LockConflictError(key)
        }
        return null
      }
      const ttlSec = Math.max(60, Math.ceil(ttlMs / 1000))
      await kv.put(kvKey, token, { expirationTtl: ttlSec })
    } catch {
      // KV failure fallback to in-memory lock
    }
  }

  // Successfully acquired — register in memory
  memoryLocks.set(key, { token, expiresAt })

  return {
    key,
    token,
    expiresAt,
  }
}

/**
 * Releases a distributed lock using the handle token.
 *
 * @param key Unique resource key
 * @param token The token returned when the lock was acquired
 * @param event Optional event context
 * @returns `true` if released, `false` if lock was not held or token mismatched
 */
export async function releaseLock(key: string, token: string, event?: CFEvent): Promise<boolean> {
  let released = false

  const existing = memoryLocks.get(key)
  if (existing && existing.token === token) {
    memoryLocks.delete(key)
    released = true
  }

  let env: Record<string, any> = {}
  try {
    env = getCloudflareEnv(event)
  } catch {}

  const kv = env["KV"] || env["FLARE_KV"]
  if (kv && typeof kv.get === "function" && typeof kv.delete === "function") {
    try {
      const kvKey = `__flare_lock:${key}`
      const remoteToken = await kv.get(kvKey)
      if (remoteToken === token) {
        await kv.delete(kvKey)
        released = true
      }
    } catch {}
  }

  return released
}

/**
 * Runs an asynchronous callback within a distributed lock. Automatically acquires the lock before
 * running and releases it afterwards, ensuring proper cleanup even if the callback throws an
 * error.
 *
 * @example
 *   ;```ts
 *   const result = await withLock("sync-inventory", { ttl: "2 minutes" }, async () => {
 *     return await syncProductsFromShopify()
 *   })
 *   ```
 *
 * @param key Unique lock resource key
 * @param optionsOrCallback LockOptions or callback function
 * @param maybeCallback Callback function when options are provided as second argument
 * @returns Result of callback, or `null` if the lock could not be acquired
 */
export async function withLock<T>(
  key: string,
  optionsOrCallback: LockOptions | (() => Promise<T> | T),
  maybeCallback?: () => Promise<T> | T,
): Promise<T | null> {
  let options: LockOptions = {}
  let callback: () => Promise<T> | T

  if (typeof optionsOrCallback === "function") {
    callback = optionsOrCallback
  } else {
    options = optionsOrCallback || {}
    callback = maybeCallback!
  }

  const handle = await acquireLock(key, options)
  if (!handle) {
    return null
  }

  try {
    return await callback()
  } finally {
    await releaseLock(key, handle.token, options.event)
  }
}

/**
 * Convenience helper to run a database migration callback with an exclusive distributed lock.
 *
 * @example
 *   ;```ts
 *   await withMigrationLock("analytics", { ttl: "10m" }, async () => {
 *     await runDrizzleMigrations()
 *   })
 *   ```
 */
export async function withMigrationLock<T>(
  dbName: string,
  optionsOrCallback: LockOptions | (() => Promise<T> | T),
  maybeCallback?: () => Promise<T> | T,
): Promise<T | null> {
  const key = `migration:${dbName}`
  return withLock(key, optionsOrCallback, maybeCallback)
}

/** Clears all in-memory locks (used during test teardown). */
export function clearLockStore(): void {
  memoryLocks.clear()
}
