import { addServerImports, addImports } from "@nuxt/kit"
import type { createResolver, useLogger } from "@nuxt/kit"
import type { Nuxt } from "@nuxt/schema"

import type { FlareOptions, NotificationsOptions } from "../types"

export async function setupNotifications(
  options: FlareOptions,
  nuxt: Nuxt,
  resolver: ReturnType<typeof createResolver>,
  logger: ReturnType<typeof useLogger>,
): Promise<void> {
  // ══════════════════════════════════════════════════════════════════════════
  // 27. Native Notifications System (Unified In-App, Web Push VAPID, Email)
  // ══════════════════════════════════════════════════════════════════════════
  if (options.notifications || options.notify) {
    const rawNotif = options.notifications || options.notify
    const notifConfig: NotificationsOptions = typeof rawNotif === "object" ? rawNotif : {}

    // Public / private runtimeConfig
    const notifRc = (nuxt.options.runtimeConfig = nuxt.options.runtimeConfig || {}) as Record<
      string,
      any
    >
    notifRc.flare = notifRc.flare || {}
    notifRc.flare.notifications = {
      ...(typeof notifRc.flare.notifications === "object" ? notifRc.flare.notifications : {}),
      ...(notifConfig.tableName ? { tableName: notifConfig.tableName } : {}),
      ...(notifConfig.channels ? { channels: notifConfig.channels } : {}),
      ...(notifConfig.vapid ? { vapid: notifConfig.vapid } : {}),
    }

    notifRc.public = notifRc.public || {}
    notifRc.public.flare = notifRc.public.flare || {}
    notifRc.public.flare.notifications = {
      vapidPublicKey:
        notifConfig.vapid?.publicKey ||
        process.env.NUXT_VAPID_PUBLIC_KEY ||
        process.env.VAPID_PUBLIC_KEY ||
        "",
    }

    addImports([
      {
        name: "useNotifications",
        from: resolver.resolve("./runtime/app/composables/notifications"),
      },
    ])

    addServerImports([
      {
        name: "sendNotification",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "notify",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "getNotifications",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "markNotificationRead",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "markAllNotificationsRead",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "deleteNotification",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "savePushSubscription",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "removePushSubscription",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "sendWebPush",
        from: resolver.resolve("./runtime/server/utils/notifications"),
      },
      {
        name: "generateVapidKeys",
        from: resolver.resolve("./runtime/server/utils/vapid"),
      },
    ])

    nuxt.hook("nitro:config", (nitroConfig: any) => {
      nitroConfig.publicAssets = nitroConfig.publicAssets || []
      nitroConfig.publicAssets.push({
        dir: resolver.resolve("./runtime/app/public"),
        maxAge: 0,
      })
    })
  }
}
