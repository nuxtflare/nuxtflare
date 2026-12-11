import { setCloudflareEnv } from "../../bindings"
import { useQueue } from "../../queue"
import type {
  QueueMessage,
  QueueMessageBatch,
  DeadLetterPayload,
  QueueRetryBackoffStrategy,
  QueueRetryBackoffConfig,
  QueueRouterOptions,
} from "../../types/queue"

export type {
  QueueMessage,
  QueueMessageBatch,
  DeadLetterPayload,
  QueueRetryBackoffStrategy,
  QueueRetryBackoffConfig,
  QueueRoutingRule,
  QueueRouterOptions,
} from "../../types/queue"

/**
 * Thrown inside a queue handler to indicate a fatal, non-retryable error (e.g. malformed JSON,
 * unrecoverable data corruption). Bypasses remaining retry attempts and routes immediately to the
 * Dead Letter Queue.
 */
export class FatalQueueError extends Error {
  public readonly isFatal = true
  constructor(
    message: string,
    public readonly details?: any,
  ) {
    super(message)
    this.name = "FatalQueueError"
  }
}

/** Alias for FatalQueueError */
export const NonRetryableError = FatalQueueError

export interface QueueConsumerContext {
  /** Name of the queue that received this message or batch */
  queue: string
  /** Active Cloudflare environment bindings */
  env?: Record<string, any>
  /** Cloudflare Worker ExecutionContext */
  executionContext?: any
  /** Extends the lifetime of the Worker execution until the promise resolves */
  waitUntil: (promise: Promise<any>) => void
  /** Manually acknowledge successful processing of this message */
  ack: () => void
  /** Manually request a retry for this message with optional delay */
  retry: (options?: { delaySeconds?: number }) => void
  /**
   * Reject the message immediately as a non-retryable fatal error, routing it directly to the Dead
   * Letter Queue without consuming remaining attempts.
   */
  reject: (reason?: string) => Promise<void>
  /** Forward this message payload directly to a Dead Letter Queue */
  sendToDeadLetter: (dlqBindingOrName?: string, reason?: string, error?: Error) => Promise<void>
}

export type QueueMessageHandler<T = any> = (
  message: QueueMessage<T>,
  context: QueueConsumerContext,
) => Promise<void> | void

export type QueueBatchHandler<T = any> = (
  batch: QueueMessageBatch<T>,
  context: QueueConsumerContext,
) => Promise<void> | void

export interface QueueConsumerOptions<T = any> {
  /** Filter messages to only run for a specific queue name. */
  queue?: string

  /**
   * Maximum number of messages to process concurrently in chunks. Prevents overwhelming CPU or
   * connection pools when batches contain many messages.
   *
   * @default 10
   */
  batchSize?: number

  /**
   * Maximum delivery attempts before routing to the Dead Letter Queue (DLQ) or discarding.
   *
   * @default 3
   */
  maxRetries?: number

  /**
   * Delay in seconds for retries. Can be a fixed number or a function computing backoff.
   *
   * @example
   *   ;(attempt) => Math.min(3600, Math.pow(2, attempt) * 5)
   */
  retryDelaySeconds?: number | ((attempt: number) => number)

  /** Backoff retry configuration (exponential, linear, or custom with jitter). */
  retryBackoff?: QueueRetryBackoffStrategy | QueueRetryBackoffConfig

  /** Cloudflare Queue binding or queue name to route permanently failed messages to. */
  deadLetterQueue?: string

  /**
   * Optional secondary fallback hook called if delivery to `deadLetterQueue` fails or if custom
   * persistence is needed.
   */
  dlqFallback?: (payload: DeadLetterPayload<T>) => Promise<void> | void

  /** Callback hook executed when a message exceeds maxRetries and is about to be dead-lettered. */
  onDeadLetter?: (
    message: QueueMessage<T>,
    error: Error,
    context: QueueConsumerContext,
  ) => Promise<void> | void

  /**
   * Message-by-message processing handler. Automatically handles individual message acknowledgment
   * and retry tracking.
   */
  handler?: QueueMessageHandler<T>

  /** Batch processing handler for processing the entire batch at once. */
  batchHandler?: QueueBatchHandler<T>
}

export interface QueueConsumer<T = any> {
  __isQueueConsumer: true
  options: QueueConsumerOptions<T>
  (batch: QueueMessageBatch<T>, env?: any, ctx?: any): Promise<void>
}

/** Helper to split an array into smaller chunks for controlled concurrency. */
function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = []
  const safeSize = Math.max(1, size)
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize))
  }
  return chunks
}

