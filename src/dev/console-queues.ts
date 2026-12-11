import type { Nuxt } from "@nuxt/schema"
import { relative } from "pathe"

import type { FlareOptions } from "../types"
import { findJobFiles } from "../utils/jobs"
import { discoverQueues, findQueueFiles } from "../utils/queue"
import { findScheduledTasks } from "../utils/tasks"
import { getConsoleDevEnv } from "./console-proxy"

interface DevQueueBinding {
  send(body: unknown, options?: { delaySeconds?: number }): Promise<void>
}

async function readRequestJson(event: any): Promise<Record<string, unknown>> {
  if (event?.req && typeof event.req.json === "function") {
    return (await event.req.json()) as Record<string, unknown>
  }
  if (event?.request && typeof event.request.json === "function") {
    return (await event.request.json()) as Record<string, unknown>
  }
  return {}
}

export async function handleConsoleQueuesRequest(
  event: any,
  nuxt: Nuxt,
  options: FlareOptions,
): Promise<Record<string, unknown>> {
  const method = String(
    event?.req?.method || event?.request?.method || event?.method || "GET",
  ).toUpperCase()
  const rootDir = nuxt.options.rootDir
  const layers = (nuxt.options as unknown as { _layers?: unknown[] })._layers || [
    { cwd: rootDir, config: nuxt.options },
  ]

  const discoveredQueues = discoverQueues(layers as any, options)
  const { env, error: envError } = await getConsoleDevEnv(nuxt, options)

  if (method === "POST") {
    const body = await readRequestJson(event)
    const action = String(body.action || "send")

    if (action === "send") {
      const binding = String(body.binding || discoveredQueues[0]?.binding || "QUEUE")
      const queueBinding = env[binding] as DevQueueBinding | undefined
      if (!queueBinding || typeof queueBinding.send !== "function") {
        return {
          ok: false,
          error: envError || `Queue binding "${binding}" is not active in dev proxy yet.`,
        }
      }

      let payload: unknown = body.payload
      if (typeof payload === "string") {
        const trimmed = payload.trim()
        if (trimmed) {
          try {
            payload = JSON.parse(trimmed)
          } catch {
            payload = trimmed
          }
        }
      }

      const delaySeconds = Number(body.delaySeconds || 0)
      try {
        await queueBinding.send(
          payload ?? { test: true, timestamp: Date.now() },
          delaySeconds > 0 ? { delaySeconds } : undefined,
        )
        return { ok: true, binding }
      } catch (err: unknown) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to send message to queue",
        }
      }
    }

    return { ok: false, error: `Unknown action: ${action}` }
  }

  const queues = discoveredQueues.map((q) => {
    const active = typeof (env[q.binding] as DevQueueBinding | undefined)?.send === "function"
    return {
      name: q.name,
      binding: q.binding,
      queueName: q.queueName,
      isPrimary: q.isPrimary,
      maxBatchSize: q.maxBatchSize ?? null,
      maxBatchTimeout: q.maxBatchTimeout ?? null,
      maxRetries: q.maxRetries ?? null,
      deadLetterQueue: q.deadLetterQueue ?? null,
      maxConcurrency: q.maxConcurrency ?? null,
      retryDelay: q.retryDelay ?? null,
      deliveryDelay: q.deliveryDelay ?? null,
      filePath: q.filePath ? relative(rootDir, q.filePath).replace(/\\/g, "/") : null,
      active,
    }
  })

  // Also include default QUEUE binding if options.queue is true and no file-based primary exists
  if (options.queue && !queues.some((q) => q.binding === "QUEUE")) {
    queues.unshift({
      name: "default",
      binding: "QUEUE",
      queueName: typeof options.queue === "string" ? options.queue : "default",
      isPrimary: true,
      maxBatchSize: null,
      maxBatchTimeout: null,
      maxRetries: null,
      deadLetterQueue: null,
      maxConcurrency: null,
      retryDelay: null,
      deliveryDelay: null,
      filePath: null,
      active: typeof (env.QUEUE as DevQueueBinding | undefined)?.send === "function",
    })
  }

  const consumers = findQueueFiles(layers as any).map((filePath) => ({
    name:
      filePath
        .split(/[/\\]/)
        .pop()
        ?.replace(/\.(ts|js|mjs)$/, "") || "default",
    filePath: relative(rootDir, filePath).replace(/\\/g, "/"),
  }))

  const jobsDir =
    typeof options.jobs === "object" && options.jobs.dir ? options.jobs.dir : "server/jobs"
  const jobs = findJobFiles(layers as any, jobsDir).map((j) => ({
    name: j.name,
    filePath: relative(rootDir, j.file).replace(/\\/g, "/"),
  }))

  const crons = findScheduledTasks(layers as any).map((t) => ({
    cron: t.cron || "* * * * *",
    name: t.name,
    description: t.description || null,
    filePath: relative(rootDir, t.file).replace(/\\/g, "/"),
  }))

  return {
    queues,
    consumers,
    jobs,
    crons,
    proxyError: envError || null,
  }
}
