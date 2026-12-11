import type { DurableObjectState, RealtimeMessage, RealtimeUser } from "../../../types"

/**
 * Constant-time string comparison to prevent timing oracle attacks on shared secrets. Returns true
 * only if both strings are identical. Always iterates the full length.
 */
function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a)
  const bBytes = new TextEncoder().encode(b)
  if (aBytes.length !== bBytes.length) {
    // Still iterate to consume constant time proportional to `a`
    let _diff = 0
    for (let i = 0; i < aBytes.length; i++) _diff |= aBytes[i]! ^ aBytes[i]!
    return false
  }
  let diff = 0
  for (let i = 0; i < aBytes.length; i++) diff |= aBytes[i]! ^ bBytes[i]!
  return diff === 0
}

/** Maximum byte-length of a serialised presence object per socket. */
const MAX_PRESENCE_BYTES = 4096

// WeakMap fallback for non-Cloudflare environments or test mocks
const attachmentFallback = new WeakMap<object, any>()

function setAttachment(ws: any, data: any) {
  if (typeof ws.serializeAttachment === "function") {
    try {
      ws.serializeAttachment(data)
      return
    } catch {
      // Fallback if serializeAttachment throws
    }
  }
  attachmentFallback.set(ws, data)
}

function getAttachment(ws: any): any {
  if (typeof ws.deserializeAttachment === "function") {
    try {
      const data = ws.deserializeAttachment()
      if (data !== undefined && data !== null) return data
    } catch {
      // Fallback
    }
  }
  return attachmentFallback.get(ws)
}

/**
 * Hard cap on concurrent WebSocket connections per room (overridable via MAX_CONNECTIONS_PER_ROOM
 * env).
 */
const MAX_CONNECTIONS_PER_ROOM = 100

/**
 * Cloudflare Durable Object implementing the WebSocket Hibernation API for NuxtFlare Realtime
 * rooms. Provides zero idle compute billing, instant peer-to-peer pub/sub, live presence tracking,
 * and synchronized room state.
 */
export class NuxtFlareRoomDO {
  ctx: DurableObjectState
  env: Record<string, any>
  private history: RealtimeMessage[] = []
  private historyLoaded = false
  private historyLimit = 50
  private lastSeq = 0
  private roomState: Record<string, any> = {}
  private stateLoaded = false

  constructor(ctx: DurableObjectState, env: Record<string, any>) {
    this.ctx = ctx
    this.env = env
    this.historyLimit = Number(env?.REALTIME_HISTORY_LIMIT || env?.historyLimit || 50)
  }

  private async loadHistory(): Promise<RealtimeMessage[]> {
    if (this.historyLoaded) return this.history
    if (this.ctx.storage && typeof this.ctx.storage.get === "function") {
      try {
        const [stored, storedSeq] = await Promise.all([
          this.ctx.storage.get<RealtimeMessage[]>("history"),
          this.ctx.storage.get<number>("last_seq"),
        ])
        this.history = stored || []
        this.lastSeq =
          storedSeq ||
          (this.history.length > 0
            ? this.history[this.history.length - 1].seq || this.history.length
            : 0)
      } catch {}
    }
    this.historyLoaded = true
    return this.history
  }

  private async recordHistory(msg: RealtimeMessage) {
    if (msg.type !== "message") return
    await this.loadHistory()
    this.history.push(msg)
    if (this.history.length > this.historyLimit) {
      this.history = this.history.slice(-this.historyLimit)
    }
    if (this.ctx.storage && typeof this.ctx.storage.put === "function") {
      try {
        await Promise.all([
          this.ctx.storage.put("history", this.history),
          this.ctx.storage.put("last_seq", this.lastSeq),
        ])
      } catch (err) {
        console.warn("[flare:room] Failed to persist message history:", err)
      }
    }
  }

  private async loadState(): Promise<Record<string, any>> {
    if (this.stateLoaded) return this.roomState
    if (this.ctx.storage && typeof this.ctx.storage.get === "function") {
      try {
        const stored = (await this.ctx.storage.get<Record<string, any>>("room_state")) || {}
        this.roomState = stored
      } catch {}
    }
    this.stateLoaded = true
    return this.roomState
  }

