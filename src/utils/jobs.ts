import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredJob {
  name: string
  file: string
  importPath: string
}

/** Searches across all Nuxt layers for background job files inside `server/jobs/`. */
export function findJobFiles(
  layers: readonly LayerLike[],
  dirName = "server/jobs",
): DiscoveredJob[] {
  const jobsMap = new Map<string, DiscoveredJob>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      const jobsDir = resolve(baseDir, dirName)
      if (!existsSync(jobsDir)) continue

      try {
        const entries = readdirSync(jobsDir)
        for (const entry of entries) {
          const fullPath = join(jobsDir, entry)
          const stat = statSync(fullPath)
          if (
            stat.isFile() &&
            (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs"))
          ) {
            if (entry.endsWith(".d.ts")) continue
            const ext = extname(entry)
            const name = basename(entry, ext)
            const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
            jobsMap.set(name, { name, file: fullPath, importPath })
          }
        }
      } catch {}
    }
  }

  return Array.from(jobsMap.values())
}
