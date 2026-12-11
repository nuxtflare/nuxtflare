import { useRuntimeConfig, useRoute, useHead, useSeoMeta } from "nuxt/app"
import { computed, type ComputedRef } from "vue"

import type { NuxtFlareSiteConfig } from "../../../types"

/**
 * Access the project's site metadata (name, canonical URL, description, SEO defaults).
 *
 * @example
 *   const site = useSite()
 *   console.log(site.name, site.url)
 */
export function useSite(): NuxtFlareSiteConfig {
  const runtimeConfig = useRuntimeConfig()
  return ((runtimeConfig.public as any)?.flare?.site || {}) as NuxtFlareSiteConfig
}

/** Alias for useSite() */
export const useSiteConfig = useSite

/**
 * Returns a reactive computed reference to the current page's absolute canonical URL.
 *
 * @example
 *   const canonicalUrl = useCanonicalUrl()
 *   // Returns "https://myapp.com/docs/getting-started"
 */
export function useCanonicalUrl(): ComputedRef<string> {
  const site = useSite()
  const route = useRoute()
  const base = (site.url || "").replace(/\/$/, "")

  return computed(() => {
    const cleanPath = route.path === "/" ? "" : route.path
    return `${base}${cleanPath}`
  })
}

export interface BreadcrumbItem {
  name: string
  item: string
}

/**
 * Injects a Schema.org `BreadcrumbList` structured data script into the head.
 *
 * @example
 *   defineBreadcrumbs([
 *     { name: "Home", item: "/" },
 *     { name: "Docs", item: "/docs" },
 *     { name: "Getting Started", item: "/docs/getting-started" },
 *   ])
 */
export function defineBreadcrumbs(items: BreadcrumbItem[]): void {
  const site = useSite()
  const base = (site.url || "").replace(/\/$/, "")

  useHead({
    script: [
      {
        type: "application/ld+json",
        innerHTML: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: items.map((item, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: item.name,
            item: item.item.startsWith("http")
              ? item.item
              : `${base}${item.item.startsWith("/") ? "" : "/"}${item.item}`,
          })),
        }).replace(/</g, "\\u003c"),
      },
    ],
  })
}

function resolveAbsoluteUrl(site: NuxtFlareSiteConfig, pathOrUrl?: string): string | undefined {
  if (!pathOrUrl) return undefined
  if (pathOrUrl.startsWith("http")) return pathOrUrl
  const base = (site.url || "").replace(/\/$/, "")
  if (!base) return pathOrUrl
  return `${base}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`
}

function injectJsonLd(schema: Record<string, any>): void {
  useHead({
    script: [
      {
        type: "application/ld+json",
        innerHTML: JSON.stringify(schema).replace(/</g, "\\u003c"),
      },
    ],
  })
}

export interface DefineSeoOptions {
  title: string
  description?: string
  image?: string
  type?: "website" | "article" | "product" | "profile"
  canonical?: string
  noindex?: boolean
  publishedAt?: string
  modifiedAt?: string
  author?: string
  tags?: string[]
}

/**
 * One-call per-page SEO helper that sets title, description, OpenGraph, Twitter Card, optional
 * canonical override, robots noindex, and Article JSON-LD when `type === "article"`.
 */
export function defineSeo(opts: DefineSeoOptions): void {
  const site = useSite()
  const imageUrl = resolveAbsoluteUrl(site, opts.image || site.image)

  const meta: Record<string, any> = {
    title: opts.title,
    ogTitle: opts.title,
    ogType: opts.type || "website",
  }

  if (opts.description) {
    meta.description = opts.description
    meta.ogDescription = opts.description
  }
  if (imageUrl) {
    meta.ogImage = imageUrl
    meta.ogImageWidth = 1200
    meta.ogImageHeight = 630
  } else if (site.ogImage && (site.ogImage === true || site.ogImage.enabled !== false)) {
    defineOgImage({
      title: opts.title,
      description: opts.description,
      author: opts.author,
    })
  }
  if (opts.noindex) {
    meta.robots = "noindex, nofollow"
  }
  if (opts.publishedAt) {
    meta.articlePublishedTime = opts.publishedAt
  }
  if (opts.modifiedAt) {
    meta.articleModifiedTime = opts.modifiedAt
  }
  if (opts.author) {
    meta.articleAuthor = [opts.author]
  }
  if (opts.tags?.length) {
    meta.articleTag = opts.tags
  }

  useSeoMeta(meta)

  if (opts.canonical) {
    const canonicalHref = resolveAbsoluteUrl(site, opts.canonical)
    if (canonicalHref) {
      useHead({
        link: [{ rel: "canonical", href: canonicalHref }],
      })
      useSeoMeta({ ogUrl: canonicalHref })
    }
  }

  if (opts.type === "article") {
    defineArticleSchema({
      headline: opts.title,
      description: opts.description,
      image: imageUrl,
      datePublished: opts.publishedAt,
      dateModified: opts.modifiedAt,
      authorName: opts.author,
    })
  }
}

