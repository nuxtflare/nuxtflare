import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { NuxtFlareHyperdrive, HyperdriveBinding } from "./types/hyperdrive"
import type { CFEvent } from "./types/index"

export type * from "./types/hyperdrive"

/**
 * Returns the raw Cloudflare Hyperdrive binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Hyperdrive binding name (defaults to 'HYPERDRIVE')
 * @param event Optional event context
 */
export function getHyperdriveBinding(bindingName?: string, event?: CFEvent): HyperdriveBinding {
  const resolvedBinding = resolveRuntimeBinding("hyperdrive", bindingName, "HYPERDRIVE")
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Hyperdrive binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_HYPERDRIVE_BINDING environment variable.`,
    )
  }

  return binding as HyperdriveBinding
}

/** Creates a typed Hyperdrive client for a specific binding and optional event. */
export function createHyperdrive(bindingName?: string, event?: CFEvent): NuxtFlareHyperdrive {
  const resolvedBinding = resolveRuntimeBinding("hyperdrive", bindingName, "HYPERDRIVE")

  const getHd = () => getHyperdriveBinding(resolvedBinding, event)

  return {
    get connectionString() {
      return getHd().connectionString
    },
    get host() {
      return getHd().host
    },
    get port() {
      return getHd().port
    },
    get user() {
      return getHd().user
    },
    get password() {
      return getHd().password
    },
    get database() {
      return getHd().database
    },
    raw: (bName?: string): HyperdriveBinding => {
      return getHyperdriveBinding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare Hyperdrive client.
 *
 * @param bindingName Optional Hyperdrive binding name (defaults to 'HYPERDRIVE')
 * @param event Optional event context
 */
export const useHyperdrive: (bindingName?: string, event?: CFEvent) => NuxtFlareHyperdrive =
  createHyperdrive

/** Auto-imported `hyperdrive` instance for direct Cloudflare Hyperdrive connection properties. */
export const hyperdrive: NuxtFlareHyperdrive = new Proxy({} as NuxtFlareHyperdrive, {
  get(_target, prop) {
    if (prop === "raw") {
      return (bindingName?: string) => getHyperdriveBinding(bindingName)
    }
    const instance = createHyperdrive()
    return (instance as any)[prop]
  },
})
