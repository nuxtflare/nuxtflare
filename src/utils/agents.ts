import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredAgent {
  name: string
  file: string
  importPath: string
}

/** Searches across all Nuxt layers for edge agent definition files inside `server/agents/`. */
export function findAgentFiles(
  layers: readonly LayerLike[],
  dirName = "server/agents",
): DiscoveredAgent[] {
  const agentsMap = new Map<string, DiscoveredAgent>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      const agentsDir = resolve(baseDir, dirName)
      if (!existsSync(agentsDir)) continue

      try {
        const entries = readdirSync(agentsDir)
        for (const entry of entries) {
          const fullPath = join(agentsDir, entry)
          const stat = statSync(fullPath)
          if (
            stat.isFile() &&
            (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs"))
          ) {
            if (entry.endsWith(".d.ts")) continue
            const ext = extname(entry)
            const name = basename(entry, ext)
            const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
            agentsMap.set(name, { name, file: fullPath, importPath })
          }
        }
      } catch {}
    }
  }

  return Array.from(agentsMap.values())
}
