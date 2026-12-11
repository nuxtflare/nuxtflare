export interface RealtimeOptions {
  /**
   * Base route path for WebSocket connections.
   *
   * @default "/api/realtime/ws"
   */
  path?: string

  /**
   * Cloudflare Durable Object binding name.
   *
   * @default "FLARE_ROOM_DO"
   */
  binding?: string

  /**
   * Enable presence tracking (automatic join/leave events and active roster sync).
   *
   * @default true
   */
  presence?: boolean

  /**
   * Require authenticated session to connect to rooms.
   *
   * @default false
   */
  requireAuth?: boolean

  /**
   * Alias for `requireAuth`. Require authenticated session to connect to rooms.
   *
   * @default false
   */
  auth?: boolean

  /**
   * Maximum concurrent WebSocket connections allowed per room.
   *
   * @default 100
   */
  maxConnectionsPerRoom?: number

  /**
   * Maximum recent messages retained in the room's replay buffer in Durable Object storage.
   *
   * @default 50
   */
  historyLimit?: number

  /**
   * Ping/heartbeat interval in milliseconds.
   *
   * @default 30000
   */
  heartbeatInterval?: number

  /** Alias for heartbeatInterval. */
  heartbeat?: number

  /** Auto-reconnect enabled by default on client composable. */
  reconnect?: boolean

  /** Replay unreceived messages automatically on reconnect using sequence numbers. @default true */
  replayOnReconnect?: boolean
}

export interface RealtimePeer {
  id: string
  roomId: string
  ctx: {
    user: RealtimeUser | Record<string, any> | null
    [key: string]: any
  }
}

export interface RealtimeHandlerOptions {
  connect?(peer: RealtimePeer): void | Promise<void>
  disconnect?(peer: RealtimePeer): void | Promise<void>
  message?(peer: RealtimePeer, event: string, payload: any): void | Promise<void>
}

export interface RealtimeHandlerRegistration {
  pattern: string
  handlers: RealtimeHandlerOptions
}

export interface RealtimeUser<TPresence = Record<string, any>> {
  id: string
  name?: string | null
  avatar?: string | null
  metadata?: Record<string, unknown>
  presence?: TPresence
  joinedAt: number
  isAnonymous?: boolean
}

export interface RealtimeMessage<T = unknown> {
  type:
    | "message"
    | "presence:sync"
    | "presence:join"
    | "presence:leave"
    | "presence:update"
    | "state:sync"
    | "state:set"
    | "state:patch"
    | "history:sync"
    | "ping"
    | "pong"
  event?: string
  payload?: T
  sender?: string
  user?: RealtimeUser
  presence?: RealtimeUser[]
  state?: Record<string, any>
  history?: RealtimeMessage[]
  id?: string
  seq?: number
  replay?: boolean
  lastSeq?: number
  timestamp?: number
}

/** Defines a type-safe schema definition for a room's synchronized state. */
export interface RoomStateSchema<T extends Record<string, any> = Record<string, any>> {
  name?: string
  initialState?: T
  validator?: (state: unknown) => state is T
}

export interface UsePresenceOptions<T extends Record<string, any> = Record<string, any>> {
  /** Initial presence state */
  initial?: T
  /** Minimum interval in milliseconds between broadcast updates (throttling). @default 50 */
  throttle?: number
}

export interface UsePresenceReturn<T extends Record<string, any> = Record<string, any>> {
  /** My own current presence state */
  myPresence: any
  /** Update my presence state (throttled) */
  updatePresence: (partial: Partial<T>) => void
  /** Connected peers in the room with their presence data (excluding self) */
  peers: any
  /** Total number of online peers including self */
  onlineCount: any
  /** All connected users including self */
  presence: any
  /** Helper to track and broadcast mouse/cursor coordinates on an element or window */
  onCursorMove: (e: { clientX: number; clientY: number }) => void
}

export interface UseRoomStateReturn<T extends Record<string, any> = Record<string, any>> {
  /** Current synchronized room state */
  state: any
  /** Replace entire room state */
  setState: (newState: T) => void
  /** Merge partial update into room state */
  patchState: (partial: Partial<T>) => void
  /** Whether initial state sync has completed */
  synced: any
}
