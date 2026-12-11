/** Raw Cloudflare Secrets Store secret binding (`env.MY_SECRET`). */
export interface SecretsStoreSecretBinding {
  /** Fetches the decrypted secret string from the Cloudflare Secrets Store. */
  get(): Promise<string>
}

export interface SecretsStoreBindingEntry {
  /** Binding name exposed on `env` (e.g. `"STRIPE_SECRET"`). */
  binding: string
  /** Cloudflare Secrets Store ID. */
  storeId?: string
  /** Alias for `storeId` matching Wrangler syntax. */
  store_id?: string
  /** Secret name inside the Secrets Store. */
  secretName?: string
  /** Alias for `secretName` matching Wrangler syntax. */
  secret_name?: string
}

export type SecretsStoreOptions =
  | SecretsStoreBindingEntry[]
  | Record<
      string,
      {
        storeId?: string
        store_id?: string
        secretName?: string
        secret_name?: string
      }
    >

export interface NuxtFlareSecretsStore {
  /** Retrieve a secret value by its binding name (`await secretsStore.get("STRIPE_SECRET")`). */
  get(bindingName: string): Promise<string>
  /** Access the raw underlying Cloudflare Secrets Store binding (`env[bindingName]`). */
  raw(bindingName: string): SecretsStoreSecretBinding
}
