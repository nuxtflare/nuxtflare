import { useState } from "nuxt/app"
import { computed, shallowRef, type ComputedRef, type Ref } from "vue"

import type { NuxtFlarePwaConfig } from "../../../types"

/**
 * Define PWA manifest & service worker configuration in `flare/pwa.ts`.
 *
 * @example
 *   ;```ts [flare/pwa.ts]
 *   export default definePwa({
 *   name: "My App",
 *   shortName: "App",
 *   themeColor: "#10b981",
 *   })
 *   ```
 */
export function definePwa(opts: NuxtFlarePwaConfig = {}): NuxtFlarePwaConfig {
  return opts
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>
}

const deferredPrompt = shallowRef<BeforeInstallPromptEvent | null>(null)
const swRegistration = shallowRef<ServiceWorkerRegistration | null>(null)
let clientEventsBound = false

export interface UsePwaReturn {
  /** Whether Service Workers are supported in the current browser */
  isSupported: ComputedRef<boolean>
  /** Reactive network online status */
  isOnline: Ref<boolean>
  /** Whether the app is currently running in standalone/installed mode */
  isInstalled: Ref<boolean>
  /** Whether the browser install prompt is ready to be triggered */
  canInstall: ComputedRef<boolean>
  /** Whether a new Service Worker version is waiting to activate */
  needRefresh: Ref<boolean>
  /** Active ServiceWorkerRegistration if registered */
  registration: typeof swRegistration
  /** Trigger the native browser install prompt */
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">
  /** Activate the waiting Service Worker and reload the page */
  updateServiceWorker: (reload?: boolean) => Promise<void>
  /** @internal */
  _bindClientEvents: () => void
  /** @internal */
  _setRegistration: (reg: ServiceWorkerRegistration) => void
  /** @internal */
  _setNeedRefresh: (val: boolean) => void
}

/**
 * Reactive PWA composable for install prompts, offline status, and Service Worker updates.
 *
 * @example
 *   const { canInstall, promptInstall, needRefresh, updateServiceWorker, isOnline } = usePwa()
 */
export function usePwa(): UsePwaReturn {
  const isOnline = useState<boolean>("flare-pwa-online", () =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  )
  const isInstalled = useState<boolean>("flare-pwa-installed", () => false)
  const needRefresh = useState<boolean>("flare-pwa-need-refresh", () => false)
  const hasPrompt = useState<boolean>("flare-pwa-has-prompt", () => false)

  const isSupported = computed(
    () => typeof navigator !== "undefined" && "serviceWorker" in navigator,
  )
  const canInstall = computed(() => hasPrompt.value && !isInstalled.value)

  function _bindClientEvents() {
    if (clientEventsBound || typeof window === "undefined") return
    clientEventsBound = true

    isOnline.value = navigator.onLine
    isInstalled.value =
      window.matchMedia?.("(display-mode: standalone)")?.matches ||
      (navigator as any).standalone === true

    window.addEventListener("online", () => {
      isOnline.value = true
    })
    window.addEventListener("offline", () => {
      isOnline.value = false
    })
    // Pick up any beforeinstallprompt event captured before Nuxt hydrated
    const earlyPrompt = (window as any).__flarePwaPrompt as BeforeInstallPromptEvent | undefined
    if (earlyPrompt && !isInstalled.value) {
      deferredPrompt.value = earlyPrompt
      hasPrompt.value = true
      ;(window as any).__flarePwaPrompt = undefined
    }

    window.addEventListener("beforeinstallprompt", (e: Event) => {
      e.preventDefault()
      deferredPrompt.value = e as BeforeInstallPromptEvent
      hasPrompt.value = true
    })
    window.addEventListener("appinstalled", () => {
      deferredPrompt.value = null
      hasPrompt.value = false
      isInstalled.value = true
      ;(window as any).__flarePwaPrompt = undefined
    })
  }

  function _setRegistration(reg: ServiceWorkerRegistration) {
    swRegistration.value = reg
  }

  function _setNeedRefresh(val: boolean) {
    needRefresh.value = val
  }

  async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
    if (!deferredPrompt.value) return "unavailable"
    await deferredPrompt.value.prompt()
    const { outcome } = await deferredPrompt.value.userChoice
    deferredPrompt.value = null
    hasPrompt.value = false
    if (outcome === "accepted") {
      isInstalled.value = true
    }
    return outcome
  }

  async function updateServiceWorker(reload = true): Promise<void> {
    const reg = swRegistration.value
    needRefresh.value = false
    if (reg?.waiting) {
      if (reload && typeof window !== "undefined") {
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => {
            window.location.reload()
          },
          { once: true },
        )
      }
      reg.waiting.postMessage({ type: "SKIP_WAITING" })
      return
    }
    if (reload && typeof window !== "undefined") {
      window.location.reload()
    }
  }

  return {
    isSupported,
    isOnline,
    isInstalled,
    canInstall,
    needRefresh,
    registration: swRegistration,
    promptInstall,
    updateServiceWorker,
    _bindClientEvents,
    _setRegistration,
    _setNeedRefresh,
  }
}
