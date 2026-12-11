// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2026-11-06",
  css: ["~/assets/css/main.css"],

  components: [{ path: "~/components/home", global: true }, "~/components"],
  ui: { content: true, prose: true, experimental: { componentDetection: true } },
  nitroLegacy: false,
  features: { inlineStyles: false },
  icon: { mode: "svg" },

  nitro: {
    prerender: {
      // Pre-render the homepage
      routes: ["/"],
      // Then crawl all the links on the page
      crawlLinks: true,
    },
  },

  routeRules: {
    "/docs/database": { redirect: "/docs/primitives/database" },
    "/docs/features": { redirect: "/docs/features/auth" },
    "/docs/auth": { redirect: "/docs/features/auth" },
  },

  flare: {
    workerName: "nuxtflare",
  },
  content: { experimental: { sqliteConnector: "native" } },
  modules: ["@nuxt/ui", "@nuxt/content", "nuxtflare"],
  app: {
    head: {
      meta: [
        {
          name: "description",
          content:
            "Auth, Realtime, AI Agents, Email, and all Cloudflare primitives on your own account.",
        },
      ],
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    },
  },
})
