import type { NitroApp } from "nitro/types"
import { useRuntimeConfig } from "nuxt/server"

/**
 * Lightweight Nitro runtime plugin that captures the Cloudflare worker environment bindings and
 * build-time resolved default binding names across both production and edge environments.
 */
export default function (nitroApp: NitroApp) {
  try {
    const rc = (useRuntimeConfig as any)?.()
    if (rc?.flare?.bindings) {
      ;(globalThis as any).__flare_default_bindings__ = rc.flare.bindings
    }
  } catch {}

  nitroApp.hooks?.hook("request", (event: any) => {
    if (event?.context?.cloudflare?.env && !(globalThis as any).__flare_env__) {
      ;(globalThis as any).__flare_env__ = event.context.cloudflare.env
    }
    if (!(globalThis as any).__flare_default_bindings__) {
      try {
        const rc = (useRuntimeConfig as any)?.(event)
        if (rc?.flare?.bindings) {
          ;(globalThis as any).__flare_default_bindings__ = rc.flare.bindings
        }
      } catch {}
    }
  })
}
