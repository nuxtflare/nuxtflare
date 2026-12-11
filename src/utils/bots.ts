import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredBot {
  /**
   * Name of the bot derived from the filename e.g. "telegram" from "telegram.ts" or
   * "telegram.post.ts"
   */
  name: string
  /** Absolute path to the source file */
  file: string
  /** Importable path without extension */
  importPath: string
  /** Webhook route URL, e.g. "/api/bots/telegram" */
  route: string
}

export interface BotDiscoveryOptions {
  dir?: string
  path?: string
}

/**
 * Searches across all Nuxt layers for edge bot & webhook definition files inside `server/bots/` or
 * `server/bot/`. Automatically registers each file as a webhook handler mounted at
 * `/api/bots/<name>`.
 */
export function findBotFiles(
  layers: readonly LayerLike[],
  options?: BotDiscoveryOptions,
): DiscoveredBot[] {
  const botsMap = new Map<string, DiscoveredBot>()
  const candidateDirs = options?.dir ? [options.dir] : ["server/bots", "server/bot"]
  const basePath = (options?.path || "/api/bots").replace(/\/$/, "")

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
              let rawName = basename(entry, ext)
              // Strip standard method extensions e.g. telegram.post.ts -> telegram
              rawName = rawName.replace(/\.(post|get|put|delete|patch)$/i, "")
              const name = rawName.toLowerCase()
              const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
              const route = `${basePath}/${name}`

              botsMap.set(name, {
                name,
                file: fullPath,
                importPath,
                route,
              })
            }
          }
        } catch {}
      }
    }
  }

  return Array.from(botsMap.values())
}
