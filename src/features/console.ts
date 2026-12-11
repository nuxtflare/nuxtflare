import {
  addDevServerHandler,
  addImports,
  addPlugin,
  addRouteMiddleware,
  addServerHandler,
  addServerImports,
  extendPages,
} from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import { handleConsoleBlobRequest } from "../dev/console-blob"
import { handleConsoleDbRequest } from "../dev/console-db"
import { handleConsoleKvRequest } from "../dev/console-kv"
import { buildConsoleOverview } from "../dev/console-overview"
import { resetConsoleDevEnv } from "../dev/console-proxy"
import { handleConsoleQueuesRequest } from "../dev/console-queues"
import { handleConsoleSecretsRequest } from "../dev/console-secrets"
import type { FlareOptions } from "../types"
import type { ConsoleOptions } from "../types/console"

function isLoopbackIp(ip?: string | null): boolean {
  if (!ip) return true
  const normalized = ip.trim().toLowerCase()
  return (
    normalized === "127.0.0.1" ||
    normalized === "::1" ||
    normalized === "::ffff:127.0.0.1" ||
    normalized === "localhost"
  )
}

function isLocalConsoleRequest(event: any): boolean {
  if (process.env.FLARE_CONSOLE_ALLOW_REMOTE === "1") return true
  const forwardedFor =
    event?.req?.headers?.get?.("x-forwarded-for") ||
    event?.request?.headers?.get?.("x-forwarded-for") ||
    event?.node?.req?.headers?.["x-forwarded-for"]
  if (forwardedFor) {
    const firstIp = String(forwardedFor).split(",")[0]
    if (!isLoopbackIp(firstIp)) return false
  }
  const remoteAddress =
    event?.node?.req?.socket?.remoteAddress || event?.context?.clientAddress || ""
  if (remoteAddress && !isLoopbackIp(String(remoteAddress))) {
    return false
  }
  return true
}

function withLocalConsoleGuard(
  handler: (event: any) => Promise<Response | Record<string, unknown>>,
): (event: any) => Promise<Response | Record<string, unknown>> {
  return async (event: any) => {
    if (!isLocalConsoleRequest(event)) {
      if (event?.res) event.res.statusCode = 403
      if (event?.node?.res) event.node.res.statusCode = 403
      return {
        ok: false,
        error:
          "NuxtFlare Dev Console API is restricted to localhost requests. Set FLARE_CONSOLE_ALLOW_REMOTE=1 to allow remote access.",
      }
    }
    return handler(event)
  }
}

