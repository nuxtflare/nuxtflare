import type { NitroApp } from "nitro/types"

import inboundHandler from "#flare/email-inbound-handler"

import { setCloudflareEnv } from "../../bindings"
import { createInboundEmailContext } from "../utils/email-inbound"

/** Nitro server plugin that dispatches incoming Cloudflare emails to the user's email handler. */
export default function (nitroApp: NitroApp) {
  if (typeof inboundHandler === "function") {
    nitroApp.hooks?.hook("cloudflare:email" as any, async (eventPayload: any) => {
      const message = eventPayload?.message || eventPayload
      const env = eventPayload?.env || (globalThis as any)?.__env__
      const context = eventPayload?.context || eventPayload?.ctx
      if (env) {
        setCloudflareEnv(env)
      }

      const emailContext = createInboundEmailContext(message, env, context)
      await (inboundHandler as any)(emailContext)
    })
  }
}
