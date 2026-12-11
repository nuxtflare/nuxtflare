import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupHyperdrive(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (options.hyperdrive) {
    process.env.FLARE_DEFAULT_HYPERDRIVE_BINDING = resolveBindingName("hyperdrive")
  }

  // 14. Cloudflare Hyperdrive Auto-Imports
  if (options.hyperdrive) {
    const hyperdriveRuntime = resolver.resolve("./runtime/hyperdrive")
    addServerImports([
      {
        name: "hyperdrive",
        from: hyperdriveRuntime,
      },
      {
        name: "useHyperdrive",
        from: hyperdriveRuntime,
      },
      {
        name: "getHyperdriveBinding",
        from: hyperdriveRuntime,
      },
    ])
  }
}
