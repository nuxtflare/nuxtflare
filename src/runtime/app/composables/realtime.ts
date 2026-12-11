import {
  ref,
  computed,
  watch,
  onMounted,
  onScopeDispose,
  toValue,
  type Ref,
  type MaybeRefOrGetter,
} from "vue"

import type {
  RealtimeMessage,
  RealtimeUser,
  UsePresenceOptions,
  UsePresenceReturn,
  UseRoomStateReturn,
} from "../../../types"

export interface UseRealtimeOptions {
  /** Base path for the WebSocket endpoint. @default "/api/realtime/ws" */
  path?: string

  /** Custom user details for presence identification. */
  user?: Partial<RealtimeUser>

  /** Initial presence state to send upon connection. */
  presence?: Record<string, any>

  /** Enable automatic heartbeat ping every N milliseconds. @default 30000 */
  heartbeatInterval?: number

  /** Enable automatic reconnect on abnormal connection drop. @default true */
  autoReconnect?: boolean

  /** Maximum number of reconnection attempts before giving up. @default 10 */
  maxReconnectAttempts?: number

  /** Initial delay for exponential backoff in milliseconds. @default 1000 */
  reconnectBaseDelay?: number

  /** Maximum reconnection delay ceiling in milliseconds. @default 15000 */
  reconnectMaxDelay?: number

  /** Replay unreceived messages automatically on reconnect using sequence numbers. @default true */
  replayOnReconnect?: boolean

  /** Maximum number of messages retained in client history ref. @default 100 */
  historyLimit?: number
}

export interface UseRealtimeReturn<
  Events extends Record<string, any> = Record<string, any>,
  State extends Record<string, any> = Record<string, any>,
> {
  /** Whether the WebSocket connection is actively open. */
  connected: Ref<boolean>

  /** Whether the WebSocket is currently attempting to connect or reconnect. */
  connecting: Ref<boolean>

  /** Latest connection or socket error. */
  error: Ref<Error | null>

  /** Reactive list of users currently present in the room. */
  presence: Ref<RealtimeUser[]>

  /** Replay buffer of messages received since connection (or history:sync on reconnect). */
  history: Ref<RealtimeMessage[]>

  /** Synchronized room state from the Durable Object. */
  state: Ref<State>

  /** Round-trip ping/pong latency in milliseconds. */
  latency: Ref<number | null>

  /** Listen for an event broadcasted in the room. Returns an unsubscribe function. */
  on: <E extends string = string>(
    event: E,
    handler: (payload: E extends keyof Events ? Events[E] : any, message: RealtimeMessage) => void,
  ) => () => void

  /**
   * Remove a specific handler (or all handlers) for an event. If `handler` is omitted, all
   * listeners for that event are removed.
   */
  off: <E extends string = string>(
    event: E,
    handler?: (payload: E extends keyof Events ? Events[E] : any, message: RealtimeMessage) => void,
  ) => void

  /** Broadcast an event to peers in the room. */
  send: <E extends string = string>(
    event: E,
    payload: E extends keyof Events ? Events[E] : any,
    options?: { self?: boolean },
  ) => void

  /** Update current user's live presence data (broadcasted to all peers). */
  setPresence: (presenceData: Record<string, any>) => void

  /** Replace the synchronized room state. */
  setState: (newState: State) => void

  /** Merge a partial patch into the synchronized room state. */
  patchState: (patch: Partial<State>) => void

  /** Manually initiate connection. */
  connect: () => void

  /** Manually close the connection. */
  disconnect: () => void
}

/**
 * Universal Vue 3 / Nuxt 5 composable for edge-first WebSockets and room pub/sub.
 *
 * @param room Name or reactive reference to the target room (e.g. "doc:123", "chat:support").
 * @param options Configuration options.
 */
export function useRealtime<
  Events extends Record<string, any> = Record<string, any>,
  State extends Record<string, any> = Record<string, any>,
