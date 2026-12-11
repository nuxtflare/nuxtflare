import { addServerImports, addImports, addServerHandler } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, MultitenantOptions } from "../types"

export async function setupMultitenant(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // ══════════════════════════════════════════════════════════════════════════
  // 25. Multi-Tenancy & Custom Domains Layer (Tier 2 Solution)
  // ══════════════════════════════════════════════════════════════════════════
  if (options.multitenant) {
    const multitenantConfig = (
      typeof options.multitenant === "object" ? options.multitenant : {}
    ) as MultitenantOptions
    const tenantsPath = multitenantConfig.path || "/api/tenants"

    const rc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    rc.flare = rc.flare || {}
    rc.flare.multitenant = {
      enabled: true,
      rootDomains: multitenantConfig.rootDomains || [],
      customDomains: multitenantConfig.customDomains !== false,
      provider: multitenantConfig.provider || "cloudflare",
      zoneId:
        multitenantConfig.zoneId || process.env.CLOUDFLARE_ZONE_ID || process.env.CF_ZONE_ID || "",
      apiToken:
        multitenantConfig.apiToken ||
        process.env.CLOUDFLARE_API_TOKEN ||
        process.env.CF_API_TOKEN ||
        "",
      cnameTarget: multitenantConfig.cnameTarget || "cname.nuxtflare.dev",
      reservedSlugs: multitenantConfig.reservedSlugs || [],
      headerName: multitenantConfig.headerName || "x-tenant-id",
      path: tenantsPath,
      kvBinding: multitenantConfig.kvBinding || "KV",
    }

    // Edge Multi-Tenancy Middleware
    addServerHandler({
      handler: resolver.resolve("./runtime/server/middleware/tenancy"),
      middleware: true,
      route: "/**",
    })

    // Client-side composables
    addImports([
      {
        name: "useTenant",
        from: resolver.resolve("./runtime/app/composables/tenant"),
      },
    ])

    // Server auto-imports
    addServerImports([
      { name: "resolveTenant", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "getTenant", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "useTenant", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "setTenant", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "getTenantById", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "getTenantBySlug", from: resolver.resolve("./runtime/server/utils/tenant") },
      { name: "saveTenant", from: resolver.resolve("./runtime/server/utils/tenant") },
      {
        name: "getTenantByOrganization",
        from: resolver.resolve("./runtime/server/utils/tenant"),
      },
      { name: "registerCustomDomain", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "verifyCustomDomain", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "deleteCustomDomain", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "getCustomDomain", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "listTenantDomains", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "getDomainCache", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "setDomainCache", from: resolver.resolve("./runtime/server/utils/domains") },
      { name: "removeDomainCache", from: resolver.resolve("./runtime/server/utils/domains") },
    ])
  }
}
