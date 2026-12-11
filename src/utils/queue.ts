import { existsSync, readdirSync, statSync } from "node:fs"

import { resolve } from "pathe"

import { resolveBindingName } from "./bindings"
import type { LayerLike } from "./drizzle.js"
import { extractStaticNumberProp, extractStaticStringProp } from "./static-prop"

export interface DiscoveredQueue {
  name: string
  isPrimary: boolean
  binding: string
  queueName: string
  filePath?: string
  maxBatchSize?: number
  maxBatchTimeout?: number
  maxRetries?: number
  deadLetterQueue?: string
  maxConcurrency?: number
  retryDelay?: number
  deliveryDelay?: number
}

function toUpperEnvKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "_")
}

/**
 * Discovers file-based queue binding definitions in `flare/queues/*.ts`.
 *
 * - `flare/queues/index.ts` or `flare/queues/default.ts` → primary binding (`QUEUE`)
 * - `flare/queues/<name>.ts` → secondary binding (`<NAME>_QUEUE`)
 */
export function discoverQueues(layers: readonly LayerLike[], options?: any): DiscoveredQueue[] {
  const queues = new Map<string, DiscoveredQueue>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const queuesDir = resolve(baseDir, "flare/queues")
      if (!existsSync(queuesDir) || !statSync(queuesDir).isDirectory()) continue

      let entries: string[] = []
      try {
        entries = readdirSync(queuesDir)
      } catch {
        continue
      }

      for (const file of entries) {
        if ((!file.endsWith(".ts") && !file.endsWith(".js")) || file.endsWith(".d.ts")) continue
        const filePath = resolve(queuesDir, file)
        if (!statSync(filePath).isFile()) continue

        const baseName = file.replace(/\.(ts|js)$/, "")
        const isPrimary = baseName === "index" || baseName === "default"
        const key = isPrimary ? "default" : baseName.toLowerCase()

        if (queues.has(key)) continue

        const maxBatchSize = extractStaticNumberProp(filePath, "maxBatchSize")
        const maxBatchTimeout = extractStaticNumberProp(filePath, "maxBatchTimeout")
        const maxRetries = extractStaticNumberProp(filePath, "maxRetries")
        const deadLetterQueue = extractStaticStringProp(filePath, "deadLetterQueue")
        const maxConcurrency = extractStaticNumberProp(filePath, "maxConcurrency")
        const retryDelay = extractStaticNumberProp(filePath, "retryDelay")
        const deliveryDelay = extractStaticNumberProp(filePath, "deliveryDelay")

        if (isPrimary) {
          const binding =
            extractStaticStringProp(filePath, "binding") || resolveBindingName("queue")
          const queueName =
            extractStaticStringProp(filePath, "queue") ||
            process.env.FLARE_QUEUE_NAME ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`

          queues.set("default", {
            name: "default",
            isPrimary: true,
            binding,
            queueName,
            filePath,
            maxBatchSize,
            maxBatchTimeout,
            maxRetries,
            deadLetterQueue,
            maxConcurrency,
            retryDelay,
            deliveryDelay,
          })
        } else {
          const upper = toUpperEnvKey(baseName)
          const binding =
            extractStaticStringProp(filePath, "binding") ||
            process.env[`QUEUE_${upper}_BINDING`] ||
            `${upper}_QUEUE`
          const queueName =
            extractStaticStringProp(filePath, "queue") ||
            process.env[`QUEUE_${upper}_NAME`] ||
            baseName.toLowerCase()

          queues.set(key, {
            name: baseName,
            isPrimary: false,
            binding,
            queueName,
            filePath,
            maxBatchSize,
            maxBatchTimeout,
            maxRetries,
            deadLetterQueue,
            maxConcurrency,
            retryDelay,
            deliveryDelay,
          })
        }
      }
    }
  }

  // Merge options.queue (string[] or Record)
  const queueOpt = options?.queue
  if (Array.isArray(queueOpt)) {
    for (const item of queueOpt) {
      if (!item || typeof item !== "string") continue
      const isPrimary = item === "default"
      const key = item.toLowerCase()
      if (!queues.has(key)) {
        if (isPrimary) {
          const binding = resolveBindingName("queue")
          const queueName =
            process.env.FLARE_QUEUE_NAME ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          queues.set("default", { name: "default", isPrimary: true, binding, queueName })
        } else {
          const upper = toUpperEnvKey(item)
          const binding = process.env[`QUEUE_${upper}_BINDING`] || `${upper}_QUEUE`
          const queueName = process.env[`QUEUE_${upper}_NAME`] || item.toLowerCase()
          queues.set(key, { name: item, isPrimary: false, binding, queueName })
        }
      }
    }
  } else if (queueOpt && typeof queueOpt === "object") {
    for (const [name, cfg] of Object.entries(queueOpt)) {
      if (!cfg) continue
      const conf = typeof cfg === "object" ? (cfg as Record<string, any>) : {}
      const isPrimary = name === "default"
      const key = name.toLowerCase()
      const existing = queues.get(key)
      if (existing) {
        if (conf.binding) existing.binding = conf.binding
        if (conf.queue) existing.queueName = conf.queue
        if (conf.maxBatchSize !== undefined) existing.maxBatchSize = conf.maxBatchSize
        if (conf.maxBatchTimeout !== undefined) existing.maxBatchTimeout = conf.maxBatchTimeout
        if (conf.maxRetries !== undefined) existing.maxRetries = conf.maxRetries
        if (conf.deadLetterQueue) existing.deadLetterQueue = conf.deadLetterQueue
        if (conf.maxConcurrency !== undefined) existing.maxConcurrency = conf.maxConcurrency
        if (conf.retryDelay !== undefined) existing.retryDelay = conf.retryDelay
        if (conf.deliveryDelay !== undefined) existing.deliveryDelay = conf.deliveryDelay
      } else if (isPrimary) {
        const binding = conf.binding || resolveBindingName("queue")
        const queueName =
          conf.queue ||
          process.env.FLARE_QUEUE_NAME ||
          `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
        queues.set("default", {
          name: "default",
          isPrimary: true,
          binding,
          queueName,
          maxBatchSize: conf.maxBatchSize,
          maxBatchTimeout: conf.maxBatchTimeout,
          maxRetries: conf.maxRetries,
          deadLetterQueue: conf.deadLetterQueue,
          maxConcurrency: conf.maxConcurrency,
          retryDelay: conf.retryDelay,
          deliveryDelay: conf.deliveryDelay,
        })
      } else {
        const upper = toUpperEnvKey(name)
        const binding = conf.binding || process.env[`QUEUE_${upper}_BINDING`] || `${upper}_QUEUE`
        const queueName = conf.queue || process.env[`QUEUE_${upper}_NAME`] || name.toLowerCase()
        queues.set(key, {
          name,
          isPrimary: false,
          binding,
          queueName,
          maxBatchSize: conf.maxBatchSize,
          maxBatchTimeout: conf.maxBatchTimeout,
          maxRetries: conf.maxRetries,
          deadLetterQueue: conf.deadLetterQueue,
          maxConcurrency: conf.maxConcurrency,
          retryDelay: conf.retryDelay,
          deliveryDelay: conf.deliveryDelay,
        })
      }
    }
  }

  return Array.from(queues.values())
}

/**
 * Searches across all Nuxt layers for queue consumer handler files:
 *
 * - Server/queue.ts
 * - Server/queue/index.ts
 * - Server/queues/*.ts
 */
export function findQueueFiles(layers: readonly LayerLike[]): string[] {
  const queueFiles = new Set<string>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      // 1. server/queue.ts
      const queueFile = resolve(baseDir, "server/queue.ts")
      if (existsSync(queueFile)) {
        queueFiles.add(queueFile)
      }

      // 2. server/queue/index.ts
      const queueIndexFile = resolve(baseDir, "server/queue/index.ts")
      if (existsSync(queueIndexFile)) {
        queueFiles.add(queueIndexFile)
      }

      // 3. server/queues/*.ts
      const queuesDir = resolve(baseDir, "server/queues")
      if (existsSync(queuesDir)) {
        try {
          const files = readdirSync(queuesDir)
          for (const file of files) {
            if (
              (file.endsWith(".ts") || file.endsWith(".js") || file.endsWith(".mjs")) &&
              !file.endsWith(".d.ts")
            ) {
              queueFiles.add(resolve(queuesDir, file))
            }
          }
        } catch {}
      }
    }
  }

  return Array.from(queueFiles)
}
