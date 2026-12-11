/**
 * In-memory registry and live activity tracker for NuxtFlare Realtime Rooms & Durable Objects.
 * Persists across Vite/Nitro reloads via globalThis.
 */

import type { RealtimeUser, RealtimeMessage } from "../../../types"

export interface DevRealtimeRoom {
  id: string
  name: string
  createdAt: number
  lastActiveAt: number
  connectionsCount: number
  presence: RealtimeUser[]
  state: Record<string, any>
  messages: RealtimeMessage[]
}

const GLOBAL_ROOMS_KEY = "__flare_dev_mock_realtime_rooms__"

export function getDevRealtimeRoomsStore(): Map<string, DevRealtimeRoom> {
  const g = globalThis as any
  if (!g[GLOBAL_ROOMS_KEY]) {
    const now = Date.now()
    g[GLOBAL_ROOMS_KEY] = new Map<string, DevRealtimeRoom>([
      [
        "chat:general",
        {
          id: "chat:general",
          name: "General Discussion",
          createdAt: now - 3600000 * 2,
          lastActiveAt: now - 60000 * 5,
          connectionsCount: 3,
          presence: [
            {
              id: "usr_alice",
              name: "Alice Designer",
              avatar: "https://api.dicebear.com/7.x/avataaars/svg?seed=Alice",
              presence: { status: "online", cursor: { x: 340, y: 195 } },
              joinedAt: now - 3600000,
              isAnonymous: false,
            },
            {
              id: "usr_bob",
              name: "Bob Engineer",
              avatar: "https://api.dicebear.com/7.x/avataaars/svg?seed=Bob",
              presence: { status: "typing", cursor: { x: 512, y: 310 } },
              joinedAt: now - 1800000,
              isAnonymous: false,
            },
            {
              id: "peer_cf98a1",
              name: "Anonymous User",
              avatar: null,
              presence: { status: "idle" },
              joinedAt: now - 300000,
              isAnonymous: true,
            },
          ],
          state: {
            topic: "Nuxt 5 & Cloudflare Edge Realtime Hub",
            isLocked: false,
            theme: "dark",
          },
          messages: [
            {
              type: "message",
              id: "msg_1",
              seq: 1,
              event: "chat:message",
              payload: { text: "Welcome to the NuxtFlare Realtime channel!" },
              sender: "usr_alice",
              timestamp: now - 120000,
            },
            {
              type: "message",
              id: "msg_2",
              seq: 2,
              event: "chat:message",
              payload: { text: "Hibernated WebSockets are super fast on Durable Objects 🚀" },
              sender: "usr_bob",
              timestamp: now - 60000,
            },
          ],
        },
      ],
      [
        "doc:roadmap-2026",
        {
          id: "doc:roadmap-2026",
          name: "Collaborative Document: Roadmap",
          createdAt: now - 86400000,
          lastActiveAt: now - 3600000,
          connectionsCount: 2,
          presence: [
            {
              id: "usr_carol",
              name: "Carol PM",
              avatar: "https://api.dicebear.com/7.x/avataaars/svg?seed=Carol",
              presence: { activeSection: "section-2", cursor: { x: 120, y: 450 } },
              joinedAt: now - 3600000,
              isAnonymous: false,
            },
          ],
          state: {
            version: 4,
            title: "2026 Global Edge Deployment Strategy",
            lastEditor: "usr_carol",
          },
          messages: [
            {
              type: "message",
              id: "msg_doc_1",
              seq: 1,
              event: "doc:edit",
              payload: { section: "section-2", delta: "Added multi-region KV caching specs." },
              sender: "usr_carol",
              timestamp: now - 3600000,
            },
          ],
        },
      ],
    ])
  }
  return g[GLOBAL_ROOMS_KEY]
}

/**
 * Updates or touches a room record in the development store whenever real room interactions or live
 * events occur.
 */
export function trackRoomActivity(
  roomId: string,
  updater: (room: DevRealtimeRoom) => void,
): DevRealtimeRoom {
  const store = getDevRealtimeRoomsStore()
  let room = store.get(roomId)
  if (!room) {
    room = {
      id: roomId,
      name: roomId,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      connectionsCount: 0,
      presence: [],
      state: {},
      messages: [],
    }
    store.set(roomId, room)
  }
  updater(room)
  room.lastActiveAt = Date.now()
  return room
}
