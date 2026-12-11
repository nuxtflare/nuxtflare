import { addImports, addPlugin } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, NuxtFlareSiteConfig } from "../types"

export async function setupSite(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<NuxtFlareSiteConfig> {
  const rawSite = (options.site || (options as any).seo || {}) as NuxtFlareSiteConfig
  const siteConfig: NuxtFlareSiteConfig = typeof rawSite === "object" ? { ...rawSite } : {}

  if (!siteConfig.name) {
    siteConfig.name = options.name || (nuxt.options as any).site?.name || undefined
  }

  if (siteConfig.name || siteConfig.url || siteConfig.description) {
    const siteRc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    siteRc.public = siteRc.public || {}
    siteRc.public.flare = siteRc.public.flare || {}
    siteRc.public.flare.site = siteConfig

    // Add SEO Nuxt Plugin (injects useHead, useSeoMeta, canonical URLs, WebSite Schema.org)
    addPlugin(resolver.resolve("./runtime/app/plugins/seo"))

    // Add Composables
    addImports([
      { name: "useSiteConfig", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "useCanonicalUrl", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "defineBreadcrumbs", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "defineSeo", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "defineArticleSchema", from: resolver.resolve("./runtime/app/composables/site") },
      {
        name: "defineOrganizationSchema",
        from: resolver.resolve("./runtime/app/composables/site"),
      },
      { name: "defineProductSchema", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "defineFaqSchema", from: resolver.resolve("./runtime/app/composables/site") },
      { name: "defineOgImage", from: resolver.resolve("./runtime/app/composables/site") },
    ])
  }

  return siteConfig
}
