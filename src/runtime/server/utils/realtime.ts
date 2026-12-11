import { createError, type RequestEvent } from "nuxt/server"

import type {
  DurableObjectStub,
  RealtimeMessage,
  RealtimeUser,
  RealtimePeer,
  RealtimeHandlerOptions,
  RealtimeHandlerRegistration,
  RoomStateSchema,
} from "../../../types"
import { getCloudflareEnv } from "../../bindings"
import { trackRoomActivity } from "./realtime-store"

export type { RealtimePeer, RealtimeHandlerOptions, RealtimeHandlerRegistration, RoomStateSchema }

export interface RoomConfigOptions {
  /** Room name or pattern (defaults to filename, e.g. "chat" or "chat:*") */
  pattern?: string
  /** Enable presence tracking in this room (default: true) */
  presence?: boolean
  /** Number of historical messages retained in ring buffer (default: 50) */
  history?: number
  /** Authentication requirement ("required" | "optional" | "none" | boolean) */
  auth?: "required" | "optional" | "none" | boolean
  /** Maximum concurrent WebSocket connections per room */
  maxConnections?: number
  /** Heartbeat interval in milliseconds */
  heartbeatInterval?: number
}

/**
 * Define declarative room configuration in `flare/realtime/<name>.ts`.
 *
 * @example
 *   ;```ts [flare/realtime/chat.ts]
 *   export default defineRoom({
 *   presence: true,
 *   history: 50,
 *   auth: "required",
 *   })
 *   ```
 */
export function defineRoom(opts: RoomConfigOptions = {}): RoomConfigOptions {
  return opts
}

/**
 * Creates a type-safe room state schema definition helper.
 *
 * @example
 *   ;```ts
 *   interface ChatRoomState {
 *     topic: string
 *     isLocked: boolean
 *   }
 *   export const chatSchema = defineRoomState<ChatRoomState>({
 *     name: "chat",
 *     initialState: { topic: "General", isLocked: false },
 *   })
 *   ```
 */
export function defineRoomState<T extends Record<string, any>>(
  schema: RoomStateSchema<T>,
): RoomStateSchema<T> {
  return schema
}

const registeredRealtimeHandlers: RealtimeHandlerRegistration[] = []

/**
 * Defines a server-side message and lifecycle handler for a room pattern.
 *
 * @example
 *   ```ts
 *   export default defineRealtimeHandler("chat:*", {
 *   async message(peer, event, payload) {
 *   await broadcastToRoom(peer.roomId, "message", {
 *   from: peer.ctx.user?.name ?? "Anonymous",
 *   text: payload.text,
 *   ts: Date.now(),
 *   })
 *   },
 *   connect(peer) {
 *   console.log(`User connected to ${peer.roomId}`)
 *   },
 *   })
 *   ```
 */
export function defineRealtimeHandler(
  roomPattern: string,
  handlers: RealtimeHandlerOptions,
): RealtimeHandlerRegistration {
  const reg: RealtimeHandlerRegistration = {
    pattern: roomPattern,
    handlers,
  }
  registeredRealtimeHandlers.push(reg)
  return reg
}

/**
 * Retrieves all registered realtime handlers matching a given room ID.
 *
 * @example
 *   ;```ts
 *   const handlers = getRealtimeHandlersForRoom("chat:general")
 *   ```
 */
export function getRealtimeHandlersForRoom(roomId: string): RealtimeHandlerOptions[] {
  return registeredRealtimeHandlers
    .filter((reg) => {
      if (reg.pattern === "*" || reg.pattern === roomId) return true
      if (reg.pattern.endsWith("*")) {
        const prefix = reg.pattern.slice(0, -1)
        return roomId.startsWith(prefix)
      }
      return false
    })
    .map((reg) => reg.handlers)
}

export type EventOrRoom = RequestEvent | string

/**
 * Validates and sanitizes a room identifier to prevent DO ID injection, path traversal, and control
 * character attacks.
 */
export function assertSafeRoomName(room: unknown): string {
  if (!room || typeof room !== "string") {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Room identifier is required and must be a non-empty string.",
    })
  }

  const trimmed = room.trim()
  if (!trimmed || trimmed.length > 128) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Room identifier must be between 1 and 128 characters.",
    })
  }

  if (trimmed.includes("..")) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Room identifier contains invalid characters or path traversal sequences.",
    })
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: "Room identifier contains invalid characters or path traversal sequences.",
      })
    }
  }

  return trimmed
}

function resolveRoomAndEvent(
  arg1?: EventOrRoom,
  arg2?: string,
): { event: RequestEvent | undefined; roomId: string } {
  if (typeof arg1 === "string") {
    return { event: undefined, roomId: assertSafeRoomName(arg1) }
  }
  return { event: arg1, roomId: assertSafeRoomName(arg2 || "general") }
}