  private async saveState(state: Record<string, any>): Promise<void> {
    this.roomState = state
    if (this.ctx.storage && typeof this.ctx.storage.put === "function") {
      try {
        await this.ctx.storage.put("room_state", this.roomState)
      } catch (err) {
        console.warn("[flare:room] Failed to persist room state:", err)
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)

    // 1. WebSocket Upgrade Connection
    const upgradeHeader = request.headers.get("Upgrade") || request.headers.get("upgrade")
    if (upgradeHeader === "websocket") {
      return this.handleWebSocketUpgrade(request, url)
    }

    // 2. Server Control Endpoint: Broadcast (requires REALTIME_ROOM_SECRET if configured)
    if (url.pathname === "/broadcast" && request.method === "POST") {
      if (!this.isAuthorizedServerRequest(request)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      }
      try {
        const body = (await request.json()) as {
          event: string
          payload: unknown
          excludePeerId?: string
          sender?: string
        }

        await this.loadHistory()
        this.lastSeq++

        const msg: RealtimeMessage = {
          type: "message",
          id: `msg_${Date.now()}_${this.lastSeq}`,
          seq: this.lastSeq,
          event: body.event,
          payload: body.payload,
          sender: body.sender || "server",
          timestamp: Date.now(),
        }

        this.broadcast(msg, body.excludePeerId)
        return new Response(JSON.stringify({ ok: true }), {
          headers: { "Content-Type": "application/json" },
        })
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message || "Invalid broadcast payload" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        })
      }
    }

    // 3. Server Control Endpoint: Presence Roster
    if (url.pathname === "/presence" && request.method === "GET") {
      const presence = this.getPresenceList()
      return new Response(JSON.stringify({ presence, count: presence.length }), {
        headers: { "Content-Type": "application/json" },
      })
    }

    // 4. Server Control Endpoint: Synchronized Room State
    if (url.pathname === "/state" && request.method === "GET") {
      const state = await this.loadState()
      return new Response(JSON.stringify({ state }), {
        headers: { "Content-Type": "application/json" },
      })
    }

