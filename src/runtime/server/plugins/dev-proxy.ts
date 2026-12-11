import type { NitroApp } from "nitro/types"

import { getOrInitDevProxy } from "../utils/dev-proxy"

/** Nitro server plugin that attaches Miniflare bindings in dev mode. */
export default async function (nitroApp: NitroApp) {
  const proxy = await getOrInitDevProxy()

  if (proxy?.env) {
    if (!proxy.env.AI) {
      proxy.env.AI = {
        run: async (model: string, _input: any) => ({
          response: `[Mock AI] Response for model "${model}" in local development. Set CLOUDFLARE_API_TOKEN to connect to live Cloudflare Workers AI.`,
        }),
      }
    }

    ;(globalThis as any).__FLARE_DEV_ENV__ = proxy.env

    nitroApp.hooks?.hook("request", (event: any) => {
      event.context = event.context || {}
      event.context.cloudflare = event.context.cloudflare || {}
      event.context.cloudflare.env = event.context.cloudflare.env || proxy.env
    })
  }
}
