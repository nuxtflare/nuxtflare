import { addServerImports, addServerHandler, addImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, AnalyticsOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupAnalytics(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.analytics) {
    process.env.FLARE_DEFAULT_ANALYTICS_BINDING = resolveBindingName("analytics")
  }

  // 12. Cloudflare Analytics Engine Auto-Imports
  if (options.analytics) {
    const analyticsRuntime = resolver.resolve("./runtime/analytics")
    addServerImports([
      {
        name: "analytics",
        from: analyticsRuntime,
      },
      {
        name: "useAnalytics",
        from: analyticsRuntime,
      },
      {
        name: "getAnalyticsBinding",
        from: analyticsRuntime,
      },
    ])
  }

  // ══════════════════════════════════════════════════════════════════════════
  // 24. Edge Analytics Dashboard Layer (Tier 2 Solution)
  // ══════════════════════════════════════════════════════════════════════════
  if (options.analytics) {
    const analyticsConfig = (
      typeof options.analytics === "object" ? options.analytics : {}
    ) as AnalyticsOptions
    const analyticsPath = analyticsConfig.path || "/api/analytics"
    const bindingName = analyticsConfig.binding || "ANALYTICS"
    const datasetName =
      analyticsConfig.dataset ||
      process.env.FLARE_ANALYTICS_DATASET ||
      `${bindingName.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-prod`

    const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    rc.flare = rc.flare || {}
    rc.flare.analytics = {
      enabled: true,
      binding: bindingName,
      dataset: datasetName,
      accountId:
        analyticsConfig.accountId ||
        process.env.CLOUDFLARE_ACCOUNT_ID ||
        process.env.CF_ACCOUNT_ID ||
        "",
      apiToken:
        analyticsConfig.apiToken ||
        process.env.CLOUDFLARE_API_TOKEN ||
        process.env.CF_API_TOKEN ||
        "",
      siteId: analyticsConfig.siteId || "",
      autoTrack: analyticsConfig.autoTrack !== false,
      path: analyticsPath,
    }

    // Auto-tracking middleware for non-API pageviews
    if (analyticsConfig.autoTrack !== false) {
      addServerHandler({
        handler: resolver.resolve("./runtime/server/middleware/tracker"),
        middleware: true,
        route: "/**",
      })
    }

    // Client-side composables
    addImports([
      {
        name: "useAnalytics",
        from: resolver.resolve("./runtime/app/composables/analytics"),
      },
    ])

    // Server auto-imports
    addServerImports([
      { name: "trackPageview", from: resolver.resolve("./runtime/server/utils/tracker") },
      { name: "trackEvent", from: resolver.resolve("./runtime/server/utils/tracker") },
      { name: "useTracker", from: resolver.resolve("./runtime/server/utils/tracker") },
      {
        name: "queryAnalytics",
        from: resolver.resolve("./runtime/server/utils/analytics-query"),
      },
    ])
  }
}
