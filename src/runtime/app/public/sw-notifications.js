/** NuxtFlare Notifications Service Worker Handles Web Push events and shows browser notifications. */

self.addEventListener("push", (event) => {
  if (!event.data) return

  let payload
  try {
    payload = event.data.json()
  } catch {
    payload = { title: "New notification", body: event.data.text() }
  }

  const title = payload.title || "Notification"
  const options = {
    body: payload.body || "",
    icon: payload.icon || "/icon.png",
    badge: "/badge.png",
    data: payload.data || {},
    requireInteraction: false,
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()

  const actionUrl = event.notification.data?.actionUrl

  if (actionUrl) {
    event.waitUntil(
      clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
        for (const client of windowClients) {
          if (client.url === actionUrl && "focus" in client) {
            return client.focus()
          }
        }
        if (clients.openWindow) {
          return clients.openWindow(actionUrl)
        }
      }),
    )
  }
})

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(clients.claim()))
