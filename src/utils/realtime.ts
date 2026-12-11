import { existsSync, readdirSync, statSync } from "node:fs"

import { resolve } from "pathe"

import type { LayerLike } from "./drizzle.js"
import {
  extractStaticBooleanProp,
  extractStaticNumberProp,
  extractStaticStringProp,
} from "./static-prop"

export interface DiscoveredRoom {
  name: string
  isDefault: boolean
  pattern: string
  filePath: string
  presence?: boolean
  history?: number
  auth?: "required" | "optional" | "none" | boolean
  maxConnections?: number
  heartbeatInterval?: number
}

/**
 * Discovers file-based realtime room definitions in `flare/realtime/*.ts`.
 *
 * - `flare/realtime/index.ts` or `default.ts` → default room settings (`pattern: "*"`)
 * - `flare/realtime/<name>.ts` → per-room settings (e.g. `chat.ts`)
 */
export function discoverRealtimeRooms(layers: readonly LayerLike[]): DiscoveredRoom[] {
  const rooms = new Map<string, DiscoveredRoom>()

  for (const layer of layers) {
    const baseDirs = new Set<string>()
    if (layer.config?.rootDir) baseDirs.add(layer.config.rootDir)
    if (layer.cwd) baseDirs.add(layer.cwd)
    if (layer.config?.srcDir) baseDirs.add(layer.config.srcDir)

    for (const baseDir of baseDirs) {
      const realtimeDir = resolve(baseDir, "nuxtflare/realtime")
      if (!existsSync(realtimeDir) || !statSync(realtimeDir).isDirectory()) continue

      let entries: string[] = []
      try {
        entries = readdirSync(realtimeDir)
      } catch {
        continue
      }

      for (const file of entries) {
        if ((!file.endsWith(".ts") && !file.endsWith(".js")) || file.endsWith(".d.ts")) continue
        const filePath = resolve(realtimeDir, file)
        if (!statSync(filePath).isFile()) continue

        const baseName = file.replace(/\.(ts|js)$/, "")
        const isDefault = baseName === "index" || baseName === "default"
        const key = isDefault ? "default" : baseName.toLowerCase()

        if (rooms.has(key)) continue

        const pattern = extractStaticStringProp(filePath, "pattern") || (isDefault ? "*" : baseName)
        const presence = extractStaticBooleanProp(filePath, "presence")
        const history = extractStaticNumberProp(filePath, "history")
        const maxConnections = extractStaticNumberProp(filePath, "maxConnections")
        const heartbeatInterval = extractStaticNumberProp(filePath, "heartbeatInterval")

        const authStr = extractStaticStringProp(filePath, "auth")
        const authBool = extractStaticBooleanProp(filePath, "auth")
        const auth =
          authStr === "required" || authStr === "optional" || authStr === "none"
            ? authStr
            : authBool

        rooms.set(key, {
          name: isDefault ? "default" : baseName,
          isDefault,
          pattern,
          filePath,
          presence,
          history,
          auth,
          maxConnections,
          heartbeatInterval,
        })
      }
    }
  }

  return Array.from(rooms.values())
}