/** Calculates backoff retry delay taking into account strategy, factor, and jitter. */
export function calculateRetryDelay(
  attempt: number,
  config?: number | QueueRetryBackoffStrategy | QueueRetryBackoffConfig,
  error?: Error,
): number | undefined {
  if (config === undefined) return undefined
  if (typeof config === "number") return config
  if (typeof config === "function") return config(attempt, error)

  const cfg = typeof config === "object" ? config : { strategy: config }
  const strategy = cfg.strategy || "exponential"
  const initial = cfg.initialDelay ?? 5
  const max = cfg.maxDelay ?? 3600
  const factor = cfg.factor ?? 2

  let delay = initial
  if (strategy === "linear") {
    delay = initial * attempt
  } else if (strategy === "exponential") {
    delay = initial * factor ** Math.max(0, attempt - 1)
  } else if (strategy === "fixed") {
    delay = initial
  }

  if (cfg.jitter !== false) {
    // Add 0-25% random jitter to avoid thundering herd on retry storms
    const jitterAmount = delay * 0.25 * Math.random()
    delay += jitterAmount
  }

  return Math.min(max, Math.round(delay))
}

/**
 * Define a typed Cloudflare Queue consumer with automatic batch chunking, retry tracking, and Dead
 * Letter Queue (DLQ) routing.
 *
 * @example
 *   ```ts
 *   // server/queues/orders.ts
 *   export default defineQueueConsumer({
 *   batchSize: 5,
 *   maxRetries: 3,
 *   retryBackoff: { strategy: "exponential", initialDelay: 5 },
 *   deadLetterQueue: "ORDERS_DLQ",
 *   async handler(message, ctx) {
 *   if (!message.body.id) {
 *   throw new FatalQueueError("Missing order ID")
 *   }
 *   await processOrder(message.body)
 *   },
 *   async onDeadLetter(message, err) {
 *   console.error(`Order ${message.id} sent to DLQ:`, err.message)
 *   },
 *   })
 *   ```
 */
