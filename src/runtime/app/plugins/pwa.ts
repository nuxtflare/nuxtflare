import { defineNuxtPlugin, useHead, useRuntimeConfig } from "nuxt/app"

import type { NuxtFlarePwaConfig, NuxtFlareSiteConfig } from "../../../types"

export default defineNuxtPlugin(() => {
  const runtimeConfig = useRuntimeConfig()
  const flare = (runtimeConfig.public as any)?.flare || {}
  const pwa = (flare.pwa || {}) as NuxtFlarePwaConfig
  const site = (flare.site || {}) as NuxtFlareSiteConfig

  if (pwa.enabled === false) return

  const links: Array<Record<string, string>> = [{ rel: "manifest", href: "/manifest.webmanifest" }]

  const appleTouchIcon =
    pwa.appleTouchIcon ||
    pwa.icons?.find((i) => i.sizes.includes("180") || i.sizes.includes("192"))?.src ||
    pwa.icons?.[0]?.src

  if (appleTouchIcon) {
    links.push({ rel: "apple-touch-icon", href: appleTouchIcon })
  }

  const meta: Array<Record<string, string>> = [
    { name: "mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-capable", content: "yes" },
    { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    {
      name: "apple-mobile-web-app-title",
      content: pwa.shortName || pwa.name || site.name || "App",
    },
  ]

  const themeColor = pwa.themeColor || "#0f172a"
  if (pwa.themeColorDark) {
    meta.push({
      name: "theme-color",
      content: themeColor,
      media: "(prefers-color-scheme: light)",
    })
    meta.push({
      name: "theme-color",
      content: pwa.themeColorDark,
      media: "(prefers-color-scheme: dark)",
    })
  } else {
    meta.push({ name: "theme-color", content: themeColor })
  }

  useHead({
    link: links as any,
    meta: meta as any,
    script: [
      {
        innerHTML:
          "window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__flarePwaPrompt=e;});",
        tagPosition: "head",
      },
    ],
  })
})
