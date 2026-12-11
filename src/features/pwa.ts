import { addImports, addPlugin, addServerImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, NuxtFlarePwaConfig, NuxtFlareSiteConfig } from "../types"
import { discoverPwaFile } from "../utils/kv-blob"
import { getJiti } from "../utils/local-db"

export async function setupPwa(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
  siteConfig: NuxtFlareSiteConfig = {},
): Promise<void> {
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const pwaFile = discoverPwaFile(layers)
  let filePwaConfig: NuxtFlarePwaConfig | undefined

  if (pwaFile && options.pwa !== false) {
    try {
      const jiti = await getJiti(nuxt.options.rootDir)
      const loaded = await jiti.import(pwaFile)
      if (loaded && typeof loaded === "object") {
        filePwaConfig = loaded as NuxtFlarePwaConfig
      }
      logger.info(`[flare] pwa: discovered ${pwaFile}`)
    } catch (err: any) {
      logger.warn(`[flare] pwa: failed to load ${pwaFile}: ${err?.message || err}`)
    }
  }

  const rawPwa = options.pwa ?? siteConfig.pwa ?? filePwaConfig
  if (rawPwa && (rawPwa === true || (typeof rawPwa === "object" && rawPwa.enabled !== false))) {
    const optPwaObj = typeof rawPwa === "object" ? rawPwa : {}
    const pwaConfig: NuxtFlarePwaConfig = { ...filePwaConfig, ...optPwaObj }
    if (filePwaConfig) {
      options.pwa = pwaConfig
    }
    if (!pwaConfig.cacheVersion) {
      pwaConfig.cacheVersion = `v${Date.now().toString(36)}`
    }

    const pwaRc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    pwaRc.public = pwaRc.public || {}
    pwaRc.public.flare = pwaRc.public.flare || {}
    pwaRc.public.flare.pwa = pwaConfig

    addPlugin(resolver.resolve("./runtime/app/plugins/pwa"))
    addPlugin({ src: resolver.resolve("./runtime/app/plugins/pwa.client"), mode: "client" })
    addImports([
      { name: "usePwa", from: resolver.resolve("./runtime/app/composables/pwa") },
      { name: "definePwa", from: resolver.resolve("./runtime/app/composables/pwa") },
    ])
    addServerImports([
      { name: "definePwa", from: resolver.resolve("./runtime/app/composables/pwa") },
    ])
  }
}