function normalizeConsolePrefix(prefix?: string): string {
  const raw = (prefix || "/console").trim()
  if (!raw || raw === "/") return "/console"
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`
  return withLeading.replace(/\/+$/, "")
}

export async function setupConsole(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // Always auto-import console composables so pages/components can reference them safely
  addImports([
    {
      name: "useConsole",
      from: resolver.resolve("./runtime/app/composables/console"),
    },
    {
      name: "useConsoleNav",
      from: resolver.resolve("./runtime/app/composables/console"),
    },
    {
      name: "defineConsolePage",
      from: resolver.resolve("./runtime/app/composables/console"),
    },
  ])

  addServerImports([
    {
      name: "requireConsoleAccess",
      from: resolver.resolve("./runtime/server/utils/console"),
    },
    {
      name: "requireConsolePermission",
      from: resolver.resolve("./runtime/server/utils/console"),
    },
    {
      name: "hasConsoleAccess",
      from: resolver.resolve("./runtime/server/utils/console"),
    },
  ])

  const rawConsole = options.console
  const consoleConfig: ConsoleOptions =
    typeof rawConsole === "object" && rawConsole !== null ? rawConsole : {}
  const enabled = Boolean(rawConsole) && consoleConfig.enabled !== false

  const runtimeConfig = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
    string,
    any
  >
  const publicConfig = (runtimeConfig.public = runtimeConfig.public || {}) as Record<string, any>
  publicConfig.flare = publicConfig.flare || {}

  if (!enabled) {
    publicConfig.flare.console = { enabled: false }
    return
  }

  if (!options.auth) {
    logger.warn(
      "[flare] `console` is enabled without `auth`. Enable `auth: true` to enforce RBAC on /console routes.",
    )
  }

  const prefix = normalizeConsolePrefix(consoleConfig.prefix)

  publicConfig.flare.console = {
    enabled: true,
    prefix,
    title: consoleConfig.title || "Console",
    loginPath: consoleConfig.loginPath || "/login",
    unauthorizedPath: consoleConfig.unauthorizedPath || "/unauthorized",
    nav: consoleConfig.nav || [],
    features: {
      comments: Boolean(options.comments),
      blob: Boolean(options.blob || options.r2),
      auth: Boolean(options.auth),
    },
  }

  addRouteMiddleware({
    name: "flare-console",
    path: resolver.resolve("./runtime/app/middleware/console.global"),
    global: true,
  })

  if (nuxt.options.dev) {
    extendPages((pages) => {
      pages.push(
        {
          name: "flare-dev-console",
          path: "/_flare/console",
          file: resolver.resolve("./runtime/app/pages/console/index.vue"),
        },
        {
          name: "flare-dev-console-kv",
          path: "/_flare/console/kv",
          file: resolver.resolve("./runtime/app/pages/console/kv.vue"),
        },
        {
          name: "flare-dev-console-blob",
          path: "/_flare/console/blob",
          file: resolver.resolve("./runtime/app/pages/console/blob.vue"),
        },
        {
          name: "flare-dev-console-databases",
          path: "/_flare/console/databases",
          file: resolver.resolve("./runtime/app/pages/console/databases.vue"),
        },
        {
          name: "flare-dev-console-secrets",
          path: "/_flare/console/secrets",
          file: resolver.resolve("./runtime/app/pages/console/secrets.vue"),
        },
        {
          name: "flare-dev-console-email",
          path: "/_flare/console/email",
          file: resolver.resolve("./runtime/app/pages/console/email.vue"),
        },
        {
          name: "flare-dev-console-queues",
          path: "/_flare/console/queues",
          file: resolver.resolve("./runtime/app/pages/console/queues.vue"),
        },
      )
    })

    addPlugin({
      src: resolver.resolve("./runtime/app/plugins/console-shortcut.client"),
      mode: "client",
    })

    nuxt.hook("builder:watch", (_event, path) => {
      if (
        path.includes("nuxt.config") ||
        path.endsWith(".env") ||
        path.endsWith(".dev.vars") ||
        path.includes("wrangler.")
      ) {
        resetConsoleDevEnv()
      }
    })

    addDevServerHandler({
      route: "/__flare/api/console/overview",
      handler: withLocalConsoleGuard(
        async () =>
          (await buildConsoleOverview(nuxt, options)) as unknown as Record<string, unknown>,
      ),
    })

    addDevServerHandler({
      route: "/__flare/api/console/kv",
      handler: withLocalConsoleGuard(async (event) => handleConsoleKvRequest(event, nuxt, options)),
    })

    addDevServerHandler({
      route: "/__flare/api/console/blob",
      handler: withLocalConsoleGuard(async (event) =>
        handleConsoleBlobRequest(event, nuxt, options),
      ),
    })

    addDevServerHandler({
      route: "/__flare/api/console/databases",
      handler: withLocalConsoleGuard(async (event) => handleConsoleDbRequest(event, nuxt, options)),
    })

    addDevServerHandler({
      route: "/__flare/api/console/secrets",
      handler: withLocalConsoleGuard(async (event) =>
        handleConsoleSecretsRequest(event, nuxt, options),
      ),
    })

    addDevServerHandler({
      route: "/__flare/api/console/queues",
      handler: withLocalConsoleGuard(async (event) =>
        handleConsoleQueuesRequest(event, nuxt, options),
      ),
    })

    addServerHandler({
      route: "/__flare/api/console/email",
      handler: resolver.resolve("./runtime/server/handlers/console-email"),
    })
  }
}
