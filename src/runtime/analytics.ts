import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type {
  AnalyticsEngineDataPoint,
  AnalyticsEngineDataset,
  NuxtFlareAnalytics,
} from "./types/analytics"
import type { CFEvent } from "./types/index"

export type * from "./types/analytics"

/**
 * Returns the raw Cloudflare AnalyticsEngineDataset binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Analytics Engine binding name (defaults to 'ANALYTICS')
 * @param event Optional event context
 */
export function getAnalyticsBinding(bindingName?: string, event?: CFEvent): AnalyticsEngineDataset {
  const resolvedBinding = resolveRuntimeBinding("analytics", bindingName, "ANALYTICS")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Analytics Engine binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_ANALYTICS_BINDING environment variable.`,
    )
  }

  return binding as AnalyticsEngineDataset
}

/** Creates a typed Analytics Engine client for a specific binding and optional event. */
export function createAnalytics(bindingName?: string, event?: CFEvent): NuxtFlareAnalytics {
  const resolvedBinding = resolveRuntimeBinding("analytics", bindingName, "ANALYTICS")

  const getDataset = () => getAnalyticsBinding(resolvedBinding, event)

  return {
    writeDataPoint: (data: AnalyticsEngineDataPoint): void => {
      getDataset().writeDataPoint(data)
    },
    raw: (bName?: string): AnalyticsEngineDataset => {
      return getAnalyticsBinding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare Analytics Engine client.
 *
 * @param bindingName Optional Analytics Engine binding name (defaults to 'ANALYTICS')
 * @param event Optional event context
 */
export const useAnalytics: (bindingName?: string, event?: CFEvent) => NuxtFlareAnalytics =
  createAnalytics

/**
 * Auto-imported `analytics` instance for direct Cloudflare Analytics Engine operations. Writes are
 * fire-and-forget — they never block a response.
 */
export const analytics: NuxtFlareAnalytics = new Proxy({} as NuxtFlareAnalytics, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getAnalyticsBinding(bindingName)
    }
    const instance = createAnalytics()
    const val = (instance as any)[prop]
    if (typeof val === "function") {
      return val.bind(instance)
    }
    return val
  },
})
