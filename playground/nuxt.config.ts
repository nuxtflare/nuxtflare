export default defineNuxtConfig({
  modules: ["@nuxt/ui", "../src/module"],

  css: ["~/assets/css/main.css"],

  app: {
    head: {
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    },
  },

  routeRules: {
    "/dashboard/**": { auth: true },
    "/admin/**": { auth: { role: "admin" } },
  },

  flare: {
    // ── Edge Primitives & Infrastructure ──────────────────────────
    db: true,
    blob: true,
    kv: true,
    studio: true,
    cache: true,
    realtime: true,
    jobs: true,
    ratelimit: true,
    agents: true,
    mail: true,
    analytics: true,
    multitenant: true,
    browser: true,

    // ── Application Systems ──────────────────────────────────────────────
    auth: {
      providers: ["github", "google"],
      twoFactor: true,
      organizations: true,
      fields: {
        extends: {
          credits: { type: "number", default: 100 },
          isSubscribed: { type: "boolean", default: false },
          bio: { type: "string" },
          metadata: { type: "json" },
        },
      },
      redirect: {
        success: "/dashboard",
        logout: "/login",
      },
    },
    console: true,
    images: true,
    versionMetadata: true,
    comments: true,
    notifications: true,
  },

  compatibilityDate: "2025-02-01",
})
