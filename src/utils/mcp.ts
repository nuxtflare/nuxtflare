import { existsSync, readdirSync, statSync } from "node:fs"

import { basename, extname, join, resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

export interface DiscoveredMcpServer {
  /** Name of the MCP server, e.g. "default" for index/mcp.ts, or "db" from "db.ts" */
  name: string
  /** Absolute path to the source file */
  file: string
  /** Importable path without extension */
  importPath: string
  /** Webhook route URL, e.g. "/mcp" or "/mcp/db" */
  route: string
}

export interface McpDiscoveryOptions {
  dir?: string
  path?: string
}

/**
 * Searches across all Nuxt layers for Model Context Protocol (MCP) server definition files.
 *
 * Supported conventions:
 *
 * - `server/mcp.ts` -> `/mcp`
 * - `server/mcp/index.ts` -> `/mcp`
 * - `server/mcp/<name>.ts` -> `/mcp/<name>`
 */
export function findMcpFiles(
  layers: readonly LayerLike[],
  options?: McpDiscoveryOptions,
): DiscoveredMcpServer[] {
  const mcpMap = new Map<string, DiscoveredMcpServer>()
  const candidateDirs = options?.dir ? [options.dir] : ["server/mcp"]
  const basePath = (options?.path || "/mcp").replace(/\/$/, "")

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      // 1. Single file: server/mcp.ts
      const singleFile = resolve(baseDir, "server/mcp.ts")
      if (existsSync(singleFile)) {
        const importPath = singleFile.replace(/\\/g, "/").replace(/\.ts$/, "")
        mcpMap.set("default", {
          name: "default",
          file: singleFile,
          importPath,
          route: basePath || "/mcp",
        })
      }

      // 2. Directory: server/mcp/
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
              rawName = rawName.replace(/\.(post|get|put|delete|patch)$/i, "")
              const isIndex = rawName === "index"
              const name = isIndex ? "default" : rawName.toLowerCase()
              const importPath = fullPath.replace(/\\/g, "/").replace(/\.(ts|js|mjs)$/, "")
              const route = isIndex ? basePath || "/mcp" : `${basePath}/${name}`

              mcpMap.set(name, {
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

  return Array.from(mcpMap.values())
}
