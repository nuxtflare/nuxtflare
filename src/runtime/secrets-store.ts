import { getCloudflareEnv } from "./bindings"
import type { CFEvent } from "./types/index"
import type { NuxtFlareSecretsStore, SecretsStoreSecretBinding } from "./types/secrets-store"

export type * from "./types/secrets-store"

/**
 * Returns the raw Cloudflare Secrets Store binding from the active environment.
 *
 * @param bindingName Secrets Store binding name (e.g. `'STRIPE_SECRET'`)
 * @param event Optional event context
 */
export function getSecretsStoreBinding(
  bindingName: string,
  event?: CFEvent,
): SecretsStoreSecretBinding {
  const env = getCloudflareEnv(event)
  const binding = env[bindingName] as SecretsStoreSecretBinding | undefined

  if (!binding || typeof binding.get !== "function") {
    throw new Error(
      `[flare] Cloudflare Secrets Store binding "${bindingName}" was not found. ` +
        `Configure \`secretsStore\` in nuxt.config.ts or check \`secrets_store_secrets\` in wrangler.json.`,
    )
  }

  return binding
}

/**
 * Fetches a secret string from the Cloudflare Secrets Store binding, falling back to `process.env`
 * in local dev when the Secrets Store binding is not attached.
 */
export async function getStoreSecret(bindingName: string, event?: CFEvent): Promise<string> {
  try {
    const binding = getSecretsStoreBinding(bindingName, event)
    return await binding.get()
  } catch (err) {
    const procEnv = (globalThis as unknown as { process?: { env?: Record<string, string> } })
      .process?.env
    const isDev = Boolean(
      (import.meta as unknown as { dev?: boolean }).dev || procEnv?.NODE_ENV !== "production",
    )
    if (isDev && procEnv && typeof procEnv[bindingName] === "string") {
      return procEnv[bindingName]
    }
    throw err
  }
}

/** Creates a typed Cloudflare Secrets Store client bound to an optional event. */
export function createSecretsStore(event?: CFEvent): NuxtFlareSecretsStore {
  return {
    get: (bindingName: string): Promise<string> => getStoreSecret(bindingName, event),
    raw: (bindingName: string): SecretsStoreSecretBinding =>
      getSecretsStoreBinding(bindingName, event),
  }
}

/** Access a typed Cloudflare Secrets Store client. */
export const useSecretsStore: (event?: CFEvent) => NuxtFlareSecretsStore = createSecretsStore

/** Auto-imported `secretsStore` instance for Cloudflare Secrets Store lookups. */
export const secretsStore: NuxtFlareSecretsStore = createSecretsStore()
