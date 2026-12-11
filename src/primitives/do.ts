import { addServerImports, addTemplate } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, DurableObjectsOptions } from "../types"
import { findDurableObjectFiles } from "../utils/durable-objects"
import { discoverRealtimeRooms } from "../utils/realtime"

export async function setupDO(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const doConfig = (typeof options.do === "object" ? options.do : {}) as DurableObjectsOptions
  const customDir = doConfig.dir
  const layers = nuxt.options._layers || [{ cwd: nuxt.options.rootDir, config: nuxt.options }]

  const getDOList = () => findDurableObjectFiles(layers, customDir)

  const discovered = getDOList()
  const discoveredRooms = discoverRealtimeRooms(layers)
  const isEnabled = Boolean(
    options.do ||
    options.realtime ||
    options.agents ||
    discovered.length > 0 ||
    discoveredRooms.length > 0,
  )

  if (!isEnabled) {
    return
  }

  // 1. Generate Nitro plugin template that loads all discovered Durable Objects into the registry
  if (discovered.length > 0) {
    const template = addTemplate({
      filename: "flare/durable-objects-registry.ts",
      write: true,
      getContents: () => {
        const files = getDOList()
        const imports = files
          .map(
            (item, idx) => `import * as do_${idx} from "${item.importPath.replace(/\\/g, "/")}";`,
          )
          .join("\n")
        const registrations = files
          .map((item, idx) => `  (do_${idx}.default || do_${idx});`)
          .join("\n")

        return `${imports}\n\nexport default function () {\n${registrations}\n}\n`
      },
    })

    nuxt.options.alias["#flare/durable-objects-registry"] = template.dst
  }

  // 2. Register modern Durable Objects auto-imports
  addServerImports([
    {
      name: "defineDurableObject",
      from: resolver.resolve("./runtime/server/utils/durable-object"),
    },
    {
      name: "useDurableObject",
      from: resolver.resolve("./runtime/server/utils/durable-object"),
    },
    {
      name: "getDurableObjectNamespace",
      from: resolver.resolve("./runtime/server/utils/durable-object"),
    },
    {
      name: "NuxtFlareRoomDO",
      from: resolver.resolve("./runtime/server/durable-objects/room"),
    },
    {
      name: "getRoomDurableObject",
      from: resolver.resolve("./runtime/server/utils/realtime"),
    },
  ])

  if (discovered.length > 0) {
    logger.info(`[flare] Modern Durable Objects enabled (${discovered.length} object(s) detected)`)
  }
}
