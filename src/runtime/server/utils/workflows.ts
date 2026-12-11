import { getCloudflareEnv } from "../../bindings"
import type { CFEvent } from "../../types/index"
import type {
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowStep,
  WorkflowStepConfig,
  WorkflowClient,
  WorkflowInstanceStatus,
} from "../../types/workflows"

export type {
  WorkflowDefinition,
  WorkflowEvent,
  WorkflowStep,
  WorkflowStepConfig,
  WorkflowClient,
  WorkflowInstanceInfo,
  WorkflowInstanceStatus,
  WorkflowStepRetryConfig,
  WorkflowBackoff,
} from "../../types/workflows"

// ── Registry & In-Memory Store ──────────────────────────────────────────────────

const workflowRegistry = new Map<string, WorkflowDefinition<any, any>>()

interface StoredInstance<TOutput = any> {
  id: string
  workflowName: string
  status: WorkflowInstanceStatus
  output?: TOutput
  error?: string
  createdAt: Date
  params?: any
  stepStates: Map<string, { status: "complete" | "errored"; value?: any; error?: any }>
}

const instanceStore = new Map<string, StoredInstance>()

// Flag to allow instantaneous completion of sleep steps during tests
let fastForwardSleep = false

export function setWorkflowFastForward(enabled: boolean): void {
  fastForwardSleep = enabled
}

// ── Duration Parser ─────────────────────────────────────────────────────────────

/**
 * Parses human-readable duration strings into milliseconds.
 *
 * Supported formats:
 *
 * - `"500ms"`
 * - `"5s"`, `"5 sec"`, `"5 seconds"`
 * - `"2m"`, `"2 min"`, `"2 minutes"`
 * - `"1h"`, `"1 hr"`, `"1 hours"`
 * - `"3d"`, `"3 days"`
 * - Number (treated as milliseconds)
 */
export function parseDuration(duration: string | number): number {
  if (typeof duration === "number") {
    return Math.max(0, duration)
  }

  if (typeof duration !== "string" || !duration.trim()) {
    return 0
  }

  const str = duration.trim().toLowerCase()

  // Match pattern: "<number> <unit>" or "<number><unit>"
  const match = str.match(/^([\d.]+)\s*([a-z]+)$/)
  if (!match) {
    const num = Number(str)
    return isNaN(num) ? 0 : Math.max(0, num)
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
      return Math.round(val)
  }
}

// ── Step Engine ─────────────────────────────────────────────────────────────────

export interface StepEngineOptions {
  instance: StoredInstance
  fastForward?: boolean
}

/**
 * Creates a durable `WorkflowStep` execution engine. Records step executions and caches values to
 * support replay semantics.
 */
export function createStepEngine(options: StepEngineOptions): WorkflowStep {
  const { instance } = options
  const isFastForward = options.fastForward ?? fastForwardSleep

  const step: WorkflowStep = {
    async do<T>(
      name: string,
      configOrCallback: WorkflowStepConfig | (() => Promise<T> | T),
      maybeCallback?: () => Promise<T> | T,
    ): Promise<T> {
      let config: WorkflowStepConfig = {}
      let callback: () => Promise<T> | T

      if (typeof configOrCallback === "function") {
        callback = configOrCallback
      } else {
        config = configOrCallback || {}
        callback = maybeCallback!
      }

      // Check if step was already completed in durable history (replay cache)
      const existing = instance.stepStates.get(name)
      if (existing && existing.status === "complete") {
        return existing.value as T
      }

      const retryConfig = config.retries || {}
      const maxRetries = retryConfig.limit ?? 1
      const initialDelay = parseDuration(retryConfig.delay ?? 1000)
      const backoff = retryConfig.backoff ?? "exponential"
      const timeoutMs = config.timeout ? parseDuration(config.timeout) : 0

      let lastError: any

      for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
          let promise = Promise.resolve(callback())

          if (timeoutMs > 0) {
            promise = Promise.race([
              promise,
              new Promise<never>((_, reject) =>
                setTimeout(
                  () =>
                    reject(
                      new Error(`[flare:workflows] Step "${name}" timed out after ${timeoutMs}ms`),
                    ),
                  timeoutMs,
                ),
              ),
            ])
          }

          const result = await promise

          // Save completed step state
          instance.stepStates.set(name, {
            status: "complete",
            value: result,
          })

          return result
        } catch (err: any) {
          lastError = err

          if (attempt < maxRetries) {
            let delayMs = initialDelay
            if (backoff === "linear") {
              delayMs = initialDelay * attempt
            } else if (backoff === "exponential") {
              delayMs = initialDelay * 2 ** (attempt - 1)
            }

            if (!isFastForward && delayMs > 0) {
              await new Promise((resolve) => setTimeout(resolve, delayMs))
            }
          }
        }
      }

      // All retries failed
      instance.stepStates.set(name, {
        status: "errored",
        error: lastError,
      })

      throw lastError
    },

    async sleep(name: string, duration: string | number): Promise<void> {
      const ms = parseDuration(duration)

      // Replay check
      const existing = instance.stepStates.get(name)
      if (existing && existing.status === "complete") {
        return
      }

      instance.status = "waiting"

      if (!isFastForward && ms > 0) {
        await new Promise((resolve) => setTimeout(resolve, ms))
      }

      instance.status = "running"
      instance.stepStates.set(name, { status: "complete" })
    },

    async sleepUntil(name: string, until: Date | number): Promise<void> {
      const target = until instanceof Date ? until.getTime() : until
      const ms = Math.max(0, target - Date.now())

      await step.sleep(name, ms)
    },
  }

  return step
}

