import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"

import { join, relative, resolve } from "pathe"

import type { LayerLike } from "./drizzle"

export interface DiscoveredMailTemplate {
  /** Normalized template name, e.g. "welcome" or "auth/reset" */
  name: string
  /** File extension: "md" | "html" | "ts" | "js" */
  ext: "md" | "html" | "ts" | "js"
  /** Absolute path to the template file */
  filePath: string
}

export interface DiscoveredMail {
  /** Path to `flare/mail/index.ts` (or `.js`) if present */
  configFile?: string
  /** Discovered template files under `flare/mail/templates/` */
  templates: DiscoveredMailTemplate[]
}

/**
 * Discovers `flare/mail/index.ts` and `flare/mail/templates/` (`.md`, `.html`, `.ts`, `.js`) across
 * all Nuxt layers.
 */
export function discoverMail(layers: readonly LayerLike[]): DiscoveredMail {
  let configFile: string | undefined
  const templateMap = new Map<string, DiscoveredMailTemplate>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const mailDir = resolve(baseDir, "flare/mail")
      if (!existsSync(mailDir) || !statSync(mailDir).isDirectory()) continue

      if (!configFile) {
        for (const candidate of ["index.ts", "index.js"]) {
          const p = resolve(mailDir, candidate)
          if (existsSync(p) && statSync(p).isFile()) {
            configFile = p
            break
          }
        }
      }

      const templatesDir = resolve(mailDir, "templates")
      if (!existsSync(templatesDir) || !statSync(templatesDir).isDirectory()) continue

      const walk = (dir: string) => {
        let entries: string[] = []
        try {
          entries = readdirSync(dir)
        } catch {
          return
        }
        for (const entry of entries) {
          const fullPath = join(dir, entry)
          let st
          try {
            st = statSync(fullPath)
          } catch {
            continue
          }
          if (st.isDirectory()) {
            walk(fullPath)
            continue
          }
          if (!st.isFile() || entry.endsWith(".d.ts")) continue
          const match = entry.match(/\.(md|html|ts|js)$/)
          if (!match) continue

          const ext = match[1] as "md" | "html" | "ts" | "js"
          const rel = relative(templatesDir, fullPath).replace(/\\/g, "/")
          const name = rel.replace(/\.(md|html|ts|js)$/, "")
          if (!templateMap.has(name)) {
            templateMap.set(name, { name, ext, filePath: fullPath })
          }
        }
      }

      walk(templatesDir)
    }
  }

  return {
    configFile,
    templates: Array.from(templateMap.values()),
  }
}

/** Reads a file's UTF-8 content safely for build-time template bundling. */
export function readMailTemplateContent(filePath: string): string {
  return readFileSync(filePath, "utf-8")
}
