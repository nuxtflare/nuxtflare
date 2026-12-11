import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"

export type NuxtFlareLogger = ReturnType<typeof useLogger>

export interface NuxtFlareContext {
  resolver: ReturnType<typeof createResolver>
  logger: NuxtFlareLogger
  nuxt: Nuxt
  options: FlareOptions
}