export function defineQueueConsumer<T = any>(
  optionsOrHandler: QueueConsumerOptions<T> | QueueMessageHandler<T> | QueueBatchHandler<T>,
  maybeOptions?: Omit<QueueConsumerOptions<T>, "handler">,
): QueueConsumer<T> {
  const options: QueueConsumerOptions<T> =
    typeof optionsOrHandler === "function"
      ? {
          handler: optionsOrHandler as QueueMessageHandler<T>,
          ...maybeOptions,
        }
      : { ...optionsOrHandler }

  const defaultBatchSize = options.batchSize ?? 10
  const maxRetries = options.maxRetries ?? 3

  const consumerFn = async function (
    batch: QueueMessageBatch<T>,
    env?: any,
    ctx?: any,
  ): Promise<void> {
    if (!batch || !Array.isArray(batch.messages)) return

    // Populate Cloudflare runtime environment bindings if provided
    if (env) {
      setCloudflareEnv(env)
    }

    // Filter by queue name if specified
    if (options.queue && batch.queue && options.queue !== batch.queue) {
      return
    }

    const waitUntil = (promise: Promise<any>) => {
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(promise)
      }
    }

    // 1. If batchHandler is defined, delegate the entire batch to it
    if (typeof options.batchHandler === "function") {
      const batchContext: QueueConsumerContext = {
        queue: batch.queue,
        env,
        executionContext: ctx,
        waitUntil,
        ack: () => batch.ackAll(),
        retry: (opts) => batch.retryAll(opts),
        reject: async (reason) => {
          await batchContext.sendToDeadLetter(undefined, reason)
          batch.ackAll()
        },
        sendToDeadLetter: async (dlqBindingOrName, reason, error) => {
          const targetDlq = dlqBindingOrName || options.deadLetterQueue
          const requests = batch.messages.map((m) => {
            const payload: DeadLetterPayload<T> = {
              originalId: m.id,
              queue: batch.queue,
              body: m.body,
              attempts: m.attempts,
              reason: reason || "Manual batch dead-letter routing",
              errorName: error?.name,
              stack: error?.stack,
              failedAt: Date.now(),
            }
            return { body: payload }
          })

          if (targetDlq) {
            try {
              const dlq = useQueue(targetDlq)
              await dlq.sendBatch(requests)
              return
            } catch (dlqErr) {
              console.error(`[flare:queue] Failed batch routing to DLQ "${targetDlq}":`, dlqErr)
            }
          }

          // Fallback if target DLQ send threw or was not configured
          if (options.dlqFallback) {
            for (const req of requests) {
              try {
                await options.dlqFallback(req.body)
              } catch {}
            }
          }
        },
      }

      await options.batchHandler(batch, batchContext)
      return
    }

    // 2. Message-by-message processing with chunking, retry tracking, and DLQ routing
    const handler = options.handler
    if (!handler || typeof handler !== "function") {
      return
    }

    const chunks = chunkArray(batch.messages, defaultBatchSize)

    for (const chunk of chunks) {
      await Promise.all(
        chunk.map(async (message) => {
          const attempts = message.attempts || 1
          let acknowledged = false
          let retried = false
          let rejected = false

          const sendToDeadLetter = async (
            dlqBindingOrName?: string,
            reason?: string,
            error?: Error,
          ) => {
            const targetDlq = dlqBindingOrName || options.deadLetterQueue
            const payload: DeadLetterPayload<T> = {
              originalId: message.id,
              queue: batch.queue,
              body: message.body,
              attempts,
              reason: reason || "Dead letter routing",
              errorName: error?.name,
              stack: error?.stack,
              failedAt: Date.now(),
            }

            if (targetDlq) {
              try {
                const dlq = useQueue(targetDlq)
                await dlq.send(payload)
                return
              } catch (dlqErr) {
                console.error(
                  `[flare:queue] Failed routing message ${message.id} to DLQ "${targetDlq}":`,
                  dlqErr,
                )
              }
            }

            // Fallback storage hook if sending to DLQ failed or is unconfigured
            if (options.dlqFallback) {
              try {
                await options.dlqFallback(payload)
              } catch (fallbackErr) {
                console.error(
                  `[flare:queue] DLQ fallback hook failed for message ${message.id}:`,
                  fallbackErr,
                )
              }
            } else {
              console.warn(
                `[flare:queue:dlq-unhandled] Dead-letter message without DLQ target:`,
                JSON.stringify(payload),
              )
            }
          }

          const messageContext: QueueConsumerContext = {
            queue: batch.queue,
            env,
            executionContext: ctx,
            waitUntil,
            ack: () => {
              acknowledged = true
              message.ack()
            },
            retry: (opts) => {
              retried = true
              message.retry(opts)
            },
            reject: async (reason) => {
              rejected = true
              try {
                await sendToDeadLetter(options.deadLetterQueue, reason)
                if (typeof options.onDeadLetter === "function") {
                  await options.onDeadLetter(
                    message,
                    new FatalQueueError(reason || "Explicit message rejection"),
                    messageContext,
                  )
                }
              } catch (rejectErr) {
                console.error(`[flare:queue] Error during message reject:`, rejectErr)
              } finally {
                acknowledged = true
                message.ack()
              }
            },
            sendToDeadLetter,
          }

          try {
            await handler(message, messageContext)
            // Auto-acknowledge if user didn't explicitly ack, retry, or reject
            if (!acknowledged && !retried && !rejected) {
              message.ack()
              acknowledged = true
            }
          } catch (err: any) {
            if (acknowledged || retried || rejected) return

            const isFatal =
              err instanceof FatalQueueError ||
              err?.isFatal === true ||
              err?.name === "FatalQueueError"

            if (!isFatal && attempts < maxRetries) {
              // Calculate retry delay with backoff or configured function
              let delaySeconds: number | undefined
              if (options.retryBackoff !== undefined) {
                delaySeconds = calculateRetryDelay(attempts, options.retryBackoff, err)
              } else if (typeof options.retryDelaySeconds === "function") {
                delaySeconds = options.retryDelaySeconds(attempts)
              } else if (typeof options.retryDelaySeconds === "number") {
                delaySeconds = options.retryDelaySeconds
              }

              retried = true
              message.retry(delaySeconds !== undefined ? { delaySeconds } : undefined)
            } else {
              // Exceeded max retries or fatal error -> route to Dead Letter Queue
              try {
                await sendToDeadLetter(options.deadLetterQueue, err?.message || String(err), err)

                if (typeof options.onDeadLetter === "function") {
                  try {
                    await options.onDeadLetter(message, err, messageContext)
                  } catch (dlqHookErr) {
                    console.error(`[flare:queue] Error in onDeadLetter hook:`, dlqHookErr)
                  }
                }
              } catch (dlqRouteErr) {
                console.error(`[flare:queue] Error routing to dead-letter queue:`, dlqRouteErr)
              } finally {
                // Acknowledge original message to prevent infinite redelivery
                message.ack()
                acknowledged = true
              }
            }
          }
        }),
      )
    }
  } as QueueConsumer<T>

  consumerFn.__isQueueConsumer = true
  consumerFn.options = options

  return consumerFn
}

/** Backward-compatible alias for defineQueueConsumer. */
export const defineQueueHandler = defineQueueConsumer

