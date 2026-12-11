import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type { VersionMetadataBinding } from "./types/version-metadata"

export type * from "./types/version-metadata"

/**
 * Returns the raw Cloudflare Version Metadata binding (`CF_VERSION_METADATA`) from the active
 * environment.
 *
 * @param bindingName Optional binding name (defaults to `'CF_VERSION_METADATA'`)
 * @param event Optional event context
 */
export function getVersionMetadataBinding(
  bindingName?: string,
  event?: CFEvent,
): VersionMetadataBinding {
  const resolvedBinding = resolveRuntimeBinding(
    "versionMetadata",
    bindingName,
    "CF_VERSION_METADATA",
  )
  const env = getCloudflareEnv(event)
  const binding = env[resolvedBinding]

  if (!binding || typeof binding !== "object") {
    throw new Error(
      `[flare] Cloudflare Version Metadata binding "${resolvedBinding}" was not found. ` +
        `Enable \`versionMetadata: true\` in nuxt.config.ts or check your wrangler.json.`,
    )
  }

  return binding as VersionMetadataBinding
}

/**
 * Returns `{ id, tag, timestamp }` from the Cloudflare Version Metadata binding, with a safe `{ id:
 * "dev", tag: "local" }` fallback in local dev when the binding is absent.
 */
export function getVersionMetadata(bindingName?: string, event?: CFEvent): VersionMetadataBinding {
  try {
    return getVersionMetadataBinding(bindingName, event)
  } catch (err) {
    const procEnv = (globalThis as unknown as { process?: { env?: Record<string, string> } })
      .process?.env
    const isDev = Boolean(
      (import.meta as unknown as { dev?: boolean }).dev || procEnv?.NODE_ENV !== "production",
    )
    if (isDev) {
      return { id: "dev", tag: "local", timestamp: "" }
    }
    throw err
  }
}

export const useVersionMetadata = getVersionMetadata

/** Auto-imported `versionMetadata` proxy for reading `{ id, tag, timestamp }` at runtime. */
export const versionMetadata: VersionMetadataBinding = new Proxy({} as VersionMetadataBinding, {
  get(_target, prop) {
    const meta = getVersionMetadata()
    return (meta as unknown as Record<string | symbol, unknown>)[prop]
  },
})
