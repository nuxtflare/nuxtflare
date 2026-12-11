import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"

import { extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredScheduledTask {
  name: string
  file: string
  importPath: string
  cron?: string
  description?: string
}

/**
 * Searches across all Nuxt layers for scheduled task definitions inside `server/tasks/` or
 * `server/cron/`. Detects cron expressions declared in `defineScheduledTask({ cron: "...", ...
 * })`.
 */
export function findScheduledTasks(
  layers: readonly LayerLike[],
  dirNames: string[] = ["server/tasks", "server/cron"],
): DiscoveredScheduledTask[] {
  const tasksMap = new Map<string, DiscoveredScheduledTask>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      for (const dirName of dirNames) {
        const tasksDir = resolve(baseDir, dirName)
        if (!existsSync(tasksDir)) continue

        try {
          scanDirectory(tasksDir, tasksDir, tasksMap)
        } catch {}
      }
    }
  }

  return Array.from(tasksMap.values())
}

function scanDirectory(
  currentDir: string,
  rootDir: string,
  map: Map<string, DiscoveredScheduledTask>,
) {
  const entries = readdirSync(currentDir)
  for (const entry of entries) {
    const fullPath = join(currentDir, entry)
    const stat = statSync(fullPath)

    if (stat.isDirectory()) {
      scanDirectory(fullPath, rootDir, map)
      continue
    }

    if (
      stat.isFile() &&
      (entry.endsWith(".ts") || entry.endsWith(".js") || entry.endsWith(".mjs"))
    ) {
      if (entry.endsWith(".d.ts")) continue

      // Derive task name relative to rootDir, e.g. "cleanup" or "sync/users"
      const relPath = fullPath.slice(rootDir.length + 1).replace(/\\/g, "/")
      const ext = extname(relPath)
      const taskName = relPath.slice(0, -ext.length).replace(/\//g, ":")

      let cron: string | undefined
      let description: string | undefined

      try {
        const content = readFileSync(fullPath, "utf8")
        // Match cron: "*/15 * * * *" or cron: '0 0 * * *'
        const cronMatch = content.match(/cron:\s*["']([^"']+)["']/)
        if (cronMatch) {
          cron = cronMatch[1]
        }
        // Match description: "..."
        const descMatch = content.match(/description:\s*["']([^"']+)["']/)
        if (descMatch) {
          description = descMatch[1]
        }
      } catch {}

      const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
      map.set(taskName, {
        name: taskName,
        file: fullPath,
        importPath,
        cron,
        description,
      })
    }
  }
}
