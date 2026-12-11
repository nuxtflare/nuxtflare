import { useQueue } from "../../queue"
import type { CFEvent } from "../../types/index"

export interface JobContext {
  /** Unique message/job ID */
  id: string
  /** Timestamp when the job was dispatched */
  timestamp: Date
  /** Delivery attempt count (starts at 1) */
  attempts: number
  /** Name of the job being executed */
  jobName: string
  /** Manually request a retry for this message */
  retry: () => void
  /** Manually acknowledge this message */
  ack: () => void
}

export type JobHandler<T = any> = (data: T, context: JobContext) => Promise<void> | void

export interface JobDefinitionOptions {
  /**
   * Cloudflare Queue binding name override.
   *
   * @default "QUEUE"
   */
  binding?: string

  /**
   * Maximum retry attempts before discarding or dead-lettering.
   *
   * @default 3
   */
  maxRetries?: number
}

export interface JobDefinition<T = any> {
  name: string
  handler: JobHandler<T>
  options?: JobDefinitionOptions
}

export interface JobEnvelope<T = any> {
  __jobName: string
  data: T
  id: string
  timestamp: number
}

/**
 * Define a typed background job handler.
 *
 * @example
 *   // server/jobs/send-welcome-email.ts
 *   export default defineJob("send-welcome-email", async (data: { userId: string }, ctx) => {
 *     // Background work here...
 *   })
 */
export function defineJob<T = any>(
  nameOrHandler: string | JobHandler<T>,
  handlerOrOptions?: JobHandler<T> | JobDefinitionOptions,
  options?: JobDefinitionOptions,
): JobDefinition<T> {
  if (typeof nameOrHandler === "string") {
    const handler = typeof handlerOrOptions === "function" ? handlerOrOptions : () => {}
    const opts = typeof handlerOrOptions === "object" ? handlerOrOptions : options
    return {
      name: nameOrHandler,
      handler,
      options: opts,
    }
  }

  const handler = nameOrHandler
  const opts = typeof handlerOrOptions === "object" ? handlerOrOptions : options
  return {
    name: "",
    handler,
    options: opts,
  }
}

/**
 * Dispatch a background job for asynchronous processing on Cloudflare Queues.
 *
 * @example
 *   await dispatchJob("send-welcome-email", { userId: "user_123" })
 */
export async function dispatchJob<T = any>(
  name: string,
  data: T,
  options?: {
    binding?: string
    delaySeconds?: number
    event?: CFEvent
  },
): Promise<void> {
  const bindingName =
    options?.binding ||
    (typeof process !== "undefined" ? process.env.FLARE_DEFAULT_QUEUE_BINDING : undefined) ||
    "QUEUE"

  const queueClient = useQueue(bindingName, options?.event)

  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`

  const payload: JobEnvelope<T> = {
    __jobName: name,
    data,
    id,
    timestamp: Date.now(),
  }

  await queueClient.send(payload, {
    delaySeconds: options?.delaySeconds,
  })
}

/**
 * Dispatches an incoming Cloudflare Queue batch to registered job handlers. Used internally by the
 * NuxtFlare queue consumer plugin.
 */
export async function runJobsBatch(
  batch: any,
  jobModules: Record<string, any>,
  options?: {
    customQueueHandler?: any
    maxRetries?: number
    env?: any
    ctx?: any
  },
): Promise<void> {
  if (!batch || !Array.isArray(batch.messages)) return

  const defaultMaxRetries = options?.maxRetries ?? 3
  const nonJobMessages: any[] = []

  for (const msg of batch.messages) {
    const body = msg.body
    if (!body || typeof body !== "object" || !body.__jobName) {
      nonJobMessages.push(msg)
      continue
    }

    const jobName = body.__jobName
    // Find matching job definition by export name, object key, or definition name
    const rawExport = jobModules[jobName]
    let jobDef = rawExport?.default || rawExport
    if (!jobDef) {
      // Fallback search across all modules
      for (const key of Object.keys(jobModules)) {
        const mod = jobModules[key]?.default || jobModules[key]
        if (mod && (mod.name === jobName || key === jobName)) {
          jobDef = mod
          break
        }
      }
    }

    const handler: JobHandler | null =
      typeof jobDef === "function"
        ? jobDef
        : typeof jobDef?.handler === "function"
          ? jobDef.handler
          : null

    if (!handler) {
      console.warn(
        `[flare:jobs] No handler registered for job "${jobName}". Discarding message ID: ${msg.id}`,
      )
      try {
        msg.ack?.()
      } catch {}
      continue
    }

    const maxRetries = jobDef?.options?.maxRetries ?? defaultMaxRetries
    const attempts = msg.attempts || 1

    let acknowledged = false
    let retried = false

    const context: JobContext = {
      id: msg.id || body.id || `msg_${Date.now()}`,
      timestamp: msg.timestamp ? new Date(msg.timestamp) : new Date(body.timestamp || Date.now()),
      attempts,
      jobName,
      retry: () => {
        retried = true
        msg.retry?.()
      },
      ack: () => {
        acknowledged = true
        msg.ack?.()
      },
    }

    try {
      await handler(body.data, context)
      if (!acknowledged && !retried) {
        msg.ack?.()
      }
    } catch (err) {
      console.error(
        `[flare:jobs] Error processing job "${jobName}" (attempt ${attempts}/${maxRetries}):`,
        err,
      )
      if (!acknowledged && !retried) {
        if (attempts < maxRetries) {
          msg.retry?.()
        } else {
          console.error(
            `[flare:jobs] Job "${jobName}" failed after ${attempts} attempts. Discarding.`,
          )
          msg.ack?.()
        }
      }
    }
  }

  // If there are standard queue messages without __jobName, forward them to the custom queueHandler
  if (nonJobMessages.length > 0 && typeof options?.customQueueHandler === "function") {
    try {
      const subBatch = {
        ...batch,
        messages: nonJobMessages,
      }
      await options.customQueueHandler(subBatch, options.env, options.ctx)
    } catch (err) {
      console.error("[flare:queue] Error in custom queueHandler:", err)
      for (const msg of nonJobMessages) {
        try {
          msg.retry?.()
        } catch {}
      }
    }
  }
}
