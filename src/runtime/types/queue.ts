export type QueueContentType = "json" | "text" | "bytes" | "v8"

export interface QueueSendOptions {
  /** Content type of the message body (default: 'json') */
  contentType?: QueueContentType
  /** Delay delivery of this message in seconds (default: 0) */
  delaySeconds?: number
}

export interface MessageSendRequest<T = unknown> {
  /** The message payload */
  body: T
  /** Content type of the message body */
  contentType?: QueueContentType
  /** Delay delivery of this message in seconds */
  delaySeconds?: number
}

export interface QueueSendBatchOptions {
  /** Delay delivery of all messages in this batch in seconds */
  delaySeconds?: number
}

export interface QueueMessage<T = unknown> {
  /** Unique ID of the message */
  readonly id: string
  /** Timestamp when the message was initially published */
  readonly timestamp: Date
  /** The message payload */
  readonly body: T
  /** Number of times delivery has been attempted */
  readonly attempts: number
  /** Acknowledge successful processing of this message */
  ack(): void
  /** Mark message as failed and retry delivery after optional delay */
  retry(options?: { delaySeconds?: number }): void
}

export interface QueueMessageBatch<T = unknown> {
  /** Name of the queue that produced this batch */
  readonly queue: string
  /** Array of messages contained in this batch */
  readonly messages: readonly QueueMessage<T>[]
  /** Acknowledge all messages in the batch at once */
  ackAll(): void
  /** Retry all messages in the batch at once */
  retryAll(options?: { delaySeconds?: number }): void
}

export interface Queue<T = unknown> {
  /**
   * Send a single message to the queue.
   *
   * @param message The message payload
   * @param options Optional content type or delay settings
   */
  send(message: T, options?: QueueSendOptions): Promise<void>

  /**
   * Send a batch of messages to the queue in a single network request.
   *
   * @param messages Iterable of message requests
   * @param options Optional batch delay settings
   */
  sendBatch(
    messages: Iterable<MessageSendRequest<T>>,
    options?: QueueSendBatchOptions,
  ): Promise<void>
}

export interface NuxtFlareQueue<T = unknown> extends Queue<T> {
  /** Access the raw underlying Cloudflare Queue binding */
  raw(bindingName?: string): Queue<T>
}

/** Standard dead-letter queue payload metadata. */
export interface DeadLetterPayload<T = unknown> {
  originalId: string
  queue: string
  body: T
  attempts: number
  reason: string
  errorName?: string
  stack?: string
  failedAt: number
  metadata?: Record<string, unknown>
}

export type QueueRetryBackoffStrategy =
  | "fixed"
  | "linear"
  | "exponential"
  | ((attempt: number, error?: Error) => number)

export interface QueueRetryBackoffConfig {
  strategy?: "fixed" | "linear" | "exponential"
  initialDelay?: number
  maxDelay?: number
  factor?: number
  jitter?: boolean
}

export interface QueueRoutingRule<T = unknown> {
  /** Condition to match against message body or metadata */
  match: ((message: QueueMessage<T>) => boolean) | Record<string, unknown>
  /** Destination queue handler or consumer */
  handler: (message: QueueMessage<T>, context: unknown) => Promise<void> | void
}

export interface QueueRouterOptions<T = unknown> {
  /** Content-based or predicate routing rules */
  routes?: QueueRoutingRule<T>[]
  /** Default fallback consumer when no route matches */
  default?: (batch: QueueMessageBatch<T>, env?: unknown, ctx?: unknown) => Promise<void> | void
  /** Global Dead Letter Queue for unrouted or fatal messages */
  deadLetterQueue?: string
  /** Named queue pattern mapping (e.g. `{ "orders": ordersConsumer, "audit-*": auditConsumer }`) */
  [queuePattern: string]: unknown
}
