import { defineNuxtModule, useLogger, createResolver, addComponent } from "@nuxt/kit"
import type { NuxtModule } from "@nuxt/schema"
import { defu } from "defu"
import { dirname, relative } from "pathe"

import { version } from "../package.json" with { type: "json" }
import type { ModuleOptions, FlareOptions } from "./types"
import { findAgentFiles } from "./utils/agents"
import { findBotFiles } from "./utils/bots"
import { findSchemaFiles } from "./utils/drizzle"
import { findDurableObjectFiles } from "./utils/durable-objects"
import { findEmailHandlerFiles } from "./utils/email-inbound"
import { findJobFiles } from "./utils/jobs"
import { buildNuxtFlareManifest } from "./utils/manifest"
import { findMcpFiles } from "./utils/mcp"
import { findQueueFiles } from "./utils/queue"
import { findScheduledTasks } from "./utils/tasks"
import { findToolFiles } from "./utils/tools"
import { findWorkflowFiles } from "./utils/workflows"

// Public re-exports
export * from "./types"
export {
  checkDrizzleVersion,
  discoverDatabases,
  findSchemaFiles,
  hasDatabaseSchema,
  resolveDatabaseTarget,
  scanSchemaExports,
} from "./utils/drizzle"
export { createWranglerConfig, generateDevWranglerConfig, resolveProjectName } from "./dev/wrangler"
export { findScheduledTasks } from "./utils/tasks"
export { findQueueFiles } from "./utils/queue"
export { findEmailHandlerFiles } from "./utils/email-inbound"
export { findJobFiles } from "./utils/jobs"
export { findAgentFiles } from "./utils/agents"
export { findToolFiles } from "./utils/tools"
export { findBotFiles } from "./utils/bots"
export { findMcpFiles } from "./utils/mcp"
export { findWorkflowFiles } from "./utils/workflows"
export { findDurableObjectFiles } from "./utils/durable-objects"

