import { getCloudflareEnv, resolveRuntimeBinding } from "./bindings"
import type {
  CFEvent,
  NuxtFlareKV,
  NuxtFlareKVMap,
  KVNamespaceConfig,
  KVSetOptions,
  KVGetOptions,
  KVListOptions,
  KVNamespace,
  KVNamespaceListKey,
  KVNamespaceListResult,
} from "./types"

export type { NuxtFlareKV, KVNamespaceConfig } from "./types"

/**
 * Define a typed Cloudflare KV namespace configuration in `kv/*.ts`.
 *
 * @example
 *   ```ts
 *   interface Keys {
 *   theme: "light" | "dark"
 *   [key: `session:${string}`]: { userId: string }
 *   }
 *   export default defineKV<Keys>({ ttl: "24h" })
 *   ```
 */
export function defineKV<Keys extends Record<string, any> = Record<string, any>>(
  config?: KVNamespaceConfig<Keys>,
): KVNamespaceConfig<Keys> {
  return config ?? {}
}

function parseKVDurationSeconds(input: string | number | undefined): number | undefined {
  if (input === undefined) return undefined
  if (typeof input === "number") return input
  const s = input.trim().toLowerCase()
  const match = s.match(
    /^(\d+(?:\.\d+)?)\s*(s|sec|seconds?|m|min|minutes?|h|hr|hours?|d|days?|w|weeks?)?$/,
  )
  if (!match) {
    const parsed = Number(s)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  const n = parseFloat(match[1]!)
  const unit = match[2] || "s"
  if (unit.startsWith("w")) return Math.round(n * 7 * 24 * 3600)
  if (unit.startsWith("d")) return Math.round(n * 24 * 3600)
  if (unit.startsWith("h")) return Math.round(n * 3600)
  if (unit.startsWith("m")) return Math.round(n * 60)
  return Math.round(n)
}

function getRegisteredKVConfig(bindingOrName?: string): KVNamespaceConfig | undefined {
  const configs = (globalThis as any).__flare_kv_configs__ as
    | Record<string, KVNamespaceConfig>
    | undefined
  if (!configs) return undefined
  if (!bindingOrName) return configs["default"] || configs["KV"]
  const lower = bindingOrName.toLowerCase()
  const upper = bindingOrName.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
  return configs[lower] || configs[bindingOrName] || configs[`${upper}_KV`]
}

/** Returns the raw Cloudflare KVNamespace binding from the active environment. */
export function getKVBinding(bindingName?: string, event?: CFEvent): KVNamespace {
  const resolved = resolveRuntimeBinding("kv", bindingName, "KV")
  const env = getCloudflareEnv(event)
  let binding = env[resolved]

  if (!binding && bindingName) {
    const upper = bindingName.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
    binding = env[`${upper}_KV`] || env[`KV_${upper}`] || env[upper]
  }

  if (!binding) {
    throw new Error(
      `[flare] Cloudflare KV binding "${resolved}" was not found. ` +
        `Check your wrangler.json or flare.kv configuration.`,
    )
  }

  return binding as KVNamespace
}

/** Serialize a value to string for KV storage. Objects/arrays → JSON, primitives → string. */
function serialize(value: unknown): string {
  if (typeof value === "string") return value
  return JSON.stringify(value)
}

/**
 * Deserialize a raw string from KV back to its original type. Tries JSON.parse first; falls back to
 * the raw string on failure.
 */
function deserialize<T>(raw: string | null): T | null {
  if (raw === null) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return raw as unknown as T
  }
}

/**
 * Iterate through all KV keys matching an optional prefix using cursor-based pagination. CF KV
 * returns at most 1000 keys per list call — this handles the loop transparently.
 */
async function listAllKeys(
  kvBinding: KVNamespace,
  prefix?: string,
): Promise<KVNamespaceListKey<unknown>[]> {
  const keys: KVNamespaceListKey<unknown>[] = []
  let cursor: string | undefined

  do {
    const result: KVNamespaceListResult<unknown> = await kvBinding.list({
      prefix,
      cursor,
      limit: 1000,
    })
    keys.push(...(result.keys as KVNamespaceListKey<unknown>[]))
    cursor = result.list_complete ? undefined : (result as any).cursor
  } while (cursor)

  return keys
}

/**
 * Creates a scoped, typed KV map for managing collections sharing a common prefix (Void `kv.map`
 * compatibility).
 */
