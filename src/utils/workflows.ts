import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredWorkflow {
  name: string
  file: string
  importPath: string
}

/** Searches across all Nuxt layers for workflow definition files inside `server/workflows/`. */
export function findWorkflowFiles(
  layers: readonly LayerLike[],
  dirName = "server/workflows",
): DiscoveredWorkflow[] {
  const workflowsMap = new Map<string, DiscoveredWorkflow>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      const workflowsDir = resolve(baseDir, dirName)
      if (!existsSync(workflowsDir)) continue

      try {
        const entries = readdirSync(workflowsDir)
        for (const entry of entries) {
          const fullPath = join(workflowsDir, entry)
          const stat = statSync(fullPath)
          if (
            stat.isFile() &&
            (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs"))
          ) {
            if (entry.endsWith(".d.ts")) continue
            const ext = extname(entry)
            const name = basename(entry, ext)
            const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
            workflowsMap.set(name, { name, file: fullPath, importPath })
          }
        }
      } catch {}
    }
  }

  return Array.from(workflowsMap.values())
}
