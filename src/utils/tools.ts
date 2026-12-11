import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredTool {
  /** Export name derived from the filename, e.g. `search-docs` → `searchDocs` */
  name: string
  /** Absolute path to the source file */
  file: string
  /** Importable path without extension (backslashes replaced with forward slashes) */
  importPath: string
}

function toCamelCase(str: string): string {
  return str.replace(/[-_](\w)/g, (_, c: string) => c.toUpperCase())
}

/**
 * Searches across all Nuxt layers for tool definition files inside `server/tools/`. Each `.ts` /
 * `.js` / `.mjs` file should export one or more `defineTool(...)` calls as named exports. All named
 * exports are automatically registered in the global tool registry.
 *
 * @example
 *   // server/tools/search.ts
 *   export const searchDocs = defineTool({ ... })
 *   export const searchUsers = defineTool({ ... })
 */
export function findToolFiles(layers: readonly LayerLike[], customDir?: string): DiscoveredTool[] {
  const toolsMap = new Map<string, DiscoveredTool>()
  const candidateDirs = customDir ? [customDir] : ["server/tools"]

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
              const name = toCamelCase(rawName)
              const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
              // Layer override: later layers win over earlier ones for same filename
              toolsMap.set(rawName, { name, file: fullPath, importPath })
            }
          }
        } catch {}
      }
    }
  }

  return Array.from(toolsMap.values())
}
