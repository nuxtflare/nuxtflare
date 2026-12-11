import { addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { resolveBindingName } from "../utils/bindings"

export async function setupImages(
  options: FlareOptions,
  _nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (!options.images) return

  const bindingOverride = typeof options.images === "object" ? options.images.binding : undefined
  process.env.FLARE_DEFAULT_IMAGES_BINDING = resolveBindingName("images", bindingOverride, "IMAGES")

  const imagesRuntime = resolver.resolve("./runtime/images")
  addServerImports([
    {
      name: "images",
      from: imagesRuntime,
    },
    {
      name: "useImages",
      from: imagesRuntime,
    },
    {
      name: "getImagesBinding",
      from: imagesRuntime,
    },
  ])
}