function createMap<T = unknown>(baseKV: NuxtFlareKV, prefix: string): NuxtFlareKVMap<T> {
  const normPrefix = prefix.endsWith(":") || prefix.endsWith("/") ? prefix : `${prefix}:`
  const fullKey = (k: string) => `${normPrefix}${k}`

  return {
    prefix: normPrefix,

    get: (key: string, options?: KVGetOptions) => baseKV.get<T>(fullKey(key), options),

    getOrSet: (
      key: string,
      defaultValue: T | (() => T | Promise<T>),
      options?: KVSetOptions & KVGetOptions,
    ) => baseKV.getOrSet<T>(fullKey(key), defaultValue, options),

    set: (key: string, value: T, options?: KVSetOptions) =>
      baseKV.set(fullKey(key), value, options),

    put: (key: string, value: T, options?: KVSetOptions) =>
      baseKV.set(fullKey(key), value, options),

    has: (key: string) => baseKV.has(fullKey(key)),

    delete: (key: string) => baseKV.delete(fullKey(key)),

    del: (key: string) => baseKV.delete(fullKey(key)),

    keys: async (subPrefix?: string): Promise<string[]> => {
      const allKeys = await baseKV.keys(`${normPrefix}${subPrefix ?? ""}`)
      return allKeys.map((k) => (k.startsWith(normPrefix) ? k.slice(normPrefix.length) : k))
    },

    list: async (options?: KVListOptions): Promise<KVNamespaceListResult<unknown>> => {
      const rawList = await baseKV.list({
        ...options,
        prefix: `${normPrefix}${options?.prefix ?? ""}`,
      })
      const strippedKeys = rawList.keys.map((item: any) => ({
        ...item,
        name:
          typeof item.name === "string" && item.name.startsWith(normPrefix)
            ? item.name.slice(normPrefix.length)
            : item.name,
      }))
      return {
        ...rawList,
        keys: strippedKeys,
      }
    },

    clear: (subPrefix?: string) => baseKV.clear(`${normPrefix}${subPrefix ?? ""}`),

    getWithMetadata: <M = unknown>(key: string, options?: KVGetOptions) =>
      baseKV.getWithMetadata<T, M>(fullKey(key), options),
  }
}

