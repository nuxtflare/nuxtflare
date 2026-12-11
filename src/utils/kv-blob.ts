import { existsSync, readdirSync, statSync } from "node:fs"

import { resolve } from "pathe"

import { resolveBindingName } from "./bindings"
import type { LayerLike } from "./drizzle"
import { extractStaticStringProp } from "./static-prop"

export type { LayerLike }

export interface DiscoveredKV {
  name: string
  isPrimary: boolean
  binding: string
  id: string
  filePath?: string
}

export interface DiscoveredBlob {
  name: string
  isPrimary: boolean
  binding: string
  bucketName: string
  filePath?: string
}

const STORAGE_OPTION_KEYS = new Set([
  "binding",
  "prefix",
  "cdnUrl",
  "maxSize",
  "allowedTypes",
  "scope",
  "defaultAccess",
  "allowAnonymousUploads",
  "images",
  "ui",
  "uiImage",
])

function toUpperEnvKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9_]/g, "_")
}

/**
 * Discovers all KV namespaces from:
 *
 * 1. `kv/` folder (`kv/index.ts` or `kv/default.ts` = primary, `kv/<name>.ts` = secondary)
 * 2. Environment variables (`KV_<NAME>_ID` / `FLARE_KV_<NAME>_ID`)
 * 3. `options.kv` in `nuxt.config.ts` (`true`, `string[]`, or `Record<string, ...>`)
 * 4. Built-in modules that require primary `KV` (`cache`, `auth`, `realtime`, etc.)
 */
export function discoverKVs(layers: readonly LayerLike[], options?: any): DiscoveredKV[] {
  const kvs = new Map<string, DiscoveredKV>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const kvDir = resolve(baseDir, "flare/kv")
      if (!existsSync(kvDir) || !statSync(kvDir).isDirectory()) continue

      let entries: string[] = []
      try {
        entries = readdirSync(kvDir)
      } catch {
        continue
      }

      for (const file of entries) {
        if ((!file.endsWith(".ts") && !file.endsWith(".js")) || file.endsWith(".d.ts")) continue
        const filePath = resolve(kvDir, file)
        if (!statSync(filePath).isFile()) continue

        const baseName = file.replace(/\.(ts|js)$/, "")
        const isPrimary = baseName === "index" || baseName === "default"
        const key = isPrimary ? "default" : baseName.toLowerCase()

        if (kvs.has(key)) continue

        if (isPrimary) {
          const binding = extractStaticStringProp(filePath, "binding") || resolveBindingName("kv")
          const id =
            extractStaticStringProp(filePath, "id") ||
            process.env.FLARE_KV_ID ||
            process.env.KV_ID ||
            `${binding}_LOCAL_DEV`
          kvs.set("default", {
            name: "default",
            isPrimary: true,
            binding,
            id,
            filePath,
          })
        } else {
          const upper = toUpperEnvKey(baseName)
          const binding =
            extractStaticStringProp(filePath, "binding") ||
            process.env[`KV_${upper}_BINDING`] ||
            `${upper}_KV`
          const id =
            extractStaticStringProp(filePath, "id") ||
            process.env[`KV_${upper}_ID`] ||
            process.env[`FLARE_KV_${upper}_ID`] ||
            `${binding}_LOCAL_DEV`
          kvs.set(key, {
            name: baseName,
            isPrimary: false,
            binding,
            id,
            filePath,
          })
        }
      }
    }
  }

  // 2. Zero-config env discovery: KV_<NAME>_ID or FLARE_KV_<NAME>_ID
  for (const [envKey, envVal] of Object.entries(process.env)) {
    if (!envVal) continue
    const match = envKey.match(/^(?:FLARE_)?KV_([A-Z0-9_]+)_ID$/)
    if (!match) continue
    const upper = match[1]!
    if (upper === "DEFAULT" || upper === "CACHE") continue
    const name = upper.toLowerCase()
    if (!kvs.has(name)) {
      const binding = process.env[`KV_${upper}_BINDING`] || `${upper}_KV`
      kvs.set(name, {
        name,
        isPrimary: false,
        binding,
        id: envVal,
      })
    }
  }

  // 3. Merge options.kv (boolean, string[], or Record)
  const kvOpt = options?.kv
  if (Array.isArray(kvOpt)) {
    for (const item of kvOpt) {
      if (!item || typeof item !== "string") continue
      const isPrimary = item === "default"
      const key = item.toLowerCase()
      if (!kvs.has(key)) {
        if (isPrimary) {
          const binding = resolveBindingName("kv")
          const id = process.env.FLARE_KV_ID || process.env.KV_ID || `${binding}_LOCAL_DEV`
          kvs.set("default", { name: "default", isPrimary: true, binding, id })
        } else {
          const upper = toUpperEnvKey(item)
          const binding = process.env[`KV_${upper}_BINDING`] || `${upper}_KV`
          const id =
            process.env[`KV_${upper}_ID`] ||
            process.env[`FLARE_KV_${upper}_ID`] ||
            `${binding}_LOCAL_DEV`
          kvs.set(key, { name: item, isPrimary: false, binding, id })
        }
      }
    }
  } else if (kvOpt && typeof kvOpt === "object") {
    for (const [name, cfg] of Object.entries(kvOpt)) {
      if (!cfg) continue
      const conf = typeof cfg === "object" ? (cfg as Record<string, any>) : {}
      const isPrimary = name === "default"
      const key = name.toLowerCase()
      const existing = kvs.get(key)
      if (existing) {
        if (conf.binding) existing.binding = conf.binding
        if (conf.id) existing.id = conf.id
      } else if (isPrimary) {
        const binding = conf.binding || resolveBindingName("kv")
        const id = conf.id || process.env.FLARE_KV_ID || process.env.KV_ID || `${binding}_LOCAL_DEV`
        kvs.set("default", { name: "default", isPrimary: true, binding, id })
      } else {
        const upper = toUpperEnvKey(name)
        const binding = conf.binding || process.env[`KV_${upper}_BINDING`] || `${upper}_KV`
        const id =
          conf.id ||
          process.env[`KV_${upper}_ID`] ||
          process.env[`FLARE_KV_${upper}_ID`] ||
          `${binding}_LOCAL_DEV`
        kvs.set(key, { name, isPrimary: false, binding, id })
      }
    }
  }

  // 4. Primary KV when kv: true or built-in modules require it
  const needsPrimaryKV = Boolean(
    kvOpt === true ||
    options?.cache ||
    options?.auth ||
    options?.realtime ||
    options?.ratelimit ||
    options?.agents ||
    options?.multitenant,
  )
  if (needsPrimaryKV && !kvs.has("default")) {
    const binding = resolveBindingName("kv")
    const id = process.env.FLARE_KV_ID || process.env.KV_ID || `${binding}_LOCAL_DEV`
    kvs.set("default", { name: "default", isPrimary: true, binding, id })
  }

  return Array.from(kvs.values())
}

