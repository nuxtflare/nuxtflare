export interface JobsOptions {
  /**
   * Cloudflare Queue binding name override.
   *
   * @default "QUEUE"
   */
  binding?: string

  /**
   * Directory where background jobs are located.
   *
   * @default "server/jobs"
   */
  dir?: string

  /**
   * Maximum retry attempts for failed jobs.
   *
   * @default 3
   */
  maxRetries?: number

  /**
   * Maximum batch size delivered to consumer.
   *
   * @default 10
   */
  maxBatchSize?: number

  /**
   * Maximum batch timeout in seconds before delivering.
   *
   * @default 5
   */
  maxBatchTimeout?: number
}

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
  /** Override queue binding */
  binding?: string
  /** Max retries before dead-letter */
  maxRetries?: number
}

export interface JobDefinition<T = any> {
  name: string
  handler: JobHandler<T>
  options?: JobDefinitionOptions
}
