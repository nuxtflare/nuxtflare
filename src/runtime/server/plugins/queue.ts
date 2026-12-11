import type { NitroApp } from "nitro/types"

import queueHandler from "#flare/queue-consumer"

import { setCloudflareEnv } from "../../bindings"

/**
 * Nitro server plugin that dispatches incoming Cloudflare Queue batches to the user's queue
 * handler.
 */
export default function (nitroApp: NitroApp) {
  if (typeof queueHandler === "function") {
    nitroApp.hooks?.hook("cloudflare:queue" as any, async (eventPayload: any) => {
      const batch = eventPayload?.batch || eventPayload
      const env = eventPayload?.env || (globalThis as any)?.__env__
      const context = eventPayload?.context || eventPayload?.ctx
      if (env) {
        setCloudflareEnv(env)
      }
      await (queueHandler as any)(batch, env, context)
    })
  }
}