// ── Workflow Definition Helper ──────────────────────────────────────────────────

/**
 * Defines a durable Cloudflare Workflow with step replay, sleep, and automatic retries.
 *
 * @example
 *   ;```ts [server/workflows/onboarding.ts]
 *   export default defineWorkflow({
 *   name: "onboarding",
 *   async run(event, step) {
 *   const user = await step.do("create-user", async () => {
 *   return await createUser(event.payload.email)
 *   })
 *
 *   await step.sleep("wait-for-email", "1 day")
 *
 *   await step.do("send-survey", {
 *   retries: { limit: 3, delay: "5 seconds", backoff: "exponential" }
 *   }, async () => {
 *   await sendSurveyEmail(user.id)
 *   })
 *   }
 *   })
 *   ```
 */
export function defineWorkflow<TParams = any, TOutput = any>(
  defOrRun:
    | WorkflowDefinition<TParams, TOutput>
    | ((event: WorkflowEvent<TParams>, step: WorkflowStep) => Promise<TOutput> | TOutput),
): WorkflowDefinition<TParams, TOutput> {
  const definition: WorkflowDefinition<TParams, TOutput> =
    typeof defOrRun === "function" ? { run: defOrRun } : defOrRun

  if (definition.name) {
    workflowRegistry.set(definition.name, definition)
  }

  return definition
}

// ── Native Cloudflare Binding Resolution ────────────────────────────────────────

/** Returns the raw Cloudflare Workflow binding from the active environment. */
export function getWorkflowBinding(bindingName: string, event?: CFEvent): any {
  let env: Record<string, any> = {}
  try {
    env = getCloudflareEnv(event)
  } catch {
    // In node/test environment without Cloudflare bindings
  }

  const direct = env[bindingName]
  if (direct) return direct

  // Check uppercase or normalized variants: "onboarding" -> "WORKFLOW_ONBOARDING" or "ONBOARDING"
  const upper = bindingName.toUpperCase()
  const prefixed = `WORKFLOW_${upper}`

  return env[upper] || env[prefixed] || undefined
}

// ── Workflow Client Factory (`useWorkflow`) ─────────────────────────────────────

/**
 * Resolves a typed `WorkflowClient` to trigger, query, pause, resume, or restart a workflow.
 *
 * @example
 *   ;```ts
 *   const onboarding = useWorkflow("onboarding")
 *
 *   // Trigger an instance
 *   const instance = await onboarding.create({
 *     id: "user-123-welcome",
 *     params: { email: "user@example.com" },
 *   })
 *
 *   // Check status
 *   const status = await onboarding.status(instance.id)
 *   ```
 *
 * @param name Workflow name or Cloudflare binding name
 * @param event Optional CFEvent context
 */
export function useWorkflow<TParams = any, TOutput = any>(
  name: string,
  event?: CFEvent,
): WorkflowClient<TParams, TOutput> {
  return createWorkflowClient<TParams, TOutput>(name, event)
}