>(
  room: MaybeRefOrGetter<string>,
  options: UseRealtimeOptions = {},
): UseRealtimeReturn<Events, State> {
  const connected = ref(false)
  const connecting = ref(false)
  const error = ref<Error | null>(null)
  const presence = ref<RealtimeUser[]>([])
  const history = ref<RealtimeMessage[]>([])
  const state = ref<State>({} as State) as Ref<State>
  const ws = ref<WebSocket | null>(null)
  const latency = ref<number | null>(null)

  // SSR short-circuit: return dormant refs and no-op functions on the server
  if (typeof window === "undefined") {
    return {
      connected,
      connecting,
      error,
      presence,
      history,
      state,
      latency,
      on: () => () => {},
      off: () => {},
      send: () => {},
      setPresence: () => {},
      setState: () => {},
      patchState: () => {},
      connect: () => {},
      disconnect: () => {},
    }
  }

  const {
    path = "/api/realtime/ws",
    heartbeatInterval = 30000,
    autoReconnect = true,
    maxReconnectAttempts = 10,
    reconnectBaseDelay = 1000,
    reconnectMaxDelay = 15000,
    replayOnReconnect = options.replayOnReconnect ?? true,
    historyLimit: clientHistoryLimit = options.historyLimit ?? 100,
  } = options

  let lastSeq: number | null = null
  let lastMessageId: string | null = null
  let pingStart = 0

  type EventHandler = (payload: any, message: RealtimeMessage) => void
  const listeners = new Map<string, Set<EventHandler>>()

  let heartbeatTimer: any = null
  let reconnectTimer: any = null
  let reconnectAttempts = 0
  let isIntentionallyClosed = false

  function clearTimers() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  function startHeartbeat() {
    clearTimers()
    if (heartbeatInterval <= 0) return

    heartbeatTimer = setInterval(() => {
      if (ws.value && ws.value.readyState === WebSocket.OPEN) {
        try {
          pingStart = Date.now()
          ws.value.send(JSON.stringify({ type: "ping" }))
        } catch {
          // ignore
        }
      }
    }, heartbeatInterval)
  }

  function buildWebSocketUrl(): string {
    const currentRoom = toValue(room) || "general"
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
    const host = window.location.host
    const url = new URL(`${protocol}//${host}${path}`)

    url.searchParams.set("room", currentRoom)

    if (options.user?.id) url.searchParams.set("userId", options.user.id)
    if (options.user?.name) url.searchParams.set("name", options.user.name)
    if (options.user?.avatar) url.searchParams.set("avatar", options.user.avatar)
    if (options.user?.metadata) {
      url.searchParams.set("meta", JSON.stringify(options.user.metadata))
    }
    if (options.presence) {
      url.searchParams.set("presence", JSON.stringify(options.presence))
    }

    if (replayOnReconnect) {
      if (lastSeq !== null) url.searchParams.set("lastSeq", String(lastSeq))
      if (lastMessageId !== null) url.searchParams.set("lastMessageId", lastMessageId)
    }

    return url.toString()
  }

  function connect() {
    if (
      ws.value &&
      (ws.value.readyState === WebSocket.OPEN || ws.value.readyState === WebSocket.CONNECTING)
    ) {
      return
    }

    isIntentionallyClosed = false
    connecting.value = true
    error.value = null

    try {
      const url = buildWebSocketUrl()
      const socket = new WebSocket(url)
      ws.value = socket

      socket.onopen = () => {
        connected.value = true
        connecting.value = false
        reconnectAttempts = 0
        startHeartbeat()
      }

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as RealtimeMessage

          // Handle heartbeat pong
          if (msg.type === "pong") {
            if (pingStart > 0) {
              latency.value = Date.now() - pingStart
            }
            return
          }

          // Handle history replay from Durable Object storage
          if (msg.type === "history:sync") {
            const incoming = Array.isArray(msg.history) ? msg.history : []
            if (incoming.length > 0) {
              const latest = incoming[incoming.length - 1]
              if (latest.seq != null) lastSeq = latest.seq
              if (latest.id != null) lastMessageId = latest.id
            }

            if (msg.replay) {
              // Deduplicate incoming messages against existing history
              const existingIds = new Set(history.value.map((m) => m.id).filter(Boolean))
              const existingSeqs = new Set(history.value.map((m) => m.seq).filter(Boolean))

              const newMessages = incoming.filter(
                (m) => (!m.id || !existingIds.has(m.id)) && (!m.seq || !existingSeqs.has(m.seq)),
              )

              if (newMessages.length > 0) {
                history.value = [...history.value, ...newMessages].slice(-clientHistoryLimit)

                // Dispatch replayed messages to registered event listeners
                for (const m of newMessages) {
                  if (m.event) {
                    const handlers = listeners.get(m.event)
                    if (handlers) {
                      for (const handler of handlers) {
                        handler(m.payload, m)
                      }
                    }
                  }
                }
              }
            } else {
              history.value = incoming.slice(-clientHistoryLimit)
            }
            return
          }

          // Handle protocol presence messages
          if (msg.type === "presence:sync" && Array.isArray(msg.presence)) {
            presence.value = msg.presence
            return
          }

          if (msg.type === "presence:join" && msg.user) {
            const exists = presence.value.some((u) => u.id === msg.user!.id)
            if (!exists) {
              presence.value = [...presence.value, msg.user]
            } else {
              presence.value = presence.value.map((u) => (u.id === msg.user!.id ? msg.user! : u))
            }
            return
          }

          if (msg.type === "presence:leave" && msg.user) {
            presence.value = presence.value.filter((u) => u.id !== msg.user!.id)
            return
          }

          if (msg.type === "presence:update" && msg.user) {
            presence.value = presence.value.map((u) => (u.id === msg.user!.id ? msg.user! : u))
            return
          }

          // Handle room state sync and mutations
          if (msg.type === "state:sync" && msg.state) {
            state.value = msg.state as State
            return
          }

          if (msg.type === "state:patch" && msg.state) {
            state.value = msg.state as State
            return
          }

          if (msg.type === "state:set" && msg.state) {
            state.value = msg.state as State
            return
          }

          // Handle application messages
          if (msg.type === "message" && msg.event) {
            if (msg.seq != null) lastSeq = msg.seq
            if (msg.id != null) lastMessageId = msg.id

            history.value = [...history.value, msg].slice(-clientHistoryLimit)

            const handlers = listeners.get(msg.event)
            if (handlers) {
              for (const handler of handlers) {
                handler(msg.payload, msg)
              }
            }
          }
        } catch {
          // Ignore unparseable message
        }
      }

      socket.onerror = (_evt) => {
        error.value = new Error("WebSocket encountered an error")
      }

      socket.onclose = (_evt) => {
        connected.value = false
        connecting.value = false
        ws.value = null
        clearTimers()

        if (!isIntentionallyClosed && autoReconnect && reconnectAttempts < maxReconnectAttempts) {
          reconnectAttempts++
          const delay = Math.min(
            reconnectBaseDelay * 2 ** (reconnectAttempts - 1) + Math.random() * 500,
            reconnectMaxDelay,
          )
          reconnectTimer = setTimeout(() => {
            connect()
          }, delay)
        }
      }
    } catch (err: any) {
      connecting.value = false
      error.value = err instanceof Error ? err : new Error(String(err))
    }
  }

  function disconnect() {
    isIntentionallyClosed = true
    clearTimers()
    if (ws.value) {
      try {
        ws.value.close(1000, "Normal closure")
      } catch {
        // ignore
      }
      ws.value = null
    }
    connected.value = false
    connecting.value = false
    presence.value = []
  }

  function on<E extends string = string>(
    event: E,
    handler: (payload: E extends keyof Events ? Events[E] : any, message: RealtimeMessage) => void,
  ): () => void {
    let handlers = listeners.get(event)
    if (!handlers) {
      handlers = new Set()
      listeners.set(event, handlers)
    }
    handlers.add(handler as EventHandler)

    return () => {
      handlers?.delete(handler as EventHandler)
      if (handlers && handlers.size === 0) {
        listeners.delete(event)
      }
    }
  }

  function off<E extends string = string>(
    event: E,
    handler?: (payload: E extends keyof Events ? Events[E] : any, message: RealtimeMessage) => void,
  ): void {
    if (handler === undefined) {
      listeners.delete(event)
    } else {
      const handlers = listeners.get(event)
      if (handlers) {
        handlers.delete(handler as EventHandler)
        if (handlers.size === 0) {
          listeners.delete(event)
        }
      }
    }
  }

  function send<E extends string = string>(
    event: E,
    payload: E extends keyof Events ? Events[E] : any,
    sendOptions: { self?: boolean } = {},
  ) {
    if (!ws.value || ws.value.readyState !== WebSocket.OPEN) {
      console.warn(`[flare.realtime] Cannot send event "${event}": WebSocket is not connected.`)
      return
    }

    const message = {
      type: "message",
      event,
      payload,
      self: sendOptions.self ?? true,
    }

    try {
      ws.value.send(JSON.stringify(message))
    } catch (err) {
      console.error(`[flare.realtime] Failed to send message:`, err)
    }
  }

  function updatePresence(presenceData: Record<string, any>) {
    if (!ws.value || ws.value.readyState !== WebSocket.OPEN) return
    try {
      ws.value.send(
        JSON.stringify({
          type: "presence:update",
          presence: presenceData,
        }),
      )
    } catch (err) {
      console.error("[flare.realtime] Failed to update presence:", err)
    }
  }

  function setState(newState: State) {
    state.value = newState
    if (!ws.value || ws.value.readyState !== WebSocket.OPEN) return
    try {
      ws.value.send(
        JSON.stringify({
          type: "state:set",
          state: newState,
        }),
      )
    } catch (err) {
      console.error("[flare.realtime] Failed to set room state:", err)
    }
  }

  function patchState(patch: Partial<State>) {
    state.value = { ...state.value, ...patch }
    if (!ws.value || ws.value.readyState !== WebSocket.OPEN) return
    try {
      ws.value.send(
        JSON.stringify({
          type: "state:patch",
          patch,
        }),
      )
    } catch (err) {
      console.error("[flare.realtime] Failed to patch room state:", err)
    }
  }

  // React to reactive room changes
  watch(
    () => toValue(room),
    (newRoom, oldRoom) => {
      if (newRoom !== oldRoom && connected.value) {
        disconnect()
        connect()
      }
    },
  )

  onMounted(() => {
    connect()
  })

  onScopeDispose(() => {
    disconnect()
  })

  return {
    connected,
    connecting,
    error,
    presence,
    history,
    state,
    latency,
    on,
    off,
    send,
    setPresence: updatePresence,
    setState,
    patchState,
    connect,
    disconnect,
  }
}

