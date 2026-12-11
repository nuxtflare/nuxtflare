import { existsSync, readdirSync } from "node:fs"

import { resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"

/**
 * Searches across all Nuxt layers for inbound email handler files:
 *
 * - Server/email.ts
 * - Server/email/index.ts
 * - Server/email/incoming.ts
 * - Server/email/*.ts
 */
export function findEmailHandlerFiles(layers: readonly LayerLike[], customDir?: string): string[] {
  const handlerFiles = new Set<string>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)

    for (const baseDir of baseDirs) {
      if (customDir) {
        const customPath = resolve(baseDir, customDir)
        if (existsSync(customPath)) {
          if (
            customPath.endsWith(".ts") ||
            customPath.endsWith(".js") ||
            customPath.endsWith(".mjs")
          ) {
            handlerFiles.add(customPath)
          } else {
            try {
              for (const file of readdirSync(customPath)) {
                if (
                  (file.endsWith(".ts") || file.endsWith(".js") || file.endsWith(".mjs")) &&
                  !file.endsWith(".d.ts")
                ) {
                  handlerFiles.add(resolve(customPath, file))
                }
              }
            } catch {}
          }
        }
      }

      // 1. server/email.ts
      const emailFile = resolve(baseDir, "server/email.ts")
      if (existsSync(emailFile)) {
        handlerFiles.add(emailFile)
      }

      // 2. server/email/index.ts
      const emailIndexFile = resolve(baseDir, "server/email/index.ts")
      if (existsSync(emailIndexFile)) {
        handlerFiles.add(emailIndexFile)
      }

      // 3. server/email/incoming.ts
      const emailIncomingFile = resolve(baseDir, "server/email/incoming.ts")
      if (existsSync(emailIncomingFile)) {
        handlerFiles.add(emailIncomingFile)
      }

      // 4. server/email/*.ts
      const emailDir = resolve(baseDir, "server/email")
      if (existsSync(emailDir)) {
        try {
          const files = readdirSync(emailDir)
          for (const file of files) {
            if (
              (file.endsWith(".ts") || file.endsWith(".js") || file.endsWith(".mjs")) &&
              !file.endsWith(".d.ts") &&
              file !== "index.ts" &&
              file !== "incoming.ts"
            ) {
              handlerFiles.add(resolve(emailDir, file))
            }
          }
        } catch {}
      }
    }
  }

  return Array.from(handlerFiles)
}
