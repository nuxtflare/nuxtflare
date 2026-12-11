import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredDurableObject {
  name: string
  className: string
  bindingName: string
  file: string
  importPath: string
}

function toPascalCase(str: string): string {
  return str
    .replace(/[-_](\w)/g, (_, c) => c.toUpperCase())
    .replace(/^(\w)/, (_, c) => c.toUpperCase())
}

function toConstantCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/[-\s]/g, "_")
    .toUpperCase()
}

/** Searches across all Nuxt layers for Durable Object definition files. */
export function findDurableObjectFiles(
  layers: readonly LayerLike[],
  customDir?: string,
): DiscoveredDurableObject[] {
  const doMap = new Map<string, DiscoveredDurableObject>()
  const candidateDirs = customDir ? [customDir] : ["server/do"]

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      for (const relDir of candidateDirs) {
        const fullDir = resolve(baseDir, relDir)
        if (!existsSync(fullDir)) continue

        try {
          const entries = readdirSync(fullDir)
          for (const entry of entries) {
            const fullPath = join(fullDir, entry)
            const stat = statSync(fullPath)
            if (
              stat.isFile() &&
              (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs"))
            ) {
              if (entry.endsWith(".d.ts")) continue
              const ext = extname(entry)
              const rawName = basename(entry, ext)
              const name = rawName.replace(/\.do$/, "")

              const pascal = toPascalCase(name)
              const className = pascal.endsWith("DO") ? pascal : `${pascal}DO`
              const bindingName = toConstantCase(name)
              const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")

              doMap.set(name, {
                name,
                className,
                bindingName,
                file: fullPath,
                importPath,
              })
            }
          }
        } catch {}
      }
    }
  }

  return Array.from(doMap.values())
}