    if (url.pathname === "/state" && request.method === "POST") {
      if (!this.isAuthorizedServerRequest(request)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      }
      try {
        const body = (await request.json()) as {
          state?: Record<string, any>
          patch?: Record<string, any>
        }
        await this.loadState()
        if (body.patch) {
          this.roomState = { ...this.roomState, ...body.patch }
        } else if (body.state) {
          this.roomState = body.state
        }
        await this.saveState(this.roomState)
        this.broadcast({
          type: "state:sync",
          state: this.roomState,
          timestamp: Date.now(),
        })
        return new Response(JSON.stringify({ ok: true, state: this.roomState }), {
          headers: { "Content-Type": "application/json" },
        })
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message || "Failed to update state" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        })
      }
    }

    // 5. Server Control Endpoint: Message History Replay & Clear
    if (url.pathname === "/history" && request.method === "GET") {
      const history = await this.loadHistory()
      const limit = Number(url.searchParams.get("limit")) || this.historyLimit
      const sinceSeq = Number(
        url.searchParams.get("sinceSeq") || url.searchParams.get("lastSeq") || -1,
      )
      const sinceTime = Number(url.searchParams.get("since") || 0)

      let filtered = history
      if (sinceSeq >= 0) {
        filtered = history.filter((m) => (m.seq ?? 0) > sinceSeq)
      } else if (sinceTime > 0) {
        filtered = history.filter((m) => (m.timestamp ?? 0) > sinceTime)
      }

      if (filtered.length > limit) {
        filtered = filtered.slice(-limit)
      }

      return new Response(
        JSON.stringify({
          history: filtered,
          count: filtered.length,
          lastSeq: this.lastSeq,
        }),
        {
          headers: { "Content-Type": "application/json" },
        },
      )
    }

    if (url.pathname === "/history" && request.method === "DELETE") {
      if (!this.isAuthorizedServerRequest(request)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      }
      this.history = []
      if (this.ctx.storage && typeof this.ctx.storage.delete === "function") {
        try {
          await this.ctx.storage.delete("history")
        } catch {}
      }
      return new Response(JSON.stringify({ ok: true, cleared: true }), {
        headers: { "Content-Type": "application/json" },
      })
    }

    // 6. Server Control Endpoint: Disconnect User
    if (url.pathname === "/disconnect" && request.method === "POST") {
      if (!this.isAuthorizedServerRequest(request)) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        })
      }
      try {
        const { userId } = (await request.json()) as { userId?: string }
        let disconnected = 0

        if (userId) {
          const sockets = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
          for (const ws of sockets) {
            const att = getAttachment(ws)
            if (att?.user?.id === userId) {
              try {
                ws.close(1000, "Disconnected by server")
                disconnected++
              } catch {
                // Ignore close error
              }
            }
          }
        }

        return new Response(JSON.stringify({ ok: true, disconnected }), {
          headers: { "Content-Type": "application/json" },
        })
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err.message || "Failed to disconnect" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        })
      }
    }

    return new Response("Not Found", { status: 404 })
  }

  /** Upgrades incoming HTTP request to a hibernated WebSocket connection. */
  private handleWebSocketUpgrade(request: Request, _url: URL): Response {
    // Enforce max connections per room
    const maxConns =
      Number(this.env?.MAX_CONNECTIONS_PER_ROOM || this.env?.maxConnectionsPerRoom) ||
      MAX_CONNECTIONS_PER_ROOM
    const activeSockets = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
    if (activeSockets.length >= maxConns) {
      return new Response(`Room connection limit reached (max: ${maxConns})`, { status: 503 })
    }

    // Resolve user details ONLY from request headers set by the trusted route handler.
    const isAnonymous = request.headers.get("x-flare-is-anonymous") === "1"
    const userId =
      request.headers.get("x-flare-user-id") ||
      `peer_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`

    const name = request.headers.get("x-flare-user-name") || "Anonymous"
    const avatar = request.headers.get("x-flare-user-avatar") || null

    let metadata: Record<string, unknown> | undefined
    const metaHeader = request.headers.get("x-flare-user-meta")
    if (metaHeader) {
      try {
        metadata = JSON.parse(metaHeader)
      } catch {
        // Ignore invalid metadata
      }
    }

    let initialPresence: Record<string, any> | undefined
    const presenceHeader = request.headers.get("x-flare-user-presence")
    if (presenceHeader) {
      try {
        initialPresence = JSON.parse(presenceHeader)
      } catch {
        // Ignore invalid presence
      }
    }

    const user: RealtimeUser = {
      id: userId,
      name,
      avatar,
      metadata,
      presence: initialPresence || {},
      joinedAt: Date.now(),
      isAnonymous,
    }

    // Initialize Cloudflare WebSocketPair
    const pair = new (globalThis as any).WebSocketPair()
    const client = pair[0] || (pair as any).client
    const server = pair[1] || (pair as any).server

    // Accept WebSocket into Durable Object Hibernation API
    if (typeof this.ctx.acceptWebSocket === "function") {
      this.ctx.acceptWebSocket(server, [userId])
    }

    // Store user state directly in the hibernated attachment
    setAttachment(server, { user })

    // Send initial presence roster to the newly connected peer
    const currentRoster = this.getPresenceList()
    try {
      server.send(
        JSON.stringify({
          type: "presence:sync",
          presence: currentRoster,
          timestamp: Date.now(),
        } satisfies RealtimeMessage),
      )
    } catch {
      // Socket not ready
    }

    // Parse reconnection parameters for selective history replay
    const lastSeq = Number(
      _url.searchParams.get("lastSeq") ||
        _url.searchParams.get("sinceSeq") ||
        request.headers.get("x-flare-last-seq") ||
        -1,
    )
    const sinceTime = Number(
      _url.searchParams.get("since") ||
        _url.searchParams.get("sinceTime") ||
        request.headers.get("x-flare-since") ||
        0,
    )
    const lastMsgId =
      _url.searchParams.get("lastMessageId") ||
      _url.searchParams.get("lastId") ||
      request.headers.get("x-flare-last-id")

    const isReconnecting = lastSeq >= 0 || !!lastMsgId || sinceTime > 0

    // Send message history to the newly connected or reconnected peer
    const allowAnonHistory =
      this.env?.REALTIME_ALLOW_ANONYMOUS_HISTORY === "1" ||
      this.env?.REALTIME_ALLOW_ANONYMOUS_HISTORY === true
    if (!user.isAnonymous || allowAnonHistory) {
      void this.loadHistory().then((history) => {
        if (history.length > 0) {
          let replayList = history

          if (lastSeq >= 0) {
            replayList = history.filter((m) => (m.seq ?? 0) > lastSeq)
          } else if (lastMsgId) {
            const idx = history.findIndex((m) => m.id === lastMsgId)
            if (idx !== -1) {
              replayList = history.slice(idx + 1)
            }
          } else if (sinceTime > 0) {
            replayList = history.filter((m) => (m.timestamp ?? 0) > sinceTime)
          }

          try {
            server.send(
              JSON.stringify({
                type: "history:sync",
                history: replayList,
                replay: isReconnecting,
                lastSeq: this.lastSeq,
                timestamp: Date.now(),
              } satisfies RealtimeMessage),
            )
          } catch {}
        }
      })
    }

    // Send initial synchronized room state to the newly connected peer
    void this.loadState().then((state) => {
      if (Object.keys(state).length > 0) {
        try {
          server.send(
            JSON.stringify({
              type: "state:sync",
              state,
              timestamp: Date.now(),
            } satisfies RealtimeMessage),
          )
        } catch {}
      }
    })

    // Broadcast join notification to all other peers in the room
    this.broadcast(
      {
        type: "presence:join",
        user,
        timestamp: Date.now(),
      },
      server,
    )

    try {
      return new Response(null, {
        status: 101,
        webSocket: client,
      } as any)
    } catch {
      // Fallback for non-workerd runtimes (e.g. Node.js unit tests)
      const res = new Response(null, { status: 200 })
      Object.defineProperty(res, "status", { value: 101 })
      Object.defineProperty(res, "webSocket", { value: client })
      return res
    }
  }

  /** Receives incoming WebSocket message from a hibernated client. */
  async webSocketMessage(ws: any, message: string | ArrayBuffer) {
    try {
      // Rate limiting: max 40 messages per 10 seconds per socket to accommodate cursor moves.
      const now = Date.now()
      const att = getAttachment(ws) || {}
      const windowStart = att.rateLimitWindow || now
      let msgCount = att.msgCount || 0

      if (now - windowStart >= 10000) {
        // Reset the rolling 10-second window
        setAttachment(ws, { ...att, rateLimitWindow: now, msgCount: 1 })
      } else {
        msgCount++
        if (msgCount > 40) {
          setAttachment(ws, { ...att, rateLimitWindow: windowStart, msgCount })
          try {
            ws.close(1008, "Rate limit exceeded")
          } catch {
            // Ignore close error
          }
          return
        }
        setAttachment(ws, { ...att, rateLimitWindow: windowStart, msgCount })
      }

      let text = ""
      if (typeof message === "string") {
        text = message
      } else if (message instanceof ArrayBuffer) {
        text = new TextDecoder().decode(message)
      } else if (ArrayBuffer.isView(message as any)) {
        text = new TextDecoder().decode((message as any).buffer)
      }

      const data = JSON.parse(text)

      // Heartbeat ping/pong response
      if (data.type === "ping") {
        try {
          ws.send(JSON.stringify({ type: "pong", timestamp: Date.now() }))
        } catch {
          // ignore
        }
        return
      }

      // Dynamic presence update (e.g. live cursors, typing status, user metadata)
      if (data.type === "presence:update") {
        const attachment = getAttachment(ws) || {}
        if (attachment.user) {
          const merged = {
            ...attachment.user.presence,
            ...data.presence,
          }
          // Enforce presence size cap — close socket if exceeded (RFC 6455 §7.4.1 code 1009)
          if (JSON.stringify(merged).length > MAX_PRESENCE_BYTES) {
            try {
              ws.close(1009, "Presence payload too large")
            } catch {
              // Ignore close error
            }
            return
          }
          attachment.user.presence = merged
          setAttachment(ws, attachment)
          this.broadcast(
            {
              type: "presence:update",
              user: attachment.user,
              timestamp: Date.now(),
            },
            ws, // exclude self because client already has optimistic local state
          )
        }
        return
      }

      // Shared room state patch (incremental merge) — requires authorized role
      if (data.type === "state:patch" && data.patch) {
        const att = getAttachment(ws)
        if (!this.isStateWriteAuthorized(att?.user)) {
          try {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "unauthorized",
                message: "Not authorized to mutate room state",
              }),
            )
          } catch {}
          return
        }
        await this.loadState()
        this.roomState = { ...this.roomState, ...data.patch }
        await this.saveState(this.roomState)
        this.broadcast(
          {
            type: "state:patch",
            state: this.roomState,
            payload: data.patch,
            sender: att?.user?.id,
            timestamp: Date.now(),
          },
          ws,
        )
        return
      }

      // Shared room state replace — requires authorized role
      if (data.type === "state:set" && data.state) {
        const att = getAttachment(ws)
        if (!this.isStateWriteAuthorized(att?.user)) {
          try {
            ws.send(
              JSON.stringify({
                type: "error",
                code: "unauthorized",
                message: "Not authorized to mutate room state",
              }),
            )
          } catch {}
          return
        }
        await this.saveState(data.state)
        this.broadcast(
          {
            type: "state:set",
            state: this.roomState,
            sender: att?.user?.id,
            timestamp: Date.now(),
          },
          ws,
        )
        return
      }

      // Application message broadcast
      if (data.type === "message" && data.event) {
        const attachment = getAttachment(ws)
        const user: RealtimeUser | undefined = attachment?.user

        await this.loadHistory()
        this.lastSeq++

        const outbound: RealtimeMessage = {
          type: "message",
          id: data.id || `msg_${Date.now()}_${this.lastSeq}`,
          seq: this.lastSeq,
          event: data.event,
          payload: data.payload,
          sender: user?.id,
          user,
          timestamp: Date.now(),
        }

        // Broadcast to all peers (broadcast records into history buffer)
        this.broadcast(outbound, data.self === false ? ws : undefined)
      }
    } catch {
      // Ignore malformed message frames
    }
  }

  /** Triggered when a hibernated WebSocket connection closes. */
  async webSocketClose(ws: any, _code: number, _reason: string, _wasClean: boolean) {
    const attachment = getAttachment(ws)
    if (attachment?.user) {
      this.broadcast(
        {
          type: "presence:leave",
          user: attachment.user,
          timestamp: Date.now(),
        },
        ws,
      )
    }

    // Schedule cleanup alarm if room has no remaining connections
    const remaining = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
    if (remaining.length === 0 && this.ctx.storage?.setAlarm) {
      try {
        // Run cleanup alarm after 30 minutes of inactivity
        await this.ctx.storage.setAlarm(Date.now() + 30 * 60 * 1000)
      } catch {}
    }
  }

  /** Durable Object alarm handler for idle room cleanup. */
  async alarm() {
    const activeSockets = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
    if (activeSockets.length === 0) {
      // Room is still idle; clear in-memory caches to release memory
      this.historyLoaded = false
      this.stateLoaded = false
      this.history = []
      this.roomState = {}
    }
  }

  /** Triggered when a WebSocket encounters an unrecoverable error. */
  async webSocketError(ws: any, _error: unknown) {
    try {
      ws.close(1011, "WebSocket error")
    } catch {
      // Ignore
    }
  }

  /** Broadcasts a message to all connected WebSockets in the room. */
  private broadcast(message: RealtimeMessage, exclude?: any) {
    // Record into history buffer for replay
    void this.recordHistory(message)

    const sockets = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
    const serialized = JSON.stringify(message)

    for (const ws of sockets) {
      if (exclude) {
        if (typeof exclude === "string") {
          const att = getAttachment(ws)
          if (att?.user?.id === exclude) continue
        } else if (ws === exclude) {
          continue
        }
      }

      try {
        ws.send(serialized)
      } catch {
        // Socket may have disconnected or be closing
      }
    }
  }

  /** Returns current active users list in the room. */
  private getPresenceList(): RealtimeUser[] {
    const sockets = this.ctx.getWebSockets ? this.ctx.getWebSockets() : []
    const users: RealtimeUser[] = []
    const seen = new Set<string>()

    for (const ws of sockets) {
      const att = getAttachment(ws)
      const user = att?.user
      if (user?.id && !seen.has(user.id)) {
        seen.add(user.id)
        users.push(user)
      }
    }

    return users
  }

  /** Validates internal server control requests against REALTIME_ROOM_SECRET (or app secret). */
  private isAuthorizedServerRequest(request: Request): boolean {
    const roomSecret =
      this.env?.REALTIME_ROOM_SECRET || this.env?.roomSecret || this.env?.NUXT_APP_SECRET
    if (!roomSecret) {
      return import.meta.dev || (typeof process !== "undefined" && process.env?.NODE_ENV === "test")
    }
    const provided = request.headers.get("x-flare-room-secret") || ""
    return timingSafeEqual(provided, String(roomSecret))
  }

  /**
   * Authorizes client state mutation (state:patch / state:set). Restricts anonymous users by
   * default unless REALTIME_ALLOW_ANONYMOUS_STATE_WRITE is enabled, or matches against configured
   * REALTIME_STATE_WRITE_ROLES.
   */
  private isStateWriteAuthorized(user?: RealtimeUser): boolean {
    if (!user) return false
    const rawRoles = this.env?.REALTIME_STATE_WRITE_ROLES || this.env?.stateWriteRoles
    if (rawRoles) {
      const allowed = (Array.isArray(rawRoles) ? rawRoles : String(rawRoles).split(","))
        .map((r: string) => r.trim().toLowerCase())
        .filter(Boolean)
      const userRole = String((user as any).role || user.metadata?.role || "").toLowerCase()
      return allowed.includes(userRole)
    }
    if (user.isAnonymous) {
      return (
        this.env?.REALTIME_ALLOW_ANONYMOUS_STATE_WRITE === "1" ||
        this.env?.REALTIME_ALLOW_ANONYMOUS_STATE_WRITE === true
      )
    }
    return true
  }
}