/** Define a typed Cloudflare Queue consumer matching Void Cloud (`void/queues`) syntax. */
export function defineQueue<T = any>(
  handlerOrOptions:
    | QueueConsumerOptions<T>
    | ((batch: QueueMessageBatch<T>, env?: any, ctx?: any) => Promise<void> | void),
  maybeOptions?: Omit<QueueConsumerOptions<T>, "batchHandler">,
): QueueConsumer<T> {
  if (typeof handlerOrOptions === "function") {
    return defineQueueConsumer({
      batchHandler: handlerOrOptions as QueueBatchHandler<T>,
      ...maybeOptions,
    })
  }
  return defineQueueConsumer(handlerOrOptions, maybeOptions as any)
}

// ── Advanced Queue Router ───────────────────────────────────────────────────────

function matchesPattern(str: string, pattern: string): boolean {
  if (pattern === "*" || pattern === str) return true
  if (pattern.includes("*")) {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
    return new RegExp(`^${escaped}$`, "i").test(str)
  }
  return str.toLowerCase() === pattern.toLowerCase()
}

function matchesPredicate(body: any, match: Record<string, any>): boolean {
  if (!body || typeof body !== "object") return false
  for (const [k, v] of Object.entries(match)) {
    if (body[k] !== v) return false
  }
  return true
}

/**
 * Defines an advanced multi-queue and content-based queue router.
 *
 * Routes incoming batches/messages by queue name patterns or message body predicates, with
 * automated Dead Letter Queue fallbacks.
 *
 * @example
 *   ;```ts
 *   export default defineQueueRouter({
 *     // 1. By exact queue name or wildcard pattern
 *     orders: ordersConsumer,
 *     "emails-*": emailsConsumer,
 *
 *     // 2. Content-based rules
 *     routes: [
 *       { match: (msg) => msg.body?.event === "checkout.completed", handler: checkoutHandler },
 *       { match: { type: "payment" }, handler: paymentHandler },
 *     ],
 *
 *     // 3. Catch-all fallback
 *     default: defaultHandler,
 *     deadLetterQueue: "UNROUTED_DLQ",
 *   })
 *   ```
 */
export function defineQueueRouter<T = any>(routerOptions: QueueRouterOptions<T>): QueueConsumer<T> {
  const routerFn = async function (
    batch: QueueMessageBatch<T>,
    env?: any,
    ctx?: any,
  ): Promise<void> {
    if (!batch || !Array.isArray(batch.messages)) return

    if (env) {
      setCloudflareEnv(env)
    }

    const queueName = batch.queue || ""

    // 1. Check exact or wildcard queue-name handler
    for (const [key, handler] of Object.entries(routerOptions)) {
      if (key === "routes" || key === "default" || key === "deadLetterQueue") continue
      if (typeof handler === "function" && matchesPattern(queueName, key)) {
        await handler(batch, env, ctx)
        return
      }
    }

    // 2. Content-based routing rules
    const routes = routerOptions.routes || []
    if (routes.length > 0) {
      const unhandled: QueueMessage<T>[] = []

      for (const msg of batch.messages) {
        let matched = false
        for (const rule of routes) {
          const isMatch =
            typeof rule.match === "function"
              ? rule.match(msg)
              : matchesPredicate(msg.body, rule.match)

          if (isMatch) {
            matched = true
            const fakeBatch: QueueMessageBatch<T> = {
              queue: batch.queue,
              messages: [msg],
              ackAll: () => msg.ack(),
              retryAll: (opts) => msg.retry(opts),
            }
            if (typeof (rule.handler as any).__isQueueConsumer === "boolean") {
              await (rule.handler as any)(fakeBatch, env, ctx)
            } else {
              const fakeContext: QueueConsumerContext = {
                queue: batch.queue,
                env,
                executionContext: ctx,
                waitUntil: (p) => ctx?.waitUntil?.(p),
                ack: () => msg.ack(),
                retry: (opts) => msg.retry(opts),
                reject: async (r) => {
                  if (routerOptions.deadLetterQueue) {
                    const dlq = useQueue(routerOptions.deadLetterQueue)
                    await dlq.send({
                      originalId: msg.id,
                      queue: batch.queue,
                      body: msg.body,
                      attempts: msg.attempts,
                      reason: r || "Content-route rejection",
                      failedAt: Date.now(),
                    })
                  }
                  msg.ack()
                },
                sendToDeadLetter: async (target, r) => {
                  const targetDlq = target || routerOptions.deadLetterQueue
                  if (targetDlq) {
                    const dlq = useQueue(targetDlq)
                    await dlq.send({
                      originalId: msg.id,
                      queue: batch.queue,
                      body: msg.body,
                      attempts: msg.attempts,
                      reason: r || "DLQ routing",
                      failedAt: Date.now(),
                    })
                  }
                },
              }
              await rule.handler(msg, fakeContext)
              msg.ack()
            }
            break
          }
        }

        if (!matched) {
          unhandled.push(msg)
        }
      }

      if (unhandled.length === 0) return

      // Process unhandled messages with default or DLQ
      if (typeof routerOptions.default === "function") {
        const unhandledBatch: QueueMessageBatch<T> = {
          queue: batch.queue,
          messages: unhandled,
          ackAll: () => unhandled.forEach((m) => m.ack()),
          retryAll: (opts) => unhandled.forEach((m) => m.retry(opts)),
        }
        await routerOptions.default(unhandledBatch, env, ctx)
        return
      }

      if (routerOptions.deadLetterQueue) {
        const dlq = useQueue(routerOptions.deadLetterQueue)
        await dlq.sendBatch(
          unhandled.map((m) => ({
            body: {
              originalId: m.id,
              queue: batch.queue,
              body: m.body,
              attempts: m.attempts,
              reason: "No matching route found in queue router",
              failedAt: Date.now(),
            },
          })),
        )
        unhandled.forEach((m) => m.ack())
        return
      }

      // Default: auto-ack unhandled to avoid infinite redelivery
      unhandled.forEach((m) => m.ack())
      return
    }

    // 3. Fallback handler
    if (typeof routerOptions.default === "function") {
      await routerOptions.default(batch, env, ctx)
      return
    }

    // 4. Global DLQ fallback
    if (routerOptions.deadLetterQueue) {
      const dlq = useQueue(routerOptions.deadLetterQueue)
      await dlq.sendBatch(
        batch.messages.map((m) => ({
          body: {
            originalId: m.id,
            queue: batch.queue,
            body: m.body,
            attempts: m.attempts,
            reason: `No consumer configured for queue "${queueName}"`,
            failedAt: Date.now(),
          },
        })),
      )
      batch.ackAll()
      return
    }

    batch.ackAll()
  } as QueueConsumer<T>

  routerFn.__isQueueConsumer = true
  routerFn.options = { queue: "*" }

  return routerFn
}

