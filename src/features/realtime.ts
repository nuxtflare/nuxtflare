import { addTemplate, addServerImports, addImports, addComponent } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions } from "../types"
import { discoverRealtimeRooms } from "../utils/realtime"

export async function setupRealtime(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  const layers = (nuxt.options as any)._layers || [
    { cwd: nuxt.options.rootDir, config: nuxt.options },
  ]
  const discoveredRooms = discoverRealtimeRooms(layers)
  const isRealtimeEnabled = Boolean(options.realtime || discoveredRooms.length > 0)

  // Durable Objects Export Template (Realtime & Agents)
  // ══════════════════════════════════════════════════════════════════════════
  if (isRealtimeEnabled || options.agents) {
    const exportsTemplate = addTemplate({
      filename: "flare-cloudflare-exports.ts",
      getContents: () => {
        const lines: string[] = []
        if (isRealtimeEnabled) {
          lines.push(
            `export { NuxtFlareRoomDO } from "${resolver.resolve("./runtime/server/durable-objects/room")}";`,
          )
        }
        if (options.agents) {
          lines.push(`import "#flare/agents-registry";`)
          lines.push(
            `export { NuxtFlareAgentDO } from "${resolver.resolve("./runtime/server/durable-objects/agent")}";`,
          )
        }
        return lines.join("\n") + "\n"
      },
      write: true,
    })

    // Wire exports into Nitro's Cloudflare preset
    nuxt.hook("nitro:config", (nitroConfig: any) => {
      nitroConfig.cloudflare = nitroConfig.cloudflare || {}
      if (!nitroConfig.cloudflare.exports) {
        nitroConfig.cloudflare.exports = exportsTemplate.dst
      }
    })
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Realtime Layer (Tier 2 Product Feature)
  // ══════════════════════════════════════════════════════════════════════════
  if (isRealtimeEnabled) {
    const realtimeConfig = typeof options.realtime === "object" ? options.realtime : {}
    const defaultRoom = discoveredRooms.find((r) => r.isDefault)
    const realtimePath = realtimeConfig.path || "/api/realtime/ws"
    const realtimeBinding = realtimeConfig.binding || "FLARE_ROOM_DO"

    // Expose runtime config for realtime
    const rc = nuxt.options.runtimeConfig as any
    rc.flare = rc.flare || {}
    rc.flare.realtime = {
      path: realtimePath,
      binding: realtimeBinding,
      presence: realtimeConfig.presence ?? defaultRoom?.presence ?? true,
      requireAuth:
        realtimeConfig.requireAuth === true ||
        realtimeConfig.auth === true ||
        defaultRoom?.auth === "required" ||
        defaultRoom?.auth === true,
      heartbeatInterval:
        realtimeConfig.heartbeatInterval ||
        realtimeConfig.heartbeat ||
        defaultRoom?.heartbeatInterval ||
        30000,
      maxConnectionsPerRoom:
        realtimeConfig.maxConnectionsPerRoom || defaultRoom?.maxConnections || 100,
      historyLimit: realtimeConfig.historyLimit || defaultRoom?.history || 50,
      rooms: discoveredRooms.map((r) => ({
        name: r.name,
        pattern: r.pattern,
        presence: r.presence,
        history: r.history,
        auth: r.auth,
        maxConnections: r.maxConnections,
        heartbeatInterval: r.heartbeatInterval,
      })),
    }

    // 2. Register Client Composables
    addImports([
      {
        name: "useRealtime",
        from: resolver.resolve("./runtime/app/composables/realtime"),
      },
      {
        name: "usePresence",
        from: resolver.resolve("./runtime/app/composables/realtime"),
      },
      {
        name: "useRoomState",
        from: resolver.resolve("./runtime/app/composables/realtime"),
      },
    ])

    // 4. Register Headless Multiplayer Layer: <FlareRealtimeCursors>
    addComponent({
      name: "FlareRealtimeCursors",
      filePath: resolver.resolve("./runtime/app/components/RealtimeCursors"),
    })

    // 5. Register Server Imports
    addServerImports([
      { name: "getRoomDurableObject", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "broadcastToRoom", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "getRoomPresence", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "getRoomHistory", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "clearRoomHistory", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "getRoomState", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "setRoomState", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "patchRoomState", from: resolver.resolve("./runtime/server/utils/realtime") },
      { name: "disconnectRoomUser", from: resolver.resolve("./runtime/server/utils/realtime") },
      {
        name: "defineRealtimeHandler",
        from: resolver.resolve("./runtime/server/utils/realtime"),
      },
      {
        name: "defineRoom",
        from: resolver.resolve("./runtime/server/utils/realtime"),
      },
      { name: "NuxtFlareRoomDO", from: resolver.resolve("./runtime/server/durable-objects/room") },
    ])

    if (discoveredRooms.length > 0) {
      logger.info(`[flare] Realtime rooms: ${discoveredRooms.map((r) => r.name).join(", ")}`)
    }
  }
}