/**
 * Retrieves the Durable Object stub for a specific room name.
 *
 * @param event Universal server event context (optional if in global context)
 * @param roomId Room identifier (e.g. "chat:support", "doc:123")
 * @param bindingName Durable Object binding name (default "FLARE_ROOM_DO")
 */
export function getRoomDurableObject(
  eventOrRoom?: EventOrRoom,
  maybeRoom?: string,
  bindingName = "FLARE_ROOM_DO",
): DurableObjectStub {
  const { event, roomId } = resolveRoomAndEvent(eventOrRoom, maybeRoom)
  const env = getCloudflareEnv(event)
  const binding = env[bindingName] || env["REALTIME"] || env["ROOM"]

  if (!binding || typeof binding.idFromName !== "function") {
    throw new Error(
      `[flare.realtime] Durable Object binding "${bindingName}" is not available in the current environment. Ensure "flare.realtime: true" or "flare.do: true" is configured.`,
    )
  }

  const id = binding.idFromName(roomId)
  return binding.get(id)
}

function getInternalRoomHeaders(event?: RequestEvent): Record<string, string> {
  const env = getCloudflareEnv(event)
  const secret = env?.REALTIME_ROOM_SECRET || env?.roomSecret || env?.NUXT_APP_SECRET
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (secret) {
    headers["x-flare-room-secret"] = String(secret)
  }
  return headers
}

/**
 * Broadcasts an event and payload to all clients in a room from the server.
 *
 * @example
 *   ;```ts
 *   await broadcastToRoom(event, "doc:456", "doc:updated", {
 *     title: "New Title",
 *     updatedBy: "Admin",
 *   })
 *   ```
 */
export async function broadcastToRoom(
  eventOrRoom: EventOrRoom,
  roomOrEventName: string,
  eventNameOrPayload: unknown,
  payloadOrOptions?: unknown,
  options?: { sender?: string; excludePeerId?: string },
): Promise<boolean> {
  let event: RequestEvent | undefined
  let roomId: string
  let eventName: string
  let payload: unknown
  let opts: { sender?: string; excludePeerId?: string } | undefined

  if (typeof eventOrRoom === "string") {
    event = undefined
    roomId = eventOrRoom
    eventName = roomOrEventName
    payload = eventNameOrPayload
    opts = payloadOrOptions as { sender?: string; excludePeerId?: string } | undefined
  } else {
    event = eventOrRoom
    roomId = roomOrEventName
    eventName = eventNameOrPayload as string
    payload = payloadOrOptions
    opts = options
  }

  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/broadcast", {
    method: "POST",
    headers: getInternalRoomHeaders(event),
    body: JSON.stringify({
      event: eventName,
      payload,
      sender: opts?.sender || "server",
      excludePeerId: opts?.excludePeerId,
    }),
  })

  if (!res.ok) {
    const errorText = await res.text().catch(() => "Unknown error")
    throw new Error(`[flare.realtime] broadcastToRoom failed: ${errorText}`)
  }

  if (import.meta.dev) {
    try {
      trackRoomActivity(roomId, (room) => {
        room.messages.push({
          type: "message",
          id: `msg_${Date.now()}`,
          seq: room.messages.length + 1,
          event: eventName,
          payload,
          sender: opts?.sender || "server",
          timestamp: Date.now(),
        })
      })
    } catch {}
  }

  return true
}

/**
 * Retrieves the active presence roster for a room.
 *
 * @example
 *   ```ts
 *   const onlineUsers = await getRoomPresence(event, "doc:456")
 *   console.log(`Online: ${onlineUsers.length}`)
 *   ```
 */
export async function getRoomPresence(
  eventOrRoom: EventOrRoom,
  maybeRoom?: string,
): Promise<RealtimeUser[]> {
  const { event, roomId } = resolveRoomAndEvent(eventOrRoom, maybeRoom)
  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/presence", {
    method: "GET",
  })

  if (!res.ok) {
    return []
  }

  const data = (await res.json().catch(() => ({ presence: [] }))) as {
    presence: RealtimeUser[]
  }
  return data.presence || []
}

/**
 * Retrieves the message history replay buffer for a room from Durable Object storage.
 *
 * @example
 *   ;```ts
 *   const messages = await getRoomHistory(event, "chat:support")
 *   ```
 */
export async function getRoomHistory(
  eventOrRoom: EventOrRoom,
  maybeRoom?: string,
  options?: { limit?: number; sinceSeq?: number; since?: number },
): Promise<RealtimeMessage[]> {
  let opts = options
  let finalRoom = maybeRoom
  if (typeof maybeRoom === "object" && maybeRoom !== null && !options) {
    opts = maybeRoom as any
    finalRoom = undefined
  }

  const { event, roomId } = resolveRoomAndEvent(eventOrRoom, finalRoom)
  const stub = getRoomDurableObject(event, roomId)

  let url = "http://internal/history"
  const params: string[] = []
  if (opts?.limit) params.push(`limit=${opts.limit}`)
  if (opts?.sinceSeq != null) params.push(`sinceSeq=${opts.sinceSeq}`)
  if (opts?.since != null) params.push(`since=${opts.since}`)
  if (params.length > 0) url += `?${params.join("&")}`

  const res = await stub.fetch(url, {
    method: "GET",
  })

  if (!res.ok) {
    return []
  }

  const data = (await res.json().catch(() => ({ history: [] }))) as {
    history: RealtimeMessage[]
  }
  return data.history || []
}