// Apps
import { setupComments } from "./apps/comments"
import { setupAliases } from "./core/aliases"
// Core Decomposed Setup
import { patchCrossDrivePaths } from "./core/cross-drive"
import { setupD1Migrate } from "./core/d1-migrate"
import { setupNitro } from "./core/nitro"
import { setupRuntimeConfig } from "./core/runtime-config"
import { setupSchema } from "./core/schema"
import { setupServerUtils } from "./core/server-utils"
import { setupWrangler } from "./core/wrangler"
import { setupAgents } from "./features/agents"
import { setupAuth } from "./features/auth"
import { setupBots } from "./features/bots"
import { setupConsole } from "./features/console"
// Features
import { setupFate } from "./features/fate"
import { setupMail } from "./features/mail"
import { setupMcp } from "./features/mcp"
import { setupMultitenant } from "./features/multitenant"
import { setupNotifications } from "./features/notifications"
import { setupPwa } from "./features/pwa"
import { setupRealtime } from "./features/realtime"
import { setupSite } from "./features/site"
import { setupStudio } from "./features/studio"
import { setupAI } from "./primitives/ai"
import { setupAnalytics } from "./primitives/analytics"
import { setupBlob } from "./primitives/blob"
import { setupBrowser } from "./primitives/browser"
import { setupCache } from "./primitives/cache"
// Primitives
import { setupD1 } from "./primitives/d1"
import { setupDO } from "./primitives/do"
import { setupEmail } from "./primitives/email"
import { setupHyperdrive } from "./primitives/hyperdrive"
import { setupImages } from "./primitives/images"
import { setupKV } from "./primitives/kv"
import { setupQueue } from "./primitives/queue"
import { setupRateLimit } from "./primitives/ratelimit"
import { setupSecretsStore } from "./primitives/secrets-store"
import { setupVectorize } from "./primitives/vectorize"
import { setupVersionMetadata } from "./primitives/version-metadata"
import { setupWorkflows } from "./primitives/workflows"
import { ensureEnabledFeatures } from "./utils/features"

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "nuxtflare",
    configKey: "flare",
    compatibility: {
      nuxt: ">=5.0.0-0",
    },
  },
  defaults: {
    workerName: "",
    site: {},
    remote: false,
    db: false,
    d1: false,
    blob: false,
    r2: false,
    kv: false,
    cache: false,
    ai: false,
    vectorize: false,
    queue: false,
    analytics: false,
    ratelimit: false,
    hyperdrive: false,
    browser: false,
    do: false,
    cron: false,
    email: false,
    auth: false,
    realtime: false,
    jobs: false,
    agents: false,
    mail: false,
    multitenant: false,
    notifications: false,
    notify: false,
    comments: false,
    console: false,
    fate: false,
    tablePrefix: false,
  },
  async setup(_options, nuxt) {
    const logger = useLogger("nuxtflare")
    const resolver = createResolver(import.meta.url)

    await patchCrossDrivePaths(nuxt)

    // Inject flare version into public runtimeConfig so consuming apps can display it
    nuxt.options.runtimeConfig.public = nuxt.options.runtimeConfig.public || {}
    ;(nuxt.options.runtimeConfig.public as any).flareVersion = version

    // Prevent MaxListenersExceededWarning when Vite HMR, Nitro, and Cloudflare proxies
    // register legitimate cleanup listeners on the dev HTTP server.
    if (nuxt.options.dev) {
      try {
        const { default: EventEmitter } = await import("node:events")
        if (EventEmitter.defaultMaxListeners < 30) {
          EventEmitter.defaultMaxListeners = 30
        }
      } catch {}

      ;(nuxt.hook as any)("listen", (server: any) => {
        if (server?.setMaxListeners) {
          server.setMaxListeners(Math.max(server.getMaxListeners?.() || 10, 30))
        }
      })
    }

    // Resolve module options
    const flareConfig = (nuxt.options as any).flare || {}
    const options = defu(flareConfig, _options) as FlareOptions

    const baseRuntimeConfig = (nuxt.options.runtimeConfig =
      nuxt.options.runtimeConfig || {}) as Record<string, any>
    baseRuntimeConfig.flare = baseRuntimeConfig.flare || {}
    baseRuntimeConfig.flare.tablePrefix = options.tablePrefix ?? options.prefix ?? false
    baseRuntimeConfig.flare.tables = options.tables || {}

    // Ensure Tailwind CSS v4 scans flare runtime app components/pages
    const contentDirs: string[] = []

    nuxt.hook("vite:extend", ({ config }) => {
      config.plugins ||= []
      config.plugins.unshift({
        name: "flare:tailwind-source",
        enforce: "pre",
        transform(code, id) {
          if (
            id.includes(".css") &&
            (code.includes('@import "tailwindcss"') || code.includes("@import 'tailwindcss'")) &&
            !code.includes("runtime/app")
          ) {
            const cleanId = id.split("?")[0].replace(/\\/g, "/")
            const cssDir = dirname(cleanId)
            const toRelativeSource = (targetDir: string) => {
              let rel = relative(cssDir, targetDir).replace(/\\/g, "/")
              if (!rel.startsWith(".")) {
                rel = "./" + rel
              }
              return `@source "${rel}";`
            }
            const runtimeAppDir = resolver.resolve("./runtime/app")
            const extraSources = [
              toRelativeSource(runtimeAppDir),
              ...contentDirs.map(toRelativeSource),
            ].join("\n")
            return `${code}\n${extraSources}\n`
          }
        },
      })
    })

    const layers = nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }]

    // ── File-system-based auto-discovery for edge primitives ──
    // 1. Database (db/)
    if (options.db !== false && !options.db && !options.d1) {
      if (findSchemaFiles(layers).length > 0) {
        options.db = true
      }
    }

    // 2. Cron & Scheduled Tasks (server/tasks/, server/cron/)
    if (options.cron !== false && !options.cron) {
      if (findScheduledTasks(layers).length > 0) {
        options.cron = true
      }
    }

    // 3. Queues (server/queues/)
    if (options.queue !== false && !options.queue) {
      if (findQueueFiles(layers).length > 0) {
        options.queue = true
      }
    }

    // 4. Inbound Email Handlers (server/email/)
    if (options.email !== false && !options.email) {
      if (findEmailHandlerFiles(layers).length > 0) {
        options.email = true
      }
    }

    // 5. Workflows (server/workflows/)
    if (options.workflows !== false && !options.workflows) {
      if (findWorkflowFiles(layers).length > 0) {
        options.workflows = true
      }
    }

    // 6. Durable Objects (server/do/)
    if (options.do !== false && !options.do) {
      if (findDurableObjectFiles(layers).length > 0) {
        options.do = true
      }
    }

    // 7. AI Agents (server/agents/ or server/tools/)
    if (options.agents !== false && !options.agents) {
      if (findAgentFiles(layers).length > 0 || findToolFiles(layers).length > 0) {
        options.agents = true
      }
    }

    // 8. Edge Bots & Webhooks (server/bots/ or server/bot/)
    if (options.bots !== false && !options.bots) {
      if (findBotFiles(layers).length > 0) {
        options.bots = true
      }
    }

    // 9. Background Jobs (server/jobs/)
    if (options.jobs !== false && !options.jobs) {
      if (findJobFiles(layers).length > 0) {
        options.jobs = true
      }
    }

    // 10. Model Context Protocol (server/mcp/, server/mcp.ts)
    if (options.mcp !== false && !options.mcp) {
      if (findMcpFiles(layers).length > 0) {
        options.mcp = true
      }
    }

    // Auto-enable edge primitives based on product features
    if (options.cache) {
      options.kv = true
    }

    if (options.realtime) {
      options.do = true
      options.kv = true
    }

    if (options.auth) {
      if (options.db !== false) options.db = options.db || true
      options.kv = true
    }

    if (options.jobs) {
      options.queue = true
    }

    if (options.ratelimit) {
      options.kv = true
    }

    if (options.agents) {
      options.do = true
      options.ai = true
      options.vectorize = true
      options.kv = true
    }

    if (options.mail) {
      options.email = true
      if (typeof options.mail === "object" && options.mail.queue) {
        options.queue = true
      }
    }

    if (options.multitenant) {
      options.kv = true
    }

    if (options.notifications || options.notify) {
      if (options.db !== false) options.db = true
      options.notifications = options.notifications || options.notify
    }

    if (options.comments) {
      if (options.db !== false) options.db = true
    }

    // Dev-only auto-install for missing pinned feature dependencies (before aliases so they resolve immediately)
    await ensureEnabledFeatures(options, nuxt, logger)

    // Register runtime aliases & vendor bundles
    await setupAliases(options, nuxt, resolver)

    // Built-in Components (Available even with zero services enabled)
    addComponent({
      name: "FlareWelcome",
      filePath: resolver.resolve("./runtime/app/components/FlareWelcome.vue"),
    })

    const hasAnyService = Boolean(
      options.auth ||
      options.blob ||
      options.db ||
      options.cache ||
      options.cron ||
      options.realtime ||
      options.jobs ||
      options.ratelimit ||
      options.agents ||
      options.bots ||
      options.mcp ||
      options.mail ||
      options.analytics ||
      options.multitenant ||
      options.kv ||
      options.email ||
      options.ai ||
      options.vectorize ||
      options.queue ||
      options.workflows ||
      options.hyperdrive ||
      options.browser ||
      options.do ||
      options.d1 ||
      options.r2 ||
      options.notifications ||
      options.notify ||
      options.comments ||
      options.site ||
      (options as any).seo,
    )
    if (!hasAnyService) {
      return
    }

    // ── Core Setup ──
    await setupWrangler(options, nuxt, resolver, logger)
    await setupSchema(options, nuxt, resolver, logger)
    await setupNitro(options, nuxt, resolver, logger)
    await setupD1Migrate(options, nuxt, resolver, logger)
    await setupServerUtils(options, nuxt, resolver)

    // ── Primitives ──
    await setupD1(options, nuxt, resolver, logger)
    await setupKV(options, nuxt, resolver, logger)
    await setupBlob(options, nuxt, resolver, logger)
    await setupCache(options, nuxt, resolver, logger)
    await setupAI(options, nuxt, resolver, logger)
    await setupVectorize(options, nuxt, resolver, logger)
    await setupQueue(options, nuxt, resolver, logger)
    await setupAnalytics(options, nuxt, resolver, logger)
    await setupRateLimit(options, nuxt, resolver, logger)
    await setupHyperdrive(options, nuxt, resolver, logger)
    await setupBrowser(options, nuxt, resolver, logger)
    await setupImages(options, nuxt, resolver, logger)
    await setupSecretsStore(options, nuxt, resolver, logger)
    await setupVersionMetadata(options, nuxt, resolver, logger)
    await setupEmail(options, nuxt, resolver, logger)
    await setupDO(options, nuxt, resolver, logger)
    await setupWorkflows(options, nuxt, resolver, logger)

    // ── Features ──
    await setupFate(options, nuxt, resolver, logger)
    await setupAuth(options, nuxt, resolver, logger)
    await setupRealtime(options, nuxt, resolver, logger)
    await setupAgents(options, nuxt, resolver, logger)
    await setupBots(options, nuxt, resolver, logger)
    await setupMcp(options, nuxt, resolver, logger)
    await setupStudio(options, nuxt, resolver, logger)
    await setupMail(options, nuxt, resolver, logger)
    await setupMultitenant(options, nuxt, resolver, logger)
    const siteConfig = await setupSite(options, nuxt, resolver, logger)
    await setupPwa(options, nuxt, resolver, logger, siteConfig)
    await setupNotifications(options, nuxt, resolver, logger)
    await setupConsole(options, nuxt, resolver, logger)

    // ── Apps ──
    await setupComments(options, nuxt, resolver, logger)

    // ── Runtime Config ──
    await setupRuntimeConfig(options, nuxt, resolver, logger)

    // ── NuxtFlare Cloud Runtime Manifest ──
    baseRuntimeConfig.flare.manifest = buildNuxtFlareManifest(options, version)
  },
})

export default module
