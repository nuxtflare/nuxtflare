import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type {
  NuxtFlareQueue,
  MessageSendRequest,
  Queue,
  QueueSendBatchOptions,
  QueueSendOptions,
} from "./types/queue"

export type * from "./types/queue"

export interface QueueConfigOptions<T = any> {
  /** Cloudflare Queue binding name in wrangler.json (e.g. "EMAILS_QUEUE") */
  binding?: string
  /** Cloudflare Queue resource name (e.g. "emails") */
  queue?: string
  /** Maximum number of messages delivered in a single batch (1-100, default 10) */
  maxBatchSize?: number
  /** Maximum seconds to wait before delivering a partial batch (0-60, default 5) */
  maxBatchTimeout?: number
  /** Maximum number of retries before moving to dead letter queue */
  maxRetries?: number
  /** Name of the dead letter queue for failed messages */
  deadLetterQueue?: string
  /** Maximum concurrent consumer invocations */
  maxConcurrency?: number
  /** Delay in seconds before retrying a failed message */
  retryDelay?: number
  /** Default delay in seconds before a produced message becomes visible */
  deliveryDelay?: number
  /** Phantom type marker for typed queue payloads */
  readonly __type?: T
}

/**
 * Define Cloudflare Queue binding & consumer settings in `flare/queues/<name>.ts`.
 *
 * @example
 *   ;```ts [flare/queues/emails.ts]
 *   export interface EmailMessage {
 *   to: string
 *   subject: string
 *   }
 *
 *   export default defineQueueConfig<EmailMessage>({
 *   maxBatchSize: 25,
 *   maxRetries: 5,
 *   deadLetterQueue: "emails-dlq",
 *   })
 *   ```
 */
export function defineQueueConfig<T = any>(
  opts: QueueConfigOptions<T> = {},
): QueueConfigOptions<T> {
  return opts
}

/**
 * Returns the raw Cloudflare Queue binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Queue binding name (defaults to 'QUEUE')
 * @param event Optional event context
 */
export function getQueueBinding<T = any>(bindingName?: string, event?: CFEvent): Queue<T> {
  const resolvedBinding = resolveRuntimeBinding("queue", bindingName, "QUEUE")
  const env = getCloudflareEnv(event)
  let binding = env[resolvedBinding]

  if (!binding && bindingName && !bindingName.endsWith("_QUEUE")) {
    const upperBinding = `${bindingName.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_QUEUE`
    binding = env[upperBinding]
  }

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Queue binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_QUEUE_BINDING environment variable.`,
    )
  }

  return binding as Queue<T>
}

/** Creates a typed Queue client for a specific binding and optional event. */
export function createQueue<T = any>(bindingName?: string, event?: CFEvent): NuxtFlareQueue<T> {
  const resolvedBinding = resolveRuntimeBinding("queue", bindingName, "QUEUE")

  const getQ = () => getQueueBinding<T>(resolvedBinding, event)

  return {
    send: (message: T, options?: QueueSendOptions): Promise<void> => {
      return getQ().send(message, options)
    },
    sendBatch: (
      messages: Iterable<MessageSendRequest<T>>,
      options?: QueueSendBatchOptions,
    ): Promise<void> => {
      return getQ().sendBatch(messages, options)
    },
    raw: (bName?: string): Queue<T> => {
      return getQueueBinding<T>(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare Queue client.
 *
 * @param bindingName Optional Cloudflare Queue binding name (defaults to 'QUEUE')
 * @param event Optional event context
 */
export const useQueue: <T = any>(bindingName?: string, event?: CFEvent) => NuxtFlareQueue<T> =
  createQueue

const _queueCallable = function <T = any>(name?: string): NuxtFlareQueue<T> {
  if (!name) return createQueue<T>()
  const registered = (globalThis as any).__flare_queue_clients__?.[name]
  if (registered) return registered
  return createQueue<T>(name)
}

/**
 * Auto-imported `queue` instance for direct Cloudflare Queue operations, or `queue("name")` for
 * secondary queues.
 */
export const queue: NuxtFlareQueue<any> & (<T = any>(name?: string) => NuxtFlareQueue<T>) =
  new Proxy(_queueCallable as any, {
    get(_target, prop) {
      if (prop === "raw") {
        return (bindingName?: string) => getQueueBinding(bindingName)
      }
      const instance = createQueue()
      const val = (instance as any)[prop]
      if (typeof val === "function") {
        return val.bind(instance)
      }
      return val
    },
    apply(_target, _thisArg, args: [string?]) {
      return _queueCallable(args[0])
    },
  })

/**
 * Dynamic proxy for accessing any named Cloudflare Queue (Void Cloud `void/queues` parity).
 *
 * Usage:
 *
 * ```ts
 * await queues.emails.send({ to: "user@example.com", subject: "Welcome" })
 * await queues["order-notifications"].sendBatch([ ... ])
 * ```
 */
export const queues: Record<string, NuxtFlareQueue<any>> = new Proxy(
  {} as Record<string, NuxtFlareQueue<any>>,
  {
    get(_target, prop: string) {
      if (typeof prop !== "string" || prop === "then") return undefined
      return createQueue(prop)
    },
  },
)

export {
  defineQueueConsumer,
  defineQueueHandler,
  defineQueue,
  defineQueueRouter,
  FatalQueueError,
  NonRetryableError,
  calculateRetryDelay,
  replayDeadLetterQueue,
} from "./server/utils/queue"
export type {
  QueueConsumer,
  QueueConsumerOptions,
  QueueConsumerContext,
  QueueMessageHandler,
  QueueBatchHandler,
  ReplayDeadLetterOptions,
} from "./server/utils/queue"