/**
 * Clears the persistent message history replay buffer for a room from Durable Object storage.
 *
 * @example
 *   ;```ts
 *   await clearRoomHistory(event, "chat:support")
 *   ```
 */
export async function clearRoomHistory(
  eventOrRoom: EventOrRoom,
  maybeRoom?: string,
): Promise<boolean> {
  const { event, roomId } = resolveRoomAndEvent(eventOrRoom, maybeRoom)
  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/history", {
    method: "DELETE",
    headers: getInternalRoomHeaders(event),
  })
  return res.ok
}

/**
 * Disconnects a user from a room by their userId.
 *
 * @example
 *   ;```ts
 *   const disconnectedCount = await disconnectRoomUser(event, "chat:general", "user_123")
 *   ```
 */
export async function disconnectRoomUser(
  eventOrRoom: EventOrRoom,
  roomOrUserId: string,
  maybeUserId?: string,
): Promise<number> {
  let event: RequestEvent | undefined
  let roomId: string
  let userId: string

  if (typeof eventOrRoom === "string") {
    event = undefined
    roomId = eventOrRoom
    userId = roomOrUserId
  } else {
    event = eventOrRoom
    roomId = roomOrUserId
    userId = maybeUserId || ""
  }

  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/disconnect", {
    method: "POST",
    headers: getInternalRoomHeaders(event),
    body: JSON.stringify({ userId }),
  })

  if (!res.ok) {
    return 0
  }

  const data = (await res.json().catch(() => ({ disconnected: 0 }))) as {
    disconnected: number
  }
  return data.disconnected || 0
}

/**
 * Retrieves the synchronized state of a room.
 *
 * @example
 *   ;```ts
 *   const state = await getRoomState(event, "doc:456")
 *   ```
 */
export async function getRoomState<T extends Record<string, any> = Record<string, any>>(
  eventOrRoom: EventOrRoom,
  maybeRoom?: string,
): Promise<T> {
  const { event, roomId } = resolveRoomAndEvent(eventOrRoom, maybeRoom)
  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/state", { method: "GET" })
  if (!res.ok) return {} as T
  const data = (await res.json().catch(() => ({ state: {} }))) as { state: T }
  return data.state || ({} as T)
}

/**
 * Replaces the entire synchronized state of a room and broadcasts to all connected clients.
 *
 * @example
 *   ;```ts
 *   await setRoomState(event, "doc:456", { title: "New Document", locked: false })
 *   ```
 */
export async function setRoomState<T extends Record<string, any> = Record<string, any>>(
  eventOrRoom: EventOrRoom,
  roomOrState: string | T,
  maybeState?: T,
): Promise<T> {
  let event: RequestEvent | undefined
  let roomId: string
  let state: T

  if (typeof eventOrRoom === "string") {
    event = undefined
    roomId = eventOrRoom
    state = roomOrState as T
  } else {
    event = eventOrRoom
    roomId = roomOrState as string
    state = maybeState as T
  }

  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/state", {
    method: "POST",
    headers: getInternalRoomHeaders(event),
    body: JSON.stringify({ state }),
  })

  if (!res.ok) throw new Error("[flare.realtime] setRoomState failed")
  const data = (await res.json().catch(() => ({ state }))) as { state: T }
  return data.state
}

/**
 * Merges a partial patch into the synchronized state of a room and broadcasts the delta.
 *
 * @example
 *   ;```ts
 *   await patchRoomState(event, "doc:456", { locked: true })
 *   ```
 */
export async function patchRoomState<T extends Record<string, any> = Record<string, any>>(
  eventOrRoom: EventOrRoom,
  roomOrPatch: string | Partial<T>,
  maybePatch?: Partial<T>,
): Promise<T> {
  let event: RequestEvent | undefined
  let roomId: string
  let patch: Partial<T>

  if (typeof eventOrRoom === "string") {
    event = undefined
    roomId = eventOrRoom
    patch = roomOrPatch as Partial<T>
  } else {
    event = eventOrRoom
    roomId = roomOrPatch as string
    patch = maybePatch as Partial<T>
  }

  const stub = getRoomDurableObject(event, roomId)
  const res = await stub.fetch("http://internal/state", {
    method: "POST",
    headers: getInternalRoomHeaders(event),
    body: JSON.stringify({ patch }),
  })

  if (!res.ok) throw new Error("[flare.realtime] patchRoomState failed")
  const data = (await res.json().catch(() => ({ state: patch }))) as { state: T }
  return data.state as T
}