/**
 * High-level composable for live presence, user tracking, typing indicators, and cursors.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { myPresence, updatePresence, peers, onlineCount, onCursorMove } = usePresence("doc:42", {
 *   initial: { status: "viewing" }
 *   })
 *   </script>
 *   ```
 */
export function usePresence<T extends Record<string, any> = Record<string, any>>(
  room: MaybeRefOrGetter<string>,
  options: UsePresenceOptions<T> = {},
): UsePresenceReturn<T> {
  const realtime = useRealtime(room, { presence: options.initial })
  const myPresence = ref<T>({ ...options.initial } as T) as Ref<T>
  const throttleMs = options.throttle ?? 50
  let throttleTimer: any = null
  let pendingUpdate: Partial<T> | null = null

  function flushPresence() {
    if (pendingUpdate && realtime.connected.value) {
      realtime.setPresence(pendingUpdate)
      pendingUpdate = null
    }
  }

  function updatePresence(partial: Partial<T>) {
    myPresence.value = { ...myPresence.value, ...partial }
    pendingUpdate = { ...pendingUpdate, ...partial }

    if (!throttleTimer) {
      flushPresence()
      throttleTimer = setTimeout(() => {
        throttleTimer = null
        if (pendingUpdate) {
          flushPresence()
        }
      }, throttleMs)
    }
  }

  // Connected peers with their typed presence
  const peers = computed(() => {
    return (realtime.presence.value || []).map((u) => ({
      ...u,
      presence: (u.presence || {}) as T,
    }))
  })

  const onlineCount = computed(() => realtime.presence.value.length)

  function onCursorMove(e: { clientX: number; clientY: number }) {
    updatePresence({
      cursor: { x: Math.round(e.clientX), y: Math.round(e.clientY) },
    } as unknown as Partial<T>)
  }

  return {
    myPresence,
    updatePresence,
    peers,
    onlineCount,
    presence: realtime.presence,
    onCursorMove,
  }
}

/**
 * High-level composable for synchronized reactive room state across all connected users.
 *
 * @example
 *   ;```vue
 *   <script setup>
 *   const { state, patchState } = useRoomState("poll:101", { votes: 0 })
 *   </script>
 *   ```
 */
export function useRoomState<T extends Record<string, any> = Record<string, any>>(
  room: MaybeRefOrGetter<string>,
  initialState: T = {} as T,
): UseRoomStateReturn<T> {
  const realtime = useRealtime<Record<string, any>, T>(room)
  const state = ref<T>({ ...initialState }) as Ref<T>
  const synced = ref(false)

  // Sync when realtime state updates from DO
  watch(
    () => realtime.state.value,
    (newState) => {
      if (newState && Object.keys(newState).length > 0) {
        state.value = { ...state.value, ...newState } as T
        synced.value = true
      }
    },
    { deep: true },
  )

  function setState(newState: T) {
    state.value = newState
    realtime.setState(newState)
  }

  function patchState(partial: Partial<T>) {
    state.value = { ...state.value, ...partial } as T
    realtime.patchState(partial)
  }

  return {
    state,
    setState,
    patchState,
    synced,
  }
}
