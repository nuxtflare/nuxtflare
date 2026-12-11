import { defineNuxtPlugin, useRuntimeConfig } from "nuxt/app"

import type { NuxtFlarePwaConfig } from "../../../types"
import { usePwa } from "../composables/pwa"

export default defineNuxtPlugin(() => {
  if (typeof window === "undefined") return

  const runtimeConfig = useRuntimeConfig()
  const pwaConfig = ((runtimeConfig.public as any)?.flare?.pwa || {}) as NuxtFlarePwaConfig
  if (pwaConfig.enabled === false) return

  const { _bindClientEvents, _setRegistration, _setNeedRefresh } = usePwa()
  _bindClientEvents()

  if (pwaConfig.register !== false && "serviceWorker" in navigator) {
    navigator.serviceWorker
      .register("/sw.js", { scope: pwaConfig.scope || "/" })
      .then((reg) => {
        _setRegistration(reg)

        if (reg.waiting) {
          _setNeedRefresh(true)
        }

        reg.addEventListener("updatefound", () => {
          const installing = reg.installing
          if (!installing) return
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              _setNeedRefresh(true)
            }
          })
        })
      })
      .catch(() => {
        // Service worker registration failed (e.g. insecure origin or blocked)
      })
  }
})
