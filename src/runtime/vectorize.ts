import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type { CFEvent } from "./types/index"
import type {
  NuxtFlareVectorize,
  VectorizeAsyncMutation,
  VectorizeIndex,
  VectorizeIndexDetails,
  VectorizeQueryOptions,
  VectorizeQueryResult,
  VectorizeVector,
  VectorizeVectorValues,
} from "./types/vectorize"

export type * from "./types/vectorize"

export interface VectorizeConfigOptions {
  /** Cloudflare Vectorize binding name in wrangler.json (e.g. "PRODUCTS_VECTORIZE") */
  binding?: string
  /** Cloudflare Vectorize index name (e.g. "products") */
  indexName?: string
  /** Vector dimensions (e.g. 768 for bge-base-en-v1.5, 1024 for bge-large-en-v1.5) */
  dimensions?: number
  /** Distance metric for similarity queries */
  metric?: "cosine" | "euclidean" | "dot-product"
  /** Optional description for the Vectorize index */
  description?: string
}

/**
 * Define a Cloudflare Vectorize index configuration in `flare/vectorize/<name>.ts`.
 *
 * @example
 *   ;```ts [flare/vectorize/products.ts]
 *   export default defineVectorize({
 *   dimensions: 768,
 *   metric: "cosine",
 *   })
 *   ```
 */
export function defineVectorize(opts: VectorizeConfigOptions = {}): VectorizeConfigOptions {
  return opts
}

/**
 * Returns the raw Cloudflare VectorizeIndex binding from the active environment.
 *
 * @param bindingName Optional Cloudflare Vectorize binding name (defaults to 'VECTORIZE')
 * @param event Optional event context
 */
export function getVectorizeBinding(bindingName?: string, event?: CFEvent): VectorizeIndex {
  const resolvedBinding = resolveRuntimeBinding("vectorize", bindingName, "VECTORIZE")
  const env = getCloudflareEnv(event)
  let binding = env[resolvedBinding]

  if (!binding && bindingName) {
    const upper = bindingName.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
    binding = env[`${upper}_VECTORIZE`] || env[`VECTORIZE_${upper}`] || env[upper]
  }

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare Vectorize binding "${resolvedBinding}" was not found. ` +
        `Check your wrangler.json or FLARE_VECTORIZE_BINDING environment variable.`,
    )
  }

  return binding as VectorizeIndex
}

/** Creates a typed Vectorize client for a specific binding and optional event. */
export function createVectorize(bindingName?: string, event?: CFEvent): NuxtFlareVectorize {
  const resolvedBinding = resolveRuntimeBinding("vectorize", bindingName, "VECTORIZE")

  const getIndex = () => getVectorizeBinding(resolvedBinding, event)

  return {
    query: (
      vector: VectorizeVectorValues,
      options?: VectorizeQueryOptions,
    ): Promise<VectorizeQueryResult> => {
      return getIndex().query(vector, options)
    },
    insert: (vectors: VectorizeVector[]): Promise<VectorizeAsyncMutation> => {
      return getIndex().insert(vectors)
    },
    upsert: (vectors: VectorizeVector[]): Promise<VectorizeAsyncMutation> => {
      return getIndex().upsert(vectors)
    },
    deleteByIds: (ids: string[]): Promise<VectorizeAsyncMutation> => {
      return getIndex().deleteByIds(ids)
    },
    getByIds: (ids: string[]): Promise<VectorizeVector[]> => {
      return getIndex().getByIds(ids)
    },
    describe: (): Promise<VectorizeIndexDetails> => {
      return getIndex().describe()
    },
    raw: (bName?: string): VectorizeIndex => {
      return getVectorizeBinding(bName || resolvedBinding, event)
    },
  }
}

/**
 * Access a typed Cloudflare Vectorize client.
 *
 * @param bindingName Optional Cloudflare Vectorize binding name (defaults to 'VECTORIZE')
 * @param event Optional event context
 */
export const useVectorize: (bindingName?: string, event?: CFEvent) => NuxtFlareVectorize =
  createVectorize

const _vectorizeCallable = function (name?: string): NuxtFlareVectorize {
  if (!name) return createVectorize()
  const registered = (globalThis as any).__flare_vectorize_clients__?.[name]
  if (registered) return registered
  return createVectorize(name)
}

/**
 * Auto-imported `vectorize` instance for direct Cloudflare Vectorize operations, or
 * `vectorize("name")` for secondary indexes.
 */
export const vectorize: NuxtFlareVectorize & ((name?: string) => NuxtFlareVectorize) = new Proxy(
  _vectorizeCallable as any,
  {
    get(_target, prop) {
      if (prop === "raw") {
        return (bindingName?: string) => getVectorizeBinding(bindingName)
      }
      const instance = createVectorize()
      const val = (instance as any)[prop]
      if (typeof val === "function") {
        return val.bind(instance)
      }
      return val
    },
    apply(_target, _thisArg, args: [string?]) {
      return _vectorizeCallable(args[0])
    },
  },
)