/** Creates a `WorkflowClient` for a workflow name or binding. */
export function createWorkflowClient<TParams = any, TOutput = any>(
  name: string,
  event?: CFEvent,
): WorkflowClient<TParams, TOutput> {
  const nativeBinding = getWorkflowBinding(name, event)

  // 1. Native Cloudflare Workflows Binding
  if (nativeBinding && typeof nativeBinding.create === "function") {
    return {
      async create(options) {
        const instance = await nativeBinding.create(options)
        const status = await instance.status()
        return {
          id: instance.id,
          status: status.status || "queued",
          output: status.output,
          error: status.error,
        }
      },
      async status(instanceId) {
        const instance = await nativeBinding.get(instanceId)
        if (!instance) {
          throw new Error(`[flare:workflows] Workflow instance "${instanceId}" not found.`)
        }
        const st = await instance.status()
        return {
          id: instanceId,
          status: st.status || "unknown",
          output: st.output,
          error: st.error,
        }
      },
      async pause(instanceId) {
        const instance = await nativeBinding.get(instanceId)
        if (instance?.pause) await instance.pause()
      },
      async resume(instanceId) {
        const instance = await nativeBinding.get(instanceId)
        if (instance?.resume) await instance.resume()
      },
      async restart(instanceId) {
        const instance = await nativeBinding.get(instanceId)
        if (instance?.restart) await instance.restart()
      },
      async terminate(instanceId) {
        const instance = await nativeBinding.get(instanceId)
        if (instance?.terminate) await instance.terminate()
      },
    }
  }

  // 2. Local / In-Memory Step Engine (Zero-Config Fallback & Test Parity)
  const executeLocalWorkflow = async (
    instance: StoredInstance,
    def: WorkflowDefinition<any, any>,
  ) => {
    instance.status = "running"
    const stepEngine = createStepEngine({ instance })

    const wfEvent: WorkflowEvent<TParams> = {
      instanceId: instance.id,
      payload: instance.params,
      timestamp: instance.createdAt,
    }

    try {
      const output = await def.run(wfEvent, stepEngine)
      instance.status = "complete"
      instance.output = output
    } catch (err: any) {
      instance.status = "errored"
      instance.error = err?.message || String(err)
    }
  }

  return {
    async create(options) {
      const id = options?.id || `wf_${crypto.randomUUID()}`
      const def = workflowRegistry.get(name)

      const instance: StoredInstance = {
        id,
        workflowName: name,
        status: "queued",
        createdAt: new Date(),
        params: options?.params,
        stepStates: new Map(),
      }

      instanceStore.set(id, instance)

      if (def) {
        // Kick off execution asynchronously (background run)
        executeLocalWorkflow(instance, def)
      }

      return {
        id,
        status: instance.status,
        createdAt: instance.createdAt,
      }
    },

    async status(instanceId) {
      const instance = instanceStore.get(instanceId)
      if (!instance) {
        throw new Error(`[flare:workflows] Workflow instance "${instanceId}" was not found.`)
      }
      return {
        id: instance.id,
        status: instance.status,
        output: instance.output,
        error: instance.error,
        createdAt: instance.createdAt,
      }
    },

    async pause(instanceId) {
      const instance = instanceStore.get(instanceId)
      if (
        instance &&
        (instance.status === "running" ||
          instance.status === "queued" ||
          instance.status === "waiting")
      ) {
        instance.status = "paused"
      }
    },

    async resume(instanceId) {
      const instance = instanceStore.get(instanceId)
      if (instance && instance.status === "paused") {
        instance.status = "running"
      }
    },

    async restart(instanceId) {
      const instance = instanceStore.get(instanceId)
      if (!instance) {
        throw new Error(`[flare:workflows] Workflow instance "${instanceId}" was not found.`)
      }
      instance.stepStates.clear()
      instance.error = undefined
      instance.output = undefined
      const def = workflowRegistry.get(name)
      if (def) {
        executeLocalWorkflow(instance, def)
      }
    },

    async terminate(instanceId) {
      const instance = instanceStore.get(instanceId)
      if (instance) {
        instance.status = "terminated"
      }
    },
  }
}

/** Clear all stored workflow instances and registry definitions (for test teardown). */
export function clearWorkflowRegistry(): void {
  workflowRegistry.clear()
  instanceStore.clear()
  fastForwardSleep = false
}