/** Creates a typed KV interface for a specific binding and optional event. */
export function createKV(bindingName?: string, event?: CFEvent): NuxtFlareKV {
  const resolvedBinding = resolveRuntimeBinding("kv", bindingName, "KV")

  const getKV = () => getKVBinding(resolvedBinding, event)

  const resolveDefaultTtl = (key: string, options?: KVSetOptions): number | undefined => {
    if (options?.ttl !== undefined) return options.ttl
    if (options?.ex !== undefined) return options.ex
    if (options?.expiration !== undefined) return undefined
    const cfg = getRegisteredKVConfig(bindingName || resolvedBinding)
    if (!cfg) return undefined
    if (cfg.ttls) {
      if (cfg.ttls[key] !== undefined) return parseKVDurationSeconds(cfg.ttls[key])
      for (const [prefix, ttlVal] of Object.entries(cfg.ttls)) {
        if (prefix && key.startsWith(prefix) && ttlVal !== undefined) {
          return parseKVDurationSeconds(ttlVal)
        }
      }
    }
    return parseKVDurationSeconds(cfg.ttl)
  }

  const instance: NuxtFlareKV = {
    // -------------------------------------------------------------------------
    // Core — auto JSON
    // -------------------------------------------------------------------------

    get: async <T = unknown>(key: string, options?: KVGetOptions): Promise<T | null> => {
      const kv = getKV()
      const type = options?.type ?? "json"
      const cacheTtl = options?.cacheTtl

      if (type === "json") {
        // Use raw text + our own deserialize so we control the parsing
        const raw = (await kv.get(key, { type: "text", cacheTtl } as any)) as string | null
        return deserialize<T>(raw)
      }

      // text / arrayBuffer / stream — pass directly to CF KV
      const result = await kv.get(key, { type, cacheTtl } as any)
      return result as unknown as T | null
    },

    getOrSet: async <T = unknown>(
      key: string,
      defaultValue: T | (() => T | Promise<T>),
      options?: KVSetOptions & KVGetOptions,
    ): Promise<T> => {
      const existing = await instance.get<T>(key, options)
      if (existing !== null) return existing
      const value =
        typeof defaultValue === "function"
          ? await (defaultValue as () => T | Promise<T>)()
          : defaultValue
      await instance.set(key, value, options)
      return value
    },

    set: async (key: string, value: unknown, options?: KVSetOptions): Promise<void> => {
      const kv = getKV()
      const raw = serialize(value)
      await kv.put(key, raw, {
        expirationTtl: resolveDefaultTtl(key, options),
        expiration: options?.expiration,
        metadata: options?.metadata ?? null,
      })
    },

    put: async (key: string, value: unknown, options?: KVSetOptions): Promise<void> => {
      const kv = getKV()
      const raw = serialize(value)
      await kv.put(key, raw, {
        expirationTtl: resolveDefaultTtl(key, options),
        expiration: options?.expiration,
        metadata: options?.metadata ?? null,
      })
    },

    has: async (key: string): Promise<boolean> => {
      const kv = getKV()
      const val = await kv.get(key, { type: "text" })
      return val !== null
    },

    delete: async (key: string): Promise<boolean> => {
      const kv = getKV()
      await kv.delete(key)
      return true
    },

    del: async (key: string): Promise<boolean> => {
      const kv = getKV()
      await kv.delete(key)
      return true
    },

    // -------------------------------------------------------------------------
    // Listing — transparent cursor pagination
    // -------------------------------------------------------------------------

    keys: async (prefix?: string): Promise<string[]> => {
      const kv = getKV()
      const keys = await listAllKeys(kv, prefix)
      return keys.map((k) => k.name)
    },

    list: async (options?: KVListOptions): Promise<KVNamespaceListResult<unknown>> => {
      const kv = getKV()
      return await kv.list({
        prefix: options?.prefix,
        limit: options?.limit ?? 1000,
        cursor: options?.cursor,
      })
    },

    clear: async (prefix?: string): Promise<void> => {
      const kv = getKV()
      const keys = await listAllKeys(kv, prefix)
      // CF KV has no bulk delete — delete concurrently
      await Promise.all(keys.map((k) => kv.delete(k.name)))
    },

    // -------------------------------------------------------------------------
    // Unstorage / NuxtHub aliases
    // -------------------------------------------------------------------------

    getItem: async <T = unknown>(key: string, options?: KVGetOptions): Promise<T | null> => {
      const kv = getKV()
      const type = options?.type ?? "json"
      const cacheTtl = options?.cacheTtl

      if (type === "json") {
        const raw = (await kv.get(key, { type: "text", cacheTtl } as any)) as string | null
        return deserialize<T>(raw)
      }

      const result = await kv.get(key, { type, cacheTtl } as any)
      return result as unknown as T | null
    },

    setItem: async (key: string, value: unknown, options?: KVSetOptions): Promise<void> => {
      const kv = getKV()
      const raw = serialize(value)
      await kv.put(key, raw, {
        expirationTtl: options?.ttl ?? options?.ex,
        expiration: options?.expiration,
        metadata: options?.metadata ?? null,
      })
    },

    hasItem: async (key: string): Promise<boolean> => {
      const kv = getKV()
      const val = await kv.get(key, { type: "text" })
      return val !== null
    },

    removeItem: async (key: string): Promise<boolean> => {
      const kv = getKV()
      await kv.delete(key)
      return true
    },

    getKeys: async (prefix?: string): Promise<string[]> => {
      const kv = getKV()
      const keys = await listAllKeys(kv, prefix)
      return keys.map((k) => k.name)
    },

    // -------------------------------------------------------------------------
    // CF-native: metadata (unstorage can't do this)
    // -------------------------------------------------------------------------

    getWithMetadata: async <T = unknown, M = unknown>(
      key: string,
      options?: KVGetOptions,
    ): Promise<{ value: T | null; metadata: M | null }> => {
      const kv = getKV()
      const type = options?.type ?? "json"
      const cacheTtl = options?.cacheTtl

      if (type === "json") {
        const { value: raw, metadata } = await kv.getWithMetadata<M>(key, {
          type: "text",
          cacheTtl,
        } as any)
        return { value: deserialize<T>(raw as string | null), metadata }
      }

      const { value, metadata } = await kv.getWithMetadata<M>(key, { type, cacheTtl } as any)
      return { value: value as unknown as T | null, metadata }
    },

    // -------------------------------------------------------------------------
    // Scoped typed map (Void kv.map parity)
    // -------------------------------------------------------------------------

    map: <T = unknown>(prefix: string): NuxtFlareKVMap<T> => {
      return createMap<T>(instance, prefix)
    },

    // -------------------------------------------------------------------------
    // Raw escape hatch
    // -------------------------------------------------------------------------

    raw: (bName?: string): KVNamespace => {
      return getKVBinding(bName || resolvedBinding, event)
    },
  }

  return instance
}

/**
 * Access a typed Cloudflare KV instance.
 *
 * @param bindingName Optional KV binding name (defaults to configured binding or 'KV')
 * @param event Optional event context
 */
export const useKV: (bindingName?: string, event?: CFEvent) => NuxtFlareKV = createKV

/** Lowercase alias for useKV. */
export const useKv: (bindingName?: string, event?: CFEvent) => NuxtFlareKV = createKV

const _defaultKV: NuxtFlareKV = createKV()
const _kvCallable = function (name?: string): NuxtFlareKV {
  if (!name) return _defaultKV
  const registered = (globalThis as any).__flare_kv_clients__?.[name]
  if (registered) return registered
  return createKV(name)
}

/**
 * Auto-imported `kv` instance for direct Cloudflare KV operations, or `kv("name")` for secondary
 * namespaces.
 */
export const kv: NuxtFlareKV & ((name?: string) => NuxtFlareKV) = new Proxy(_kvCallable as any, {
  get(_target, prop) {
    const val = (_defaultKV as any)[prop]
    return typeof val === "function" ? val.bind(_defaultKV) : val
  },
  apply(_target, _thisArg, args: [string?]) {
    return _kvCallable(args[0])
  },
})

/** Alias for getKVBinding for compatibility with nitro storage naming conventions. */
export const getKVStorage: (bindingName?: string, event?: CFEvent) => KVNamespace = getKVBinding
