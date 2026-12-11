import { addServerImports, addServerHandler } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, AppRateLimitOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupRateLimit(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.ratelimit) {
    process.env.FLARE_DEFAULT_RATELIMIT_BINDING = resolveBindingName(
      "ratelimit",
      undefined,
      "RATE_LIMITER",
    )
  }

  // 13. Cloudflare Rate Limiting (Tier 1) & Edge Rate Limiting (Tier 2) Auto-Imports
  if (options.ratelimit) {
    const ratelimitRuntime = resolver.resolve("./runtime/ratelimit")
    addServerImports([
      {
        name: "rateLimit",
        from: ratelimitRuntime,
      },
      {
        name: "useRateLimit",
        from: ratelimitRuntime,
      },
      {
        name: "getRateLimitBinding",
        from: ratelimitRuntime,
      },
      {
        name: "checkRateLimit",
        from: ratelimitRuntime,
      },
      {
        name: "assertRateLimit",
        from: ratelimitRuntime,
      },
      {
        name: "getClientIp",
        from: ratelimitRuntime,
      },
      {
        name: "defineRateLimitedEventHandler",
        from: ratelimitRuntime,
      },
    ])
  }

  if (options.ratelimit) {
    const ratelimitConfig = (
      typeof options.ratelimit === "object" ? options.ratelimit : {}
    ) as AppRateLimitOptions
    const appRuntimeConfig = (nuxt.options.runtimeConfig =
      nuxt.options.runtimeConfig || {}) as Record<string, any>
    appRuntimeConfig.flare = appRuntimeConfig.flare || {}
    appRuntimeConfig.flare.ratelimit = {
      enabled: true,
      max: ratelimitConfig.max ?? 100,
      window: ratelimitConfig.window ?? "1m",
      ipWhitelist: ratelimitConfig.ipWhitelist ?? [],
      rules: ratelimitConfig.rules ?? {},
      backend: ratelimitConfig.backend ?? "auto",
      global: !ratelimitConfig.rules || Object.keys(ratelimitConfig.rules).length === 0,
    }

    // Register Edge Rate Limiting middleware
    addServerHandler({
      handler: resolver.resolve("./runtime/server/middleware/ratelimit"),
      middleware: true,
      route: "/**",
    })
  }
}
