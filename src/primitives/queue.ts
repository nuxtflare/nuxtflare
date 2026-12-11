import { addTemplate, addNitroPlugin, addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, JobsOptions } from "../types"
import { resolveBindingName, setDefaultBinding } from "../utils/bindings"
import { findJobFiles } from "../utils/jobs"
import { discoverQueues, findQueueFiles } from "../utils/queue"

export async function setupQueue(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const discoveredQueues = discoverQueues(layers, options)
  const isQueueEnabled = !!(options.queue || discoveredQueues.length > 0)

  if (isQueueEnabled) {
    const primaryQueue = discoveredQueues.find((q) => q.isPrimary)
    setDefaultBinding(nuxt, "queue", primaryQueue?.binding || resolveBindingName("queue"))

    const getQueueFiles = () =>
      findQueueFiles(nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }])

    const getJobFiles = () =>
      findJobFiles(
        nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
        typeof options.jobs === "object" && options.jobs.dir ? options.jobs.dir : "server/jobs",
      )

    const jobsConfig = (typeof options.jobs === "object" ? options.jobs : {}) as JobsOptions
    const maxRetries = jobsConfig.maxRetries ?? 3

    const template = addTemplate({
      filename: "flare/queue-consumer.ts",
      write: true,
      getContents: () => {
        const queueFiles = getQueueFiles()
        const jobFiles = options.jobs ? getJobFiles() : []
        const hasMailQueue = !!(
          options.mail &&
          typeof options.mail === "object" &&
          options.mail.queue
        )

        if (queueFiles.length === 0 && jobFiles.length === 0 && !hasMailQueue) {
          return "const queueHandler = null;\nexport default queueHandler;\n"
        }

        if (jobFiles.length > 0 || hasMailQueue) {
          const mailUtilPath = resolver.resolve("./runtime/server/utils/mail").replace(/\\/g, "/")
          const jobImports = jobFiles
            .map(
              (job, idx) => `import * as job_${idx} from "${job.importPath.replace(/\\/g, "/")}";`,
            )
            .join("\n")
          const jobMapEntries = [
            ...jobFiles.map((job, idx) => `  "${job.name}": job_${idx},`),
            hasMailQueue
              ? `  "__flare_mail": { name: "__flare_mail", handler: async (data: any) => { const { deliverMailDirect } = await import("${mailUtilPath}"); await deliverMailDirect(data); } },`
              : "",
          ]
            .filter(Boolean)
            .join("\n")

          const customQueueImport =
            queueFiles.length > 0
              ? `import customQueueHandler from "${queueFiles[0]!.replace(/\\/g, "/").replace(/\.ts$/, "")}";`
              : "const customQueueHandler = null;"

          const jobsUtilPath = resolver.resolve("./runtime/server/utils/jobs").replace(/\\/g, "/")

          return `${jobImports}\n${customQueueImport}\nimport { runJobsBatch } from "${jobsUtilPath}";\n\nconst jobModules: Record<string, any> = {\n${jobMapEntries}\n};\n\nexport default async function (batch: any, env?: any, ctx?: any) {\n  await runJobsBatch(batch, jobModules, {\n    customQueueHandler,\n    maxRetries: ${maxRetries},\n    env,\n    ctx,\n  });\n}\n`
        }

        if (queueFiles.length === 1) {
          const importPath = queueFiles[0]!.replace(/\\/g, "/").replace(/\.ts$/, "")
          return `import queueHandler from "${importPath}";\nexport default async function (batch: any, env?: any, ctx?: any) {\n  const handler = (queueHandler as any)?.default || queueHandler;\n  if (typeof handler === "function") {\n    await handler(batch, env, ctx);\n  }\n};\n`
        }

        const queueImports = queueFiles
          .map(
            (file, idx) =>
              `import * as q_${idx} from "${file.replace(/\\/g, "/").replace(/\.ts$/, "")}";`,
          )
          .join("\n")
        const queueEntries = queueFiles
          .map((file, idx) => {
            const baseName = file.split(/[\\/]/).pop()?.replace(/\.ts$/, "") || ""
            return `  "${baseName}": q_${idx}.default || q_${idx},`
          })
          .join("\n")
        return `${queueImports}\n\nconst queueModules: Record<string, any> = {\n${queueEntries}\n};\n\nexport default async function (batch: any, env?: any, ctx?: any) {\n  const qName = batch?.queue;\n  const handler = (qName && queueModules[qName]) || Object.values(queueModules)[0];\n  if (typeof handler === "function") {\n    await handler(batch, env, ctx);\n  }\n};\n`
      },
    })

    nuxt.options.alias["#flare/queue-consumer"] = template.dst
    addNitroPlugin(resolver.resolve("./runtime/server/plugins/queue"))
  }

  // 11. Cloudflare Queues & Background Jobs Auto-Imports
  if (isQueueEnabled || options.jobs) {
    const queueRuntime = resolver.resolve("./runtime/queue")
    const secondaryQueues = discoveredQueues.filter((q) => !q.isPrimary)
    let queueImportFrom = queueRuntime
    const extraQueueImports: Array<{ name: string; from: string; as: string }> = []

    if (secondaryQueues.length > 0) {
      const clientsTmpl = addTemplate({
        filename: "flare/queues-clients.ts",
        write: true,
        getContents() {
          const lines = [
            `import { createQueue, queue as _baseQueue } from ${JSON.stringify(queueRuntime)}`,
            `import type { NuxtFlareQueue } from ${JSON.stringify(queueRuntime)}`,
            `const _queueClients: Record<string, NuxtFlareQueue<any>> = {}`,
          ]
          for (const q of secondaryQueues) {
            const camel = q.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
            const exportName = `queue${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
            lines.push(`export const ${exportName} = createQueue(${JSON.stringify(q.binding)})`)
            lines.push(`_queueClients[${JSON.stringify(q.name)}] = ${exportName}`)
          }
          lines.push(
            `(globalThis as any).__flare_queue_clients__ = { ...((globalThis as any).__flare_queue_clients__ || {}), ..._queueClients }`,
          )
          const namesUnion = secondaryQueues.map((q) => JSON.stringify(q.name)).join(" | ")
          lines.push(
            `export const queue = _baseQueue as typeof _baseQueue & (<T = any>(name: ${namesUnion}) => NuxtFlareQueue<T>)`,
          )
          return lines.join("\n") + "\n"
        },
      })

      queueImportFrom = clientsTmpl.dst
      for (const q of secondaryQueues) {
        const camel = q.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
        const exportName = `queue${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
        extraQueueImports.push({
          name: exportName,
          from: clientsTmpl.dst,
          as: exportName,
        })
      }

      addTemplate({
        filename: "flare.queues.d.ts",
        write: true,
        getContents() {
          const lines = [
            `// Auto-generated by flare — multi-queue typed producers`,
            `import type { NuxtFlareQueue } from ${JSON.stringify(queueRuntime)}`,
          ]
          for (const q of secondaryQueues) {
            const camel = q.name.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
            const exportName = `queue${camel.charAt(0).toUpperCase()}${camel.slice(1)}`
            lines.push(
              `export declare const ${exportName}: NuxtFlareQueue<any> // binding: ${q.binding}`,
            )
          }
          return lines.join("\n") + "\n"
        },
      })
    }

    addServerImports([
      {
        name: "queue",
        from: queueImportFrom,
      },
      {
        name: "queues",
        from: queueRuntime,
      },
      {
        name: "useQueue",
        from: queueRuntime,
      },
      {
        name: "createQueue",
        from: queueRuntime,
      },
      {
        name: "getQueueBinding",
        from: queueRuntime,
      },
      {
        name: "defineQueueConfig",
        from: queueRuntime,
      },
      {
        name: "defineQueue",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "defineQueueConsumer",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "defineQueueHandler",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "defineQueueRouter",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "FatalQueueError",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "NonRetryableError",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "replayDeadLetterQueue",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "calculateRetryDelay",
        from: resolver.resolve("./runtime/server/utils/queue"),
      },
      {
        name: "defineJob",
        from: resolver.resolve("./runtime/server/utils/jobs"),
      },
      {
        name: "dispatchJob",
        from: resolver.resolve("./runtime/server/utils/jobs"),
      },
      ...extraQueueImports,
    ])

    if (discoveredQueues.length > 0) {
      logger.info(
        `[flare] Queues: ${discoveredQueues.map((q) => `${q.binding}${q.isPrimary ? " (primary)" : ""}`).join(", ")}`,
      )
    }
  }
}