export interface ArticleSchemaInput {
  headline: string
  description?: string
  image?: string
  datePublished?: string
  dateModified?: string
  authorName?: string
  authorUrl?: string
  url?: string
  type?: "Article" | "BlogPosting" | "NewsArticle" | "TechArticle"
}

/** Injects Schema.org `Article` / `BlogPosting` JSON-LD structured data. */
export function defineArticleSchema(input: ArticleSchemaInput): void {
  const site = useSite()
  const canonical = useCanonicalUrl()
  injectJsonLd({
    "@context": "https://schema.org",
    "@type": input.type || "Article",
    headline: input.headline,
    description: input.description,
    image: resolveAbsoluteUrl(site, input.image || site.image),
    datePublished: input.datePublished,
    dateModified: input.dateModified || input.datePublished,
    mainEntityOfPage: resolveAbsoluteUrl(site, input.url) || canonical.value || undefined,
    author: input.authorName
      ? {
          "@type": "Person",
          name: input.authorName,
          url: input.authorUrl,
        }
      : undefined,
    publisher: site.name
      ? {
          "@type": "Organization",
          name: site.name,
          url: site.url,
        }
      : undefined,
  })
}

export interface OrganizationSchemaInput {
  name?: string
  url?: string
  logo?: string
  sameAs?: string[]
  type?: "Organization" | "Person"
}

/** Injects Schema.org `Organization` or `Person` JSON-LD structured data. */
export function defineOrganizationSchema(input: OrganizationSchemaInput = {}): void {
  const site = useSite()
  injectJsonLd({
    "@context": "https://schema.org",
    "@type": input.type || "Organization",
    name: input.name || site.name,
    url: input.url || site.url,
    logo: resolveAbsoluteUrl(site, input.logo || site.image),
    sameAs: input.sameAs?.length ? input.sameAs : undefined,
  })
}

export interface ProductSchemaInput {
  name: string
  description?: string
  image?: string
  sku?: string
  brand?: string
  price: number | string
  currency?: string
  availability?: "InStock" | "OutOfStock" | "PreOrder"
  url?: string
}

/** Injects Schema.org `Product` + `Offer` JSON-LD structured data (pairs with NuxtFlare Store). */
export function defineProductSchema(input: ProductSchemaInput): void {
  const site = useSite()
  const canonical = useCanonicalUrl()
  injectJsonLd({
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    description: input.description,
    image: resolveAbsoluteUrl(site, input.image),
    sku: input.sku,
    brand: input.brand ? { "@type": "Brand", name: input.brand } : undefined,
    offers: {
      "@type": "Offer",
      price: String(input.price),
      priceCurrency: input.currency || "USD",
      availability: `https://schema.org/${input.availability || "InStock"}`,
      url: resolveAbsoluteUrl(site, input.url) || canonical.value || undefined,
    },
  })
}

export interface FaqItemInput {
  question: string
  answer: string
}

/** Injects Schema.org `FAQPage` JSON-LD structured data. */
export function defineFaqSchema(items: FaqItemInput[]): void {
  injectJsonLd({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  })
}

export interface OgImageOptions {
  title?: string
  description?: string
  siteName?: string
  theme?: "dark" | "light" | "gradient"
  themeColor?: string
  logo?: string
  author?: string
  alt?: string
}

/**
 * Sets a dynamic 1200x630 OpenGraph image pointing to NuxtFlare's `/__flare/og` edge endpoint
 * (renders PNG via Cloudflare Browser Rendering when available, or zero-dependency SVG otherwise).
 */
export function defineOgImage(options: OgImageOptions = {}): void {
  const site = useSite()
  const ogCfg = typeof site.ogImage === "object" ? site.ogImage : {}

  const params = new URLSearchParams()
  const title = options.title || site.name
  const description = options.description ?? site.description
  const siteName = options.siteName ?? site.name
  const theme = options.theme || ogCfg.theme
  const themeColor = options.themeColor || ogCfg.themeColor
  const logo = options.logo || ogCfg.logo

  if (title) params.set("title", title)
  if (description) params.set("description", description)
  if (siteName) params.set("siteName", siteName)
  if (theme) params.set("theme", theme)
  if (themeColor) params.set("themeColor", themeColor)
  if (logo) params.set("logo", logo)
  if (options.author) params.set("author", options.author)

  const query = params.toString()
  const path = query ? `/__flare/og?${query}` : "/__flare/og"
  const base = (site.url || "").replace(/\/$/, "")
  const imageUrl = base ? `${base}${path}` : path

  useSeoMeta({
    ogImage: imageUrl,
    ogImageWidth: 1200,
    ogImageHeight: 630,
    ogImageAlt: options.alt || title || site.name || "OpenGraph image",
  })
}
