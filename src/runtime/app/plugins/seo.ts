import { defineNuxtPlugin, useHead, useRoute, useRuntimeConfig, useSeoMeta } from "nuxt/app"
import { computed } from "vue"

import type { NuxtFlareSiteConfig } from "../../../types"

export default defineNuxtPlugin(() => {
  const runtimeConfig = useRuntimeConfig()
  const site = ((runtimeConfig.public as any)?.flare?.site || {}) as NuxtFlareSiteConfig

  if (!site || (!site.name && !site.url && !site.description)) {
    return
  }

  const siteName = site.name || "App"
  const separator = site.separator || "—"
  const rawTemplate = site.titleTemplate || `%s ${separator} %siteName`

  // 1. HTML attributes and dynamic Title Template
  useHead({
    htmlAttrs: {
      lang: site.defaultLocale || "en",
    },
    titleTemplate: (titleChunk?: string) => {
      if (!titleChunk) return siteName
      return rawTemplate.replace(/%s/g, titleChunk).replace(/%siteName/g, siteName)
    },
  })

  // 2. Default OpenGraph and base SEO metadata
  const baseSeo: Record<string, any> = {
    ogSiteName: siteName,
    ogLocale: site.defaultLocale || "en",
    ogType: "website",
  }

  if (site.name) {
    baseSeo.title = site.name
    baseSeo.ogTitle = site.name
  }
  if (site.description) {
    baseSeo.description = site.description
    baseSeo.ogDescription = site.description
  }
  if (site.image) {
    const imageUrl = site.image.startsWith("http")
      ? site.image
      : site.url
        ? `${site.url.replace(/\/$/, "")}/${site.image.replace(/^\//, "")}`
        : site.image
    baseSeo.ogImage = imageUrl
  } else if (site.ogImage && (site.ogImage === true || site.ogImage.enabled !== false)) {
    const ogCfg = typeof site.ogImage === "object" ? site.ogImage : {}
    const params = new URLSearchParams()
    if (site.name) params.set("title", site.name)
    if (site.description) params.set("description", site.description)
    if (ogCfg.theme) params.set("theme", ogCfg.theme)
    if (ogCfg.themeColor) params.set("themeColor", ogCfg.themeColor)
    const path = `/__flare/og?${params.toString()}`
    baseSeo.ogImage = site.url ? `${site.url.replace(/\/$/, "")}${path}` : path
    baseSeo.ogImageWidth = 1200
    baseSeo.ogImageHeight = 630
  }
  if (site.twitter) {
    baseSeo.twitterSite = site.twitter
    baseSeo.twitterCreator = site.twitter
  }

  // Handle robots noindex if configured
  if (typeof site.robots === "object" && site.robots.index === false) {
    baseSeo.robots = "noindex, nofollow"
  } else if (site.robots === false) {
    baseSeo.robots = "noindex, nofollow"
  }

  useSeoMeta(baseSeo)

  // 3. Dynamic Canonical URL and OpenGraph URL based on active route
  if (site.url) {
    const route = useRoute()
    const baseUrl = site.url.replace(/\/$/, "")

    const canonicalHref = computed(() => {
      let cleanPath = route.path === "/" ? "" : route.path
      if (site.trailingSlash && cleanPath && !cleanPath.endsWith("/")) {
        cleanPath = `${cleanPath}/`
      } else if (!site.trailingSlash && cleanPath.endsWith("/")) {
        cleanPath = cleanPath.slice(0, -1)
      }
      return `${baseUrl}${cleanPath || (site.trailingSlash ? "/" : "")}`
    })

    useHead({
      link: computed(() => {
        const links: any[] = [
          {
            rel: "canonical",
            href: canonicalHref.value,
          },
        ]
        if (site.feed !== false) {
          links.push({
            rel: "alternate",
            type: "application/rss+xml",
            title: siteName,
            href: `${baseUrl}/feed.xml`,
          })
          links.push({
            rel: "alternate",
            type: "application/atom+xml",
            title: `${siteName} (Atom)`,
            href: `${baseUrl}/atom.xml`,
          })
        }
        return links
      }) as any,
    })

    useSeoMeta({
      ogUrl: canonicalHref as any,
    })

    // 4. Schema.org WebSite JSON-LD structured data on homepage
    if (site.schemaOrg !== false) {
      useHead({
        script: computed(() => {
          if (route.path !== "/") return []
          const websiteSchema: Record<string, any> = {
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: siteName,
            url: baseUrl,
            description: site.description || undefined,
          }
          if (site.searchUrl) {
            const target = site.searchUrl.startsWith("http")
              ? site.searchUrl
              : `${baseUrl}${site.searchUrl.startsWith("/") ? "" : "/"}${site.searchUrl}`
            websiteSchema.potentialAction = {
              "@type": "SearchAction",
              target: {
                "@type": "EntryPoint",
                urlTemplate: target,
              },
              "query-input": "required name=search_term_string",
            }
          }
          return [
            {
              type: "application/ld+json",
              innerHTML: JSON.stringify(websiteSchema).replace(/</g, "\\u003c"),
            },
          ]
        }) as any,
      })
    }
  }
})
