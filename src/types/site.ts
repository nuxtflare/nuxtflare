export interface DocsVersionItem {
  /** Version identifier (e.g. 'latest', 'v1', 'v2', 'next') */
  id: string
  /** Display label in the version switcher (e.g. 'v2 (latest)', 'v1.x') */
  label: string
  /** URL path prefix (e.g. '/docs', '/docs/v1') */
  prefix: string
  /** Whether this is the active latest version */
  isLatest?: boolean
  /** Whether this version is archived / deprecated */
  isArchived?: boolean
}

export interface PwaIconConfig {
  /** Icon URL path (e.g. "/icons/icon-192.png") */
  src: string
  /** Icon dimensions (e.g. "192x192", "512x512") */
  sizes: string
  /** MIME type (e.g. "image/png", "image/svg+xml") */
  type?: string
  /** Icon purpose ("any", "maskable", "monochrome") */
  purpose?: "any" | "maskable" | "monochrome"
}

export interface PwaShortcutConfig {
  name: string
  short_name?: string
  description?: string
  url: string
  icons?: PwaIconConfig[]
}

export interface NuxtFlarePwaConfig {
  /** Enable or disable PWA manifest and service worker. Default: true when pwa object is provided */
  enabled?: boolean
  /** Application name (defaults to site.name) */
  name?: string
  /** Short name for home screen icon label (defaults to name) */
  shortName?: string
  /** Application description (defaults to site.description) */
  description?: string
  /** Start URL when launched from home screen. Default: "/" */
  startUrl?: string
  /** Navigation scope. Default: "/" */
  scope?: string
  /** Display mode. Default: "standalone" */
  display?: "standalone" | "fullscreen" | "minimal-ui" | "browser"
  /** Preferred screen orientation */
  orientation?: "any" | "natural" | "landscape" | "portrait"
  /** Theme color hex (used in manifest and <meta name="theme-color">). Default: "#0f172a" */
  themeColor?: string
  /** Optional dark mode theme color (<meta name="theme-color" media="(prefers-color-scheme: dark)">) */
  themeColorDark?: string
  /** Splash screen background color. Default: "#ffffff" */
  backgroundColor?: string
  /** Language tag (defaults to site.defaultLocale || "en") */
  lang?: string
  /** Text direction */
  dir?: "ltr" | "rtl" | "auto"
  /** Web App Manifest icons */
  icons?: PwaIconConfig[]
  /** Apple touch icon URL (defaults to first 180x180/192x192 icon if omitted) */
  appleTouchIcon?: string
  /** App shortcuts */
  shortcuts?: PwaShortcutConfig[]
  /** App store categories */
  categories?: string[]
  /** Optional offline fallback HTML route (e.g. "/offline") */
  offlinePage?: string
  /** Cache version identifier for Service Worker cache busting */
  cacheVersion?: string
  /** URL prefixes cached with stale-while-revalidate (e.g. ["/api/posts/"]) */
  cacheRoutes?: string[]
  /** Additional URLs to precache on Service Worker install */
  precacheUrls?: string[]
  /** Auto-register /sw.js on client. Default: true */
  register?: boolean
  /** Enable Web Push notification handlers in Service Worker. Default: false */
  push?: boolean
}

export interface SiteRobotsConfig {
  /**
   * Allow search engines to index the site. When false, generates Disallow: / on robots.txt and
   * noindex meta.
   */
  index?: boolean
  /** Paths to disallow in robots.txt. Defaults to ["/api/", "/_flare/"] */
  disallow?: string[]
  /** Paths to allow in robots.txt. Defaults to ["/"] */
  allow?: string[]
  /**
   * Block major AI training/scraping bots (GPTBot, CCBot, ClaudeBot, Google-Extended, etc.).
   * Default: false
   */
  blockAiBots?: boolean
}

export interface SiteSitemapUrl {
  loc: string
  lastmod?: string
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never"
  priority?: number
  /** Alternate language URLs for xhtml:link hreflang */
  alternates?: Array<{ hreflang: string; href: string }>
  /** Images associated with this URL for Google Image Sitemap */
  images?: Array<{ loc: string; title?: string; caption?: string }>
}

export interface SiteSitemapConfig {
  /** Automatically generate /sitemap.xml. Defaults to true when site.url is provided. */
  enabled?: boolean
  /** Paths to exclude from /sitemap.xml (supports wildcards, e.g. ["/api/**", "/_flare/**"]) */
  exclude?: string[]
  /** Auto-discover static Nuxt pages at build time. Defaults to true. */
  pages?: boolean
  /** Internal: static page paths discovered at build time */
  discoveredPages?: string[]
  /** Additional custom URLs to include in sitemap */
  urls?: SiteSitemapUrl[]
}

export interface SiteFeedConfig {
  /** Enabled by default when site.url is set. Set false to disable. */
  enabled?: boolean
  /** Maximum entries per feed. Default: 50. */
  maxItems?: number
  /** RSS TTL in minutes. Default: 60. */
  ttl?: number
  /** Cache-Control max-age in seconds. Default: 3600. */
  cacheMaxAge?: number
}

export interface SiteOgImageConfig {
  /** Enable dynamic /__flare/og social card endpoint. Default: true when ogImage object is provided */
  enabled?: boolean
  /** Visual theme for generated cards. Default: "dark" */
  theme?: "dark" | "light" | "gradient"
  /** Accent color hex. Default: "#3b82f6" */
  themeColor?: string
  /** Optional logo URL rendered on the card */
  logo?: string
  /** Cache-Control max-age in seconds. Default: 86400 (24h) */
  cacheMaxAge?: number
}

export interface NuxtFlareSiteConfig {
  /** Project/site name (used for Cloudflare Worker name, SEO, emails, branding) */
  name?: string
  /** Canonical site URL (e.g. 'https://nuxtflare.dev') */
  url?: string
  /** Site description */
  description?: string
  /** Primary locale */
  defaultLocale?: string
  /** Title template, e.g. "%s — %siteName" or "%s | %siteName". Default: "%s — %siteName" */
  titleTemplate?: string
  /** Default separator between page title and site name. Default: "—" */
  separator?: string
  /** Default OpenGraph / social share image URL (absolute or relative to site.url) */
  image?: string
  /** Twitter/X creator or site handle (e.g. "@flare") */
  twitter?: string
  /** Canonical robots.txt rules */
  robots?: boolean | SiteRobotsConfig
  /** Sitemap configuration */
  sitemap?: boolean | SiteSitemapConfig
  /** RSS 2.0 / Atom 1.0 feed configuration */
  feed?: boolean | SiteFeedConfig
  /** Auto-inject WebSite JSON-LD schema on root page. Default: true */
  schemaOrg?: boolean
  /**
   * Optional site search URL template for WebSite SearchAction JSON-LD (e.g.
   * "/search?q={search_term_string}")
   */
  searchUrl?: string
  /** Enforce or strip trailing slash in canonical URLs. Default: false (strip trailing slash) */
  trailingSlash?: boolean
  /** Native Edge PWA configuration (manifest.webmanifest + Service Worker) */
  pwa?: boolean | NuxtFlarePwaConfig
  /** Dynamic Edge OG Image generator (/__flare/og) */
  ogImage?: boolean | SiteOgImageConfig
}
