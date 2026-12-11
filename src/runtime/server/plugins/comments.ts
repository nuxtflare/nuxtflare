import type { NitroApp } from "nitro/types"

import { ensureCommentsTables } from "../utils/comments"

/**
 * Nitro server plugin for NuxtFlare Comments. Pre-warms database tables on request lifecycle so
 * individual route handlers do not need to repeat DDL checks.
 */
export default function (nitroApp: NitroApp) {
  nitroApp.hooks?.hook("request", async (event: any) => {
    // Fire-and-forget or await table creation with module-level promise cache
    await ensureCommentsTables(event).catch((err) => {
      console.warn("[flare:comments] Failed to ensure comments tables:", err)
    })
  })
}
