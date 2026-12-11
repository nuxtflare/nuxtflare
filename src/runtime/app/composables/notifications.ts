import { useRuntimeConfig } from "nuxt/app"
import { computed, onMounted, onUnmounted, ref, type ComputedRef, type Ref } from "vue"

import type { NotificationRecord } from "../../../types"

export interface UseNotificationsReturn {
  /** All fetched notifications */
  notifications: Ref<NotificationRecord[]>
  /** Count of unread notifications */
  unreadCount: ComputedRef<number>
  /** Whether the initial fetch is in progress */
  pending: Ref<boolean>
  /** Mark a single notification as read */
  markAsRead: (id: string) => Promise<void>
  /** Mark all notifications as read */
  markAllAsRead: () => Promise<void>
  /** Delete a notification */
  remove: (id: string) => Promise<void>
  /** Subscribe to browser Web Push notifications */
  subscribeToWebPush: () => Promise<boolean>
  /** Unsubscribe from browser Web Push notifications */
  unsubscribeFromWebPush: () => Promise<boolean>
  /** Whether browser Web Push is currently subscribed */
  isPushSubscribed: Ref<boolean>
  /** Refresh the notifications list */
  refresh: () => Promise<void>
}

/**
 * Composable for managing in-app notifications and Web Push subscriptions.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { notifications, unreadCount, markAsRead, subscribeToWebPush } = useNotifications()
 *   </script>
 *   ```
 */
export interface UseNotificationsOptions {
  /** Custom API prefix/route for notification endpoints (default: '/api/notifications'). */
  route?: string
  /** Alias for `route`. */
  prefix?: string
}

export function useNotifications(options: UseNotificationsOptions = {}): UseNotificationsReturn {
  const prefix = options.route ?? options.prefix ?? "/api/notifications"
  const config = useRuntimeConfig()
  const vapidPublicKey =
    ((config.public as any)?.flare?.notifications?.vapidPublicKey as string) || ""

  const notifications = ref<NotificationRecord[]>([])
  const pending = ref(false)
  const isPushSubscribed = ref(false)
  let pollInterval: ReturnType<typeof setInterval> | null = null

  const unreadCount = computed(
    () => notifications.value.filter((n: NotificationRecord) => !n.read).length,
  )

  async function refresh(): Promise<void> {
    pending.value = true
    try {
      // @ts-ignore
      const data = await $fetch<{ notifications: NotificationRecord[] }>(prefix, {
        query: { limit: 50 },
      })
      notifications.value = data.notifications || []
    } catch (err) {
      console.error("[useNotifications] Failed to fetch notifications:", err)
    } finally {
      pending.value = false
    }
  }

  async function markAsRead(id: string): Promise<void> {
    // @ts-ignore
    await $fetch(`${prefix}/${id}/read`, { method: "POST" })
    const n = notifications.value.find((x: NotificationRecord) => x.id === id)
    if (n) {
      n.read = true
      n.readAt = Date.now()
    }
  }

  async function markAllAsRead(): Promise<void> {
    // @ts-ignore
    await $fetch(`${prefix}/read-all`, { method: "POST" })
    for (const n of notifications.value) {
      n.read = true
      n.readAt = Date.now()
    }
  }

  async function remove(id: string): Promise<void> {
    // @ts-ignore
    await $fetch(`${prefix}/${id}`, { method: "DELETE" })
    notifications.value = notifications.value.filter((n: NotificationRecord) => n.id !== id)
  }

  // ── Web Push ───────────────────────────────────────────────────────

  function urlBase64ToUint8Array(base64String: string): Uint8Array {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4)
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/")
    const rawData = atob(base64)
    const outputArray = new Uint8Array(rawData.length)
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i)
    }
    return outputArray
  }

  async function checkPushStatus(): Promise<void> {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      isPushSubscribed.value = Boolean(sub)
    } catch {
      isPushSubscribed.value = false
    }
  }

  async function subscribeToWebPush(): Promise<boolean> {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
      console.warn("[useNotifications] Service workers not supported")
      return false
    }
    if (!vapidPublicKey) {
      console.warn("[useNotifications] VAPID public key not configured")
      return false
    }
    try {
      // Register service worker if not already
      await navigator.serviceWorker.register("/sw-notifications.js", { scope: "/" })
      const reg = await navigator.serviceWorker.ready

      const permission = await Notification.requestPermission()
      if (permission !== "granted") return false

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as any,
      })

      const json = sub.toJSON()
      // @ts-ignore
      await $fetch(`${prefix}/push/subscribe`, {
        method: "POST",
        body: {
          endpoint: json.endpoint,
          keys: json.keys,
        },
      })

      isPushSubscribed.value = true
      return true
    } catch (err) {
      console.error("[useNotifications] Push subscribe failed:", err)
      return false
    }
  }

  async function unsubscribeFromWebPush(): Promise<boolean> {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return false
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
      if (!sub) return true
      // @ts-ignore
      await $fetch(`${prefix}/push/unsubscribe`, {
        method: "POST",
        body: { endpoint: sub.endpoint },
      })
      await sub.unsubscribe()
      isPushSubscribed.value = false
      return true
    } catch (err) {
      console.error("[useNotifications] Push unsubscribe failed:", err)
      return false
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────

  onMounted(async () => {
    await refresh()
    await checkPushStatus()
    // Poll every 60 seconds for new notifications
    pollInterval = setInterval(refresh, 60_000)
  })

  onUnmounted(() => {
    if (pollInterval !== null) {
      clearInterval(pollInterval)
      pollInterval = null
    }
  })

  return {
    notifications,
    unreadCount,
    pending,
    markAsRead,
    markAllAsRead,
    remove,
    subscribeToWebPush,
    unsubscribeFromWebPush,
    isPushSubscribed,
    refresh,
  }
}