/**
 * Discovers all R2 Blob buckets from:
 *
 * 1. `blob/` folder (`blob/index.ts` or `blob/default.ts` = primary, `blob/<name>.ts` = secondary)
 * 2. Environment variables (`BLOB_<NAME>_BUCKET` / `R2_<NAME>_BUCKET`)
 * 3. `options.blob` in `nuxt.config.ts` (`true`, `StorageOptions`, `string[]`, or `Record`)
 * 4. Built-in modules that require primary `BLOB` (`options.r2`)
 */
export function discoverBlobs(layers: readonly LayerLike[], options?: any): DiscoveredBlob[] {
  const blobs = new Map<string, DiscoveredBlob>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const blobDir = resolve(baseDir, "flare/blob")
      if (!existsSync(blobDir) || !statSync(blobDir).isDirectory()) continue

      let entries: string[] = []
      try {
        entries = readdirSync(blobDir)
      } catch {
        continue
      }

      for (const file of entries) {
        if ((!file.endsWith(".ts") && !file.endsWith(".js")) || file.endsWith(".d.ts")) continue
        const filePath = resolve(blobDir, file)
        if (!statSync(filePath).isFile()) continue

        const baseName = file.replace(/\.(ts|js)$/, "")
        const isPrimary = baseName === "index" || baseName === "default"
        const key = isPrimary ? "default" : baseName.toLowerCase()

        if (blobs.has(key)) continue

        if (isPrimary) {
          const binding = extractStaticStringProp(filePath, "binding") || resolveBindingName("blob")
          const bucketName =
            extractStaticStringProp(filePath, "bucket") ||
            process.env.FLARE_BLOB_BUCKET ||
            process.env.BLOB_NAME ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          blobs.set("default", {
            name: "default",
            isPrimary: true,
            binding,
            bucketName,
            filePath,
          })
        } else {
          const upper = toUpperEnvKey(baseName)
          const binding =
            extractStaticStringProp(filePath, "binding") ||
            process.env[`BLOB_${upper}_BINDING`] ||
            process.env[`R2_${upper}_BINDING`] ||
            `${upper}_BLOB`
          const bucketName =
            extractStaticStringProp(filePath, "bucket") ||
            process.env[`BLOB_${upper}_BUCKET`] ||
            process.env[`R2_${upper}_BUCKET`] ||
            process.env[`FLARE_BLOB_${upper}_BUCKET`] ||
            `${baseName.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          blobs.set(key, {
            name: baseName,
            isPrimary: false,
            binding,
            bucketName,
            filePath,
          })
        }
      }
    }
  }

  // 2. Zero-config env discovery: BLOB_<NAME>_BUCKET or R2_<NAME>_BUCKET
  for (const [envKey, envVal] of Object.entries(process.env)) {
    if (!envVal) continue
    const match = envKey.match(/^(?:FLARE_)?(?:BLOB|R2)_([A-Z0-9_]+)_BUCKET$/)
    if (!match) continue
    const upper = match[1]!
    if (upper === "DEFAULT") continue
    const name = upper.toLowerCase()
    if (!blobs.has(name)) {
      const binding =
        process.env[`BLOB_${upper}_BINDING`] ||
        process.env[`R2_${upper}_BINDING`] ||
        `${upper}_BLOB`
      blobs.set(name, {
        name,
        isPrimary: false,
        binding,
        bucketName: envVal,
      })
    }
  }

  // 3. Merge options.blob
  const blobOpt = options?.blob
  let hasFlatStorageOpts = false
  if (Array.isArray(blobOpt)) {
    for (const item of blobOpt) {
      if (!item || typeof item !== "string") continue
      const isPrimary = item === "default"
      const key = item.toLowerCase()
      if (!blobs.has(key)) {
        if (isPrimary) {
          const binding = resolveBindingName("blob")
          const bucketName =
            process.env.FLARE_BLOB_BUCKET ||
            process.env.BLOB_NAME ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          blobs.set("default", { name: "default", isPrimary: true, binding, bucketName })
        } else {
          const upper = toUpperEnvKey(item)
          const binding = process.env[`BLOB_${upper}_BINDING`] || `${upper}_BLOB`
          const bucketName =
            process.env[`BLOB_${upper}_BUCKET`] ||
            process.env[`R2_${upper}_BUCKET`] ||
            `${item.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          blobs.set(key, { name: item, isPrimary: false, binding, bucketName })
        }
      }
    }
  } else if (blobOpt && typeof blobOpt === "object") {
    for (const [name, cfg] of Object.entries(blobOpt)) {
      if (STORAGE_OPTION_KEYS.has(name)) {
        hasFlatStorageOpts = true
        continue
      }
      if (!cfg) continue
      const conf = typeof cfg === "object" ? (cfg as Record<string, any>) : {}
      const isPrimary = name === "default"
      const key = name.toLowerCase()
      const existing = blobs.get(key)
      if (existing) {
        if (conf.binding) existing.binding = conf.binding
        if (conf.bucket) existing.bucketName = conf.bucket
      } else if (isPrimary) {
        const binding = conf.binding || resolveBindingName("blob")
        const bucketName =
          conf.bucket ||
          process.env.FLARE_BLOB_BUCKET ||
          process.env.BLOB_NAME ||
          `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
        blobs.set("default", { name: "default", isPrimary: true, binding, bucketName })
      } else {
        const upper = toUpperEnvKey(name)
        const binding = conf.binding || process.env[`BLOB_${upper}_BINDING`] || `${upper}_BLOB`
        const bucketName =
          conf.bucket ||
          process.env[`BLOB_${upper}_BUCKET`] ||
          process.env[`R2_${upper}_BUCKET`] ||
          `${name.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
        blobs.set(key, { name, isPrimary: false, binding, bucketName })
      }
    }
  }

  // 4. Primary BLOB when blob: true, flat StorageOptions, r2, or storage is enabled
  const needsPrimaryBlob = Boolean(
    blobOpt === true || hasFlatStorageOpts || options?.r2 || (options as any)?.storage,
  )
  if (needsPrimaryBlob && !blobs.has("default")) {
    const binding = resolveBindingName(
      "blob",
      typeof blobOpt === "object" && !Array.isArray(blobOpt) ? blobOpt.binding : undefined,
    )
    const bucketName =
      process.env.FLARE_BLOB_BUCKET ||
      process.env.BLOB_NAME ||
      `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
    blobs.set("default", { name: "default", isPrimary: true, binding, bucketName })
  }

  return Array.from(blobs.values())
}

/** Discovers `flare/pwa.ts` (or `flare/pwa/index.ts`) across Nuxt layers. */
export function discoverPwaFile(layers: readonly LayerLike[]): string | undefined {
  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      for (const rel of [
        "flare/pwa.ts",
        "flare/pwa.js",
        "flare/pwa/index.ts",
        "flare/pwa/index.js",
      ]) {
        const filePath = resolve(baseDir, rel)
        if (existsSync(filePath) && statSync(filePath).isFile()) {
          return filePath
        }
      }
    }
  }
  return undefined
}
