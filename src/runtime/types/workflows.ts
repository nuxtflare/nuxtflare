/** TypeScript types for Cloudflare Workflows in NuxtFlare. */

export type WorkflowBackoff = "constant" | "linear" | "exponential"

export interface WorkflowStepRetryConfig {
  /** Maximum number of retry attempts (default: 3). */
  limit?: number
  /** Delay between retries, e.g. "5 seconds", "1 minute", or milliseconds. */
  delay?: string | number
  /** Backoff strategy between retries (default: "exponential"). */
  backoff?: WorkflowBackoff
}

export interface WorkflowStepConfig {
  /** Retry policy for this step when errors occur. */
  retries?: WorkflowStepRetryConfig
  /** Execution timeout for this step, e.g. "30 seconds" or milliseconds. */
  timeout?: string | number
}

export interface WorkflowStep {
  /**
   * Execute a durable step. The step's return value is saved to durable storage. If the workflow
   * restarts or replays, the cached result is returned without re-running the callback.
   */
  do<T>(name: string, callback: () => Promise<T> | T): Promise<T>
  do<T>(name: string, config: WorkflowStepConfig, callback: () => Promise<T> | T): Promise<T>

  /**
   * Puts the workflow to sleep for a specified duration without consuming CPU.
   *
   * @param name Name of the sleep step for observability and replay
   * @param duration Duration string ("5 seconds", "10 minutes", "2 hours", "3 days") or
   *   milliseconds
   */
  sleep(name: string, duration: string | number): Promise<void>

  /**
   * Puts the workflow to sleep until a specific target Date or Unix timestamp.
   *
   * @param name Name of the sleep step
   * @param until Target Date object or Unix timestamp in milliseconds
   */
  sleepUntil(name: string, until: Date | number): Promise<void>
}

export interface WorkflowEvent<T = unknown> {
  /** The payload passed when triggering the workflow via `workflow.create({ params })`. */
  payload: T
  /** Unique ID of this workflow execution instance. */
  instanceId: string
  /** Timestamp when this workflow instance was created. */
  timestamp: Date
}

export type WorkflowInstanceStatus =
  | "queued"
  | "running"
  | "paused"
  | "errored"
  | "terminated"
  | "complete"
  | "waiting"

export interface WorkflowInstanceInfo<TOutput = unknown> {
  /** Unique identifier of the workflow instance. */
  id: string
  /** Current execution status. */
  status: WorkflowInstanceStatus
  /** Result output if the workflow has completed. */
  output?: TOutput
  /** Error message if the workflow failed. */
  error?: string
  /** Timestamp when the instance was created. */
  createdAt?: Date
}

export interface WorkflowDefinition<TParams = unknown, TOutput = unknown> {
  /** Optional name of the workflow. Defaults to the filename. */
  name?: string
  /** The workflow implementation containing durable steps. */
  run(event: WorkflowEvent<TParams>, step: WorkflowStep): Promise<TOutput> | TOutput
}

export interface WorkflowClient<TParams = unknown, TOutput = unknown> {
  /** Trigger a new instance of this workflow. */
  create(options?: { id?: string; params?: TParams }): Promise<WorkflowInstanceInfo<TOutput>>
  /** Fetch the status, output, and error info for an instance. */
  status(instanceId: string): Promise<WorkflowInstanceInfo<TOutput>>
  /** Pause a running workflow instance. */
  pause(instanceId: string): Promise<void>
  /** Resume a paused workflow instance. */
  resume(instanceId: string): Promise<void>
  /** Restart an errored, complete, or terminated workflow instance. */
  restart(instanceId: string): Promise<void>
  /** Terminate a running workflow instance. */
  terminate(instanceId: string): Promise<void>
}

export interface WorkflowsOptions {
  /**
   * Directory where workflow definition files are located.
   *
   * @default "server/workflows"
   */
  dir?: string
  /**
   * Automatically generate Wrangler workflow configuration.
   *
   * @default true
   */
  autoRegister?: boolean
}
