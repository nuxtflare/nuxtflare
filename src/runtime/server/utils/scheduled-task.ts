import type { RequestEvent } from "nuxt/server"

import { acquireLock, releaseLock } from "./lock"

export interface ScheduledTaskLockOptions {
  /**
   * Time-to-live before the lock automatically expires, e.g. "5 minutes", "10 minutes", or ms.
   * Prevents deadlocks if the isolate terminates unexpectedly.
   *
   * @default "10 minutes"
   */
  ttl?: string | number

  /** Custom distributed lock key. Defaults to `cron:lock:<task_name>`. */
  key?: string

  /**
   * Behavior when another execution holds the lock:
   *
   * - `"skip"` (default): gracefully skip execution and return `{ skipped: true, reason: "locked" }`.
   * - `"throw"`: throw a lock conflict error.
   *
   * @default "skip"
   */
  onConflict?: "skip" | "throw"
}

export interface ScheduledTaskContext {
  event?: RequestEvent
  cron?: string
  scheduledTime?: number
  [key: string]: any
}

export interface ScheduledTaskPayload {
  [key: string]: any
}

export interface ScheduledTaskDefinition<TPayload = ScheduledTaskPayload, TResult = any> {
  meta?: {
    name?: string
    description?: string
  }
  /** Standard 5-part cron expression (e.g. 0 * * * *) */
  cron?: string
  /** Human-readable description */
  description?: string
  /**
   * Enable distributed locking to prevent overlapping executions across edge isolates. Set to
   * `true` (default: 10m TTL, skips on conflict) or configure custom options.
   */
  lock?: boolean | ScheduledTaskLockOptions
  /** Task execution handler */
  run(ctx: { payload?: TPayload; context?: ScheduledTaskContext }): Promise<TResult> | TResult
}

/**
 * Defines an edge-native scheduled task or cron job for Cloudflare Workers with optional
 * distributed lock protection to prevent concurrent overlapping executions.
 *
 * @example
 *   ;```ts
 *   export default defineScheduledTask({
 *     meta: { name: "cleanup", description: "Hourly cleanup of expired tokens" },
 *     cron: "0 * * * *",
 *     lock: true, // Distributed locking & overlap prevention
 *     async run({ context }) {
 *       console.log("Running scheduled cleanup at", context?.scheduledTime)
 *     },
 *   })
 *   ```
 */
export function defineScheduledTask<TPayload = ScheduledTaskPayload, TResult = any>(
  def: ScheduledTaskDefinition<TPayload, TResult>,
): ScheduledTaskDefinition<TPayload, TResult> {
  if (!def.lock) {
    return def
  }

  const originalRun = def.run.bind(def)
  const lockConfig: ScheduledTaskLockOptions = typeof def.lock === "object" ? def.lock : {}
  const taskName = def.meta?.name || def.description || "unnamed_task"
  const lockKey =
    lockConfig.key || `cron:lock:${taskName.toLowerCase().replace(/[^a-z0-9_-]/g, "_")}`
  const ttl = lockConfig.ttl || "10 minutes"
  const onConflict = lockConfig.onConflict || "skip"

  def.run = async (ctx) => {
    const handle = await acquireLock(lockKey, {
      ttl,
      event: ctx.context?.event,
    })

    if (!handle) {
      if (onConflict === "throw") {
        throw new Error(
          `[flare:cron] Scheduled task "${taskName}" is already running across edge isolates (lock key: ${lockKey}).`,
        )
      }
      return { skipped: true, reason: "locked", key: lockKey } as any
    }

    try {
      return await originalRun(ctx)
    } finally {
      await releaseLock(lockKey, handle.token, ctx.context?.event)
    }
  }

  return def
}
