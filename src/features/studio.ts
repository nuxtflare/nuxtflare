import { addComponent, addImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, StudioOptions } from "../types"

export async function setupStudio(
  options: FlareOptions,
  _nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  _logger: ReturnType<typeof useLogger>,
): Promise<void> {
  if (!options.studio) return

  const studioConfig: StudioOptions = typeof options.studio === "object" ? options.studio : {}
  if (studioConfig.enabled === false) return

  const imageEnabled =
    studioConfig.image === undefined
      ? true
      : typeof studioConfig.image === "object"
        ? studioConfig.image.enabled !== false
        : studioConfig.image !== false

  const composablePath = resolver.resolve("./runtime/app/composables/studio")
  addImports([
    { name: "useStudioUpload", from: composablePath },
    { name: "fileToDataUrl", from: composablePath },
    { name: "urlToDataUrl", from: composablePath },
    { name: "dataUrlToFile", from: composablePath },
    { name: "downloadStudioFile", from: composablePath },
    { name: "parseAspectRatio", from: composablePath },
  ])

  if (imageEnabled) {
    addComponent({
      name: "FlareDropZone",
      filePath: resolver.resolve("./runtime/app/components/FlareDropZone"),
    })
    addComponent({
      name: "FlareImgCropper",
      filePath: resolver.resolve("./runtime/app/components/FlareImgCropper"),
    })
    addComponent({
      name: "FlareImgStudio",
      filePath: resolver.resolve("./runtime/app/components/FlareImgStudio"),
    })
  }
}
