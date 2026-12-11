import { existsSync, readdirSync, statSync } from "node:fs"

import { resolve } from "pathe"

import { resolveBindingName } from "./bindings"
import type { LayerLike } from "./drizzle.js"
import { extractStaticNumberProp, extractStaticStringProp } from "./static-prop"

export interface DiscoveredVectorize {
  name: string
  isPrimary: boolean
  binding: string
  indexName: string
  filePath?: string
  dimensions?: number
  metric?: "cosine" | "euclidean" | "dot-product"
  description?: string
}

function toUpperEnvKey(name: string): string {
  return name.toUpperCase().replace(/[^A-Z0-9]/g, "_")
}

/**
 * Discovers file-based Vectorize index definitions in `flare/vectorize/*.ts`.
 *
 * - `flare/vectorize/index.ts` or `flare/vectorize/default.ts` → primary `VECTORIZE` binding
 * - `flare/vectorize/<name>.ts` → secondary `<NAME>_VECTORIZE` binding (auto-imports
 *   `vectorize<Name>`)
 */
export function discoverVectorize(
  layers: readonly LayerLike[],
  options?: any,
): DiscoveredVectorize[] {
  const indexes = new Map<string, DiscoveredVectorize>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const vecDir = resolve(baseDir, "flare/vectorize")
      if (!existsSync(vecDir) || !statSync(vecDir).isDirectory()) continue

      let entries: string[] = []
      try {
        entries = readdirSync(vecDir)
      } catch {
        continue
      }

      for (const file of entries) {
        if ((!file.endsWith(".ts") && !file.endsWith(".js")) || file.endsWith(".d.ts")) continue
        const filePath = resolve(vecDir, file)
        if (!statSync(filePath).isFile()) continue

        const baseName = file.replace(/\.(ts|js)$/, "")
        const isPrimary = baseName === "index" || baseName === "default"
        const key = isPrimary ? "default" : baseName.toLowerCase()

        if (indexes.has(key)) continue

        const dimensions = extractStaticNumberProp(filePath, "dimensions")
        const rawMetric = extractStaticStringProp(filePath, "metric")
        const metric =
          rawMetric === "cosine" || rawMetric === "euclidean" || rawMetric === "dot-product"
            ? rawMetric
            : undefined
        const description = extractStaticStringProp(filePath, "description")

        if (isPrimary) {
          const binding =
            extractStaticStringProp(filePath, "binding") || resolveBindingName("vectorize")
          const indexName =
            extractStaticStringProp(filePath, "indexName") ||
            process.env.FLARE_VECTORIZE_INDEX ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`

          indexes.set("default", {
            name: "default",
            isPrimary: true,
            binding,
            indexName,
            filePath,
            dimensions,
            metric,
            description,
          })
        } else {
          const upper = toUpperEnvKey(baseName)
          const binding =
            extractStaticStringProp(filePath, "binding") ||
            process.env[`VECTORIZE_${upper}_BINDING`] ||
            `${upper}_VECTORIZE`
          const indexName =
            extractStaticStringProp(filePath, "indexName") ||
            process.env[`VECTORIZE_${upper}_INDEX`] ||
            baseName.toLowerCase()

          indexes.set(key, {
            name: baseName,
            isPrimary: false,
            binding,
            indexName,
            filePath,
            dimensions,
            metric,
            description,
          })
        }
      }
    }
  }

  // Merge options.vectorize (string[] or Record)
  const vecOpt = options?.vectorize
  if (Array.isArray(vecOpt)) {
    for (const item of vecOpt) {
      if (!item || typeof item !== "string") continue
      const isPrimary = item === "default"
      const key = item.toLowerCase()
      if (!indexes.has(key)) {
        if (isPrimary) {
          const binding = resolveBindingName("vectorize")
          const indexName =
            process.env.FLARE_VECTORIZE_INDEX ||
            `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
          indexes.set("default", { name: "default", isPrimary: true, binding, indexName })
        } else {
          const upper = toUpperEnvKey(item)
          const binding = process.env[`VECTORIZE_${upper}_BINDING`] || `${upper}_VECTORIZE`
          const indexName = process.env[`VECTORIZE_${upper}_INDEX`] || item.toLowerCase()
          indexes.set(key, { name: item, isPrimary: false, binding, indexName })
        }
      }
    }
  } else if (vecOpt && typeof vecOpt === "object") {
    for (const [name, cfg] of Object.entries(vecOpt)) {
      if (!cfg) continue
      const conf = typeof cfg === "object" ? (cfg as Record<string, any>) : {}
      const isPrimary = name === "default"
      const key = name.toLowerCase()
      const existing = indexes.get(key)
      if (existing) {
        if (conf.binding) existing.binding = conf.binding
        if (conf.indexName) existing.indexName = conf.indexName
        if (conf.dimensions !== undefined) existing.dimensions = conf.dimensions
        if (conf.metric) existing.metric = conf.metric
        if (conf.description) existing.description = conf.description
      } else if (isPrimary) {
        const binding = conf.binding || resolveBindingName("vectorize")
        const indexName =
          conf.indexName ||
          process.env.FLARE_VECTORIZE_INDEX ||
          `${binding.toLowerCase().replace(/[^a-z0-9-]/g, "-")}-local-dev`
        indexes.set("default", {
          name: "default",
          isPrimary: true,
          binding,
          indexName,
          dimensions: conf.dimensions,
          metric: conf.metric,
          description: conf.description,
        })
      } else {
        const upper = toUpperEnvKey(name)
        const binding =
          conf.binding || process.env[`VECTORIZE_${upper}_BINDING`] || `${upper}_VECTORIZE`
        const indexName =
          conf.indexName || process.env[`VECTORIZE_${upper}_INDEX`] || name.toLowerCase()
        indexes.set(key, {
          name,
          isPrimary: false,
          binding,
          indexName,
          dimensions: conf.dimensions,
          metric: conf.metric,
          description: conf.description,
        })
      }
    }
  }

  return Array.from(indexes.values())
}