// ── Replay Dead-Letter Queue ────────────────────────────────────────────────────

export interface ReplayDeadLetterOptions<T = any> {
  /** The source DLQ queue binding or name */
  dlq: string
  /** The target queue binding or name to replay messages to */
  target: string
  /** If invoked inside a DLQ queue handler, the batch messages to redeliver */
  messages?: readonly QueueMessage<T>[] | QueueMessage<T>[]
  /** Optional filter predicate */
  filter?: (payload: DeadLetterPayload<T> | T) => boolean
  /** Optional transformation on the body before redelivery */
  transform?: (payload: DeadLetterPayload<T> | T) => any
  /** Delay in seconds for redelivery */
  delaySeconds?: number
  /** Acknowledge skipped messages so they are not endlessly redelivered from DLQ */
  ackSkipped?: boolean
}

/**
 * Replays dead-letter messages back to the primary or target queue.
 *
 * @example
 *   ;```ts
 *   const result = await replayDeadLetterQueue({
 *     dlq: "ORDERS_DLQ",
 *     target: "ORDERS",
 *     messages: dlqBatch.messages,
 *     filter: (msg) => msg.attempts < 5,
 *   })
 *   ```
 */
export async function replayDeadLetterQueue<T = any>(
  options: ReplayDeadLetterOptions<T>,
): Promise<{ replayed: number; skipped: number; failed: number }> {
  let replayed = 0
  let skipped = 0
  let failed = 0

  const targetQueue = useQueue(options.target)

  if (options.messages && Array.isArray(options.messages)) {
    for (const msg of options.messages) {
      try {
        const payload = msg.body as any
        if (options.filter && !options.filter(payload)) {
          if (options.ackSkipped) {
            msg.ack()
          }
          skipped++
          continue
        }

        // If the payload is wrapped in DeadLetterPayload format, unwrap original body
        let bodyToResend =
          payload && typeof payload === "object" && "originalId" in payload && "body" in payload
            ? payload.body
            : payload

        if (typeof options.transform === "function") {
          bodyToResend = options.transform(bodyToResend)
        }

        await targetQueue.send(bodyToResend, {
          delaySeconds: options.delaySeconds,
        })

        msg.ack()
        replayed++
      } catch (err) {
        failed++
        console.error(`[flare:queue:replay] Failed replaying message ${msg.id}:`, err)
      }
    }
  }

  return { replayed, skipped, failed }
}
