import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import { version } from "../../package.json" with { type: "json" }
import type { FlareOptions } from "../types"

export async function setupRuntimeConfig(
  options: FlareOptions,
  nuxt: Nuxt,
  _resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const compDate =
    typeof nuxt.options.compatibilityDate === "string"
      ? nuxt.options.compatibilityDate
      : (nuxt.options.compatibilityDate as any)?.default || "2026-11-06"

  const flareRuntimeConfig = {
    version: version || "0.1.10",
    compatibilityDate: compDate,
    db: options.db || options.d1 ? { enabled: true, binding: "DB" } : { enabled: false },
    kv: options.kv ? { enabled: true, binding: "KV" } : { enabled: false },
    blob: options.blob || options.r2 ? { enabled: true, binding: "BLOB" } : { enabled: false },
    auth: options.auth ? { enabled: true } : { enabled: false },
    jobs: options.jobs || options.queue ? { enabled: true } : { enabled: false },
    analytics: options.analytics ? { enabled: true, binding: "ANALYTICS" } : { enabled: false },
    agents: options.agents ? { enabled: true, binding: "FLARE_AGENT_DO" } : { enabled: false },
    mail: options.mail ? { enabled: true } : { enabled: false },
    multitenant: options.multitenant ? { enabled: true } : { enabled: false },
    ratelimit: options.ratelimit ? { enabled: true } : { enabled: false },
    notifications: options.notifications || options.notify ? { enabled: true } : { enabled: false },
    fate: options.fate ? { enabled: true } : { enabled: false },
  }

  const publicConfig = ((nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}).public =
    nuxt.options.runtimeConfig.public || {}) as Record<string, any>
  // Merge tier enabled flags without overwriting existing tier configurations (e.g. auth, db)
  publicConfig.flare = publicConfig.flare || {}
  for (const [key, val] of Object.entries(flareRuntimeConfig)) {
    if (
      publicConfig.flare[key] &&
      typeof publicConfig.flare[key] === "object" &&
      val &&
      typeof val === "object"
    ) {
      publicConfig.flare[key] = {
        ...val,
        ...publicConfig.flare[key],
      }
    } else {
      publicConfig.flare[key] = publicConfig.flare[key] ?? val
    }
  }

  const privateConfig = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
    string,
    any
  >
  privateConfig.flare = privateConfig.flare || {}
  for (const [key, val] of Object.entries(flareRuntimeConfig)) {
    if (
      privateConfig.flare[key] &&
      typeof privateConfig.flare[key] === "object" &&
      val &&
      typeof val === "object"
    ) {
      privateConfig.flare[key] = {
        ...val,
        ...privateConfig.flare[key],
      }
    } else {
      privateConfig.flare[key] = privateConfig.flare[key] ?? val
    }
  }
}
