import { addNitroPlugin, hasNuxtModule } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"
import { resolve } from "pathe"

import { createWranglerConfig, generateDevWranglerConfig } from "../dev/wrangler"
import type { FlareOptions, CacheOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"
import { formatDlxCommand } from "../utils/pkg"
import { findScheduledTasks } from "../utils/tasks"
import { resolvePkgDir } from "./aliases"

export async function setupNitro(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // Register Cloudflare environment capture plugin for both dev and prod
  addNitroPlugin(resolver.resolve("./runtime/server/plugins/env"))

  // 3. Configure Nitro for Cloudflare
  nuxt.hook("nitro:config", async (nitroConfig: any) => {
    // Forward transitive dependencies aliases to Nitro server bundler so user projects
    // do not need drizzle-orm, drizzle-seed, or nuxt-auth-utils in their own package.json
    try {
      nitroConfig.alias = nitroConfig.alias || {}
      if (nuxt.options.alias["nuxtflare/server"]) {
        nitroConfig.alias["nuxtflare/server"] = nuxt.options.alias["nuxtflare/server"]
        nitroConfig.alias["#flare/server"] = nuxt.options.alias["nuxtflare/server"]
      }
      try {
        const drizzleDir = resolvePkgDir("drizzle-orm", nuxt.options.rootDir)
        nitroConfig.alias["drizzle-orm"] = drizzleDir
        nitroConfig.alias["drizzle-orm/"] = `${drizzleDir}/`
      } catch {}
      try {
        const drizzleKitDir = resolvePkgDir("drizzle-kit", nuxt.options.rootDir)
        nitroConfig.alias["drizzle-kit"] = drizzleKitDir
        nitroConfig.alias["drizzle-kit/"] = `${drizzleKitDir}/`
      } catch {}
      try {
        const drizzleSeedDir = resolvePkgDir("drizzle-seed", nuxt.options.rootDir)
        nitroConfig.alias["drizzle-seed"] = drizzleSeedDir
        nitroConfig.alias["drizzle-seed/"] = `${drizzleSeedDir}/`
      } catch {}
      try {
        const wranglerDir = resolvePkgDir("wrangler")
        nitroConfig.alias["wrangler"] = wranglerDir
        nitroConfig.alias["wrangler/"] = `${wranglerDir}/`
      } catch {}

      // Fate — aliased conditionally so the import always resolves from flare's deps
      if (options.fate) {
        try {
          const fateDir = resolvePkgDir("@nkzw/fate")
          nitroConfig.alias["@nkzw/fate"] = fateDir
          nitroConfig.alias["@nkzw/fate/"] = `${fateDir}/`
          nitroConfig.alias["@nkzw/fate/server"] = resolve(fateDir, "server.js")
        } catch {}
        try {
          const vueFateDir = resolvePkgDir("vue-fate")
          nitroConfig.alias["vue-fate"] = vueFateDir
          nitroConfig.alias["vue-fate/"] = `${vueFateDir}/`
        } catch {}
      }
    } catch {}

    // Only set cloudflare-module preset in production build.
    // In dev mode, flare's dev-proxy plugin uses wrangler.getPlatformProxy()
    // so users do not need a separate miniflare dev dependency.
    if (!nuxt.options.dev) {
      if (!nitroConfig.preset || nitroConfig.preset === "node-server") {
        nitroConfig.preset = "cloudflare-module"
      }
    }

    // Auto-discover defineScheduledTask files in server/tasks/ and server/cron/
    const discoveredTasks = findScheduledTasks(
      nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }],
    )

    if (options.cron || discoveredTasks.length > 0) {
      nitroConfig.experimental = nitroConfig.experimental || {}
      nitroConfig.experimental.tasks = true
    }

    if (discoveredTasks.length > 0) {
      nitroConfig.tasks = nitroConfig.tasks || {}
      nitroConfig.scheduledTasks = nitroConfig.scheduledTasks || {}
      nitroConfig.cloudflare = nitroConfig.cloudflare || {}
      nitroConfig.cloudflare.wrangler = nitroConfig.cloudflare.wrangler || {}
      nitroConfig.cloudflare.wrangler.triggers = nitroConfig.cloudflare.wrangler.triggers || {}
      const existingCrons = nitroConfig.cloudflare.wrangler.triggers.crons || []

      for (const task of discoveredTasks) {
        const taskId = task.name
        nitroConfig.tasks[taskId] = {
          handler: task.importPath,
          description: task.description || `Scheduled task: ${taskId}`,
        }
        if (task.cron) {
          nitroConfig.scheduledTasks[task.cron] = [
            ...(nitroConfig.scheduledTasks[task.cron] || []),
            taskId,
          ]
          if (!existingCrons.includes(task.cron)) {
            existingCrons.push(task.cron)
          }
        }
      }
      nitroConfig.cloudflare.wrangler.triggers.crons = existingCrons
    }

    if (options.cron) {
      nitroConfig.experimental = nitroConfig.experimental || {}
      nitroConfig.experimental.tasks = true

      // If cron is a map, forward it to nitro.scheduledTasks (single source of truth)
      if (typeof options.cron === "object") {
        nitroConfig.scheduledTasks = nitroConfig.scheduledTasks || {}
        for (const [schedule, tasks] of Object.entries(options.cron as Record<string, string[]>)) {
          nitroConfig.scheduledTasks[schedule] = [
            ...(nitroConfig.scheduledTasks[schedule] || []),
            ...tasks,
          ]
        }
      }
    }

    nitroConfig.framework = nitroConfig.framework || {}
    nitroConfig.framework.previewCommand = await formatDlxCommand("nuxt", ["preview"], {
      cwd: nuxt.options.rootDir,
    })
    nitroConfig.framework.deployCommand = await formatDlxCommand("nf", ["deploy"], {
      cwd: nuxt.options.rootDir,
    })

    nitroConfig.rollupConfig = nitroConfig.rollupConfig || {}
    if (nitroConfig.rollupConfig.external == null) {
      nitroConfig.rollupConfig.external = []
    }
    if (Array.isArray(nitroConfig.rollupConfig.external)) {
      if (!nitroConfig.rollupConfig.external.includes("wrangler")) {
        nitroConfig.rollupConfig.external.push("wrangler")
      }
      if (!nitroConfig.rollupConfig.external.includes("@cloudflare/puppeteer")) {
        nitroConfig.rollupConfig.external.push("@cloudflare/puppeteer")
      }
    }

    nitroConfig.alias = nitroConfig.alias || {}
    // Forward flare runtime aliases to Nitro
    nitroConfig.alias["nuxtflare/server"] =
      nuxt.options.alias["nuxtflare/server"] || resolver.resolve("./runtime/server")
    nitroConfig.alias["nuxtflare/runtime"] =
      nuxt.options.alias["nuxtflare/runtime"] || resolver.resolve("./runtime")
    const runtimeAliases = [
      "#flare/server",
      "#flare",
      "nuxtflare/auth",
      "#flare/auth",
      "nuxtflare/realtime",
      "#flare/realtime",
      "nuxtflare/realtime/server",
      "#flare/realtime/server",
      "nuxtflare/storage",
      "#flare/storage",
      "nuxtflare/storage/server",
      "#flare/storage/server",
      "nuxtflare/notifications",
      "#flare/notifications",
      "nuxtflare/vapid",
      "#flare/vapid",
      "nuxtflare/comments",
      "#flare/comments",
      "nuxtflare/comments/server",
      "#flare/comments/server",
    ]
    for (const k of runtimeAliases) {
      if (nuxt.options.alias[k]) {
        nitroConfig.alias[k] = nuxt.options.alias[k]
      }
    }
    const schemaAliases = [
      "#flare/auth/schema",
      "#flare/notifications/schema",
      "#flare/tenants/schema",
      "#flare/schema",
      "#flare/db/schema",
      "#flare/db/client",
      "#flare/db",
      "@schema",
      "#db",
      "#db/",
      "#flare/db/types",
      "#flare/db/zod",
      "@nuxthub/blob",
      "@nuxthub/core/blob",
    ]
    for (const k of schemaAliases) {
      if (nuxt.options.alias[k]) {
        nitroConfig.alias[k] = nuxt.options.alias[k]
      }
    }

    if (options.queue) {
      const queueConsumer = nuxt.options.alias["#flare/queue-consumer"]
      if (queueConsumer) {
        nitroConfig.alias = nitroConfig.alias || {}
        nitroConfig.alias["#flare/queue-consumer"] = queueConsumer
      }
    }

    const emailInboundHandler = nuxt.options.alias["#flare/email-inbound-handler"]
    if (emailInboundHandler) {
      nitroConfig.alias = nitroConfig.alias || {}
      nitroConfig.alias["#flare/email-inbound-handler"] = emailInboundHandler
    }

    // @nuxt/content v3 integration
    if (hasNuxtModule("@nuxt/content", nuxt)) {
      const dbBinding = resolveBindingName("db", undefined)
      nitroConfig.runtimeConfig = nitroConfig.runtimeConfig || {}
      nitroConfig.runtimeConfig.content = nitroConfig.runtimeConfig.content || {}
      nitroConfig.runtimeConfig.content.database = nitroConfig.runtimeConfig.content.database || {
        type: "d1",
        bindingName: dbBinding,
      }
    }

    if (options.cache) {
      const cacheConfig = (typeof options.cache === "object" ? options.cache : {}) as CacheOptions
      const cacheBinding = cacheConfig.binding || resolveBindingName("cache")
      const cacheBase = cacheConfig.base || "nitro:cache:"

      // In Nitro 3 (Nuxt 5), use `kv` driver for cache mount
      const cacheStorageConfig = {
        driver: nuxt.options.dev ? "fs-lite" : "cloudflare-kv-binding",
        ...(nuxt.options.dev
          ? { base: "./.data/cache" }
          : { binding: cacheBinding, base: cacheBase }),
      }
      if ("kv" in (nitroConfig as any) || !nitroConfig.storage) {
        ;(nitroConfig as any).kv = (nitroConfig as any).kv || {}
        ;(nitroConfig as any).kv.cache = cacheStorageConfig
      } else {
        nitroConfig.storage = nitroConfig.storage || {}
        nitroConfig.storage.cache = cacheStorageConfig
      }

      // Apply SWR (Stale-While-Revalidate) to cached routes and Nitro default options
      if (cacheConfig.swr !== false) {
        const rules = (nuxt.options.routeRules = nuxt.options.routeRules || {})
        for (const [, rule] of Object.entries(rules)) {
          if ((rule as any)?.cache && (rule as any).swr === undefined) {
            ;(rule as any).swr = true
          }
        }

        nitroConfig.runtimeConfig = nitroConfig.runtimeConfig || {}
        nitroConfig.runtimeConfig.nitro = nitroConfig.runtimeConfig.nitro || {}
        nitroConfig.runtimeConfig.nitro.defaultCacheOptions = {
          ...nitroConfig.runtimeConfig.nitro.defaultCacheOptions,
          swr: true,
        }
      }
    }

    // Unified Cloudflare Wrangler configuration
    // Uses the canonical createWranglerConfig to prevent drift between local dev and Nitro deployment.
    // Do NOT use defu() on wranglerConfig: wranglerConfig is already the canonical, deduplicated
    // configuration (merging root wrangler.json + options). If Nitro pre-populated
    // nitroConfig.cloudflare.wrangler, defu() would concatenate array bindings causing duplicates.
    const wranglerConfig = await createWranglerConfig(nuxt, options)

    nitroConfig.cloudflare = nitroConfig.cloudflare || {}
    nitroConfig.cloudflare.deployConfig = true
    nitroConfig.cloudflare.nodeCompat = true
    nitroConfig.cloudflare.wrangler = wranglerConfig

    const configPath = await generateDevWranglerConfig(nuxt, options)
    nitroConfig.cloudflare.dev = nitroConfig.cloudflare.dev || {}
    nitroConfig.cloudflare.dev.configPath = configPath
  })
}
