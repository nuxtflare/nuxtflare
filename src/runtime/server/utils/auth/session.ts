import {
  getRequestHeader,
  getSession,
  updateSession,
  clearSession,
  useSession,
  createError,
  type RequestEvent,
} from "nuxt/server"

import { getD1Binding } from "../../../db"
import { getKVBinding } from "../../../kv"
import type { NuxtFlareUser } from "../../../types/auth"
import { resolveAuthTableName, type AuthTableOverrideOptions } from "./auth-schema-resolver"

export type { AuthTableOverrideOptions }

function resolveDbBindingName(event?: RequestEvent): string {
  return (
    ((event?.context as any)?.cloudflare?.env as any)?.FLARE_DEFAULT_DB_BINDING ||
    (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING ||
    "DB"
  )
}

/**
 * Returns the current authenticated user session data from sealed cookie. Powered by Nuxt 4.6+
 * native session, with fallback to global session helpers.
 *
 * @example
 *   ;```ts
 *   const session = await getAuthSession(event)
 *   if (session?.user) {
 *     console.log("Logged in user:", session.user.id)
 *   }
 *   ```
 */
export async function getAuthSession<T = any>(
  event: RequestEvent,
  options?: AuthTableOverrideOptions,
): Promise<T> {
  if (options && ("userTable" in options || "sessionTable" in options)) {
    if ("userTable" in options) await resolveAuthTableName(event, "user", options)
    if ("sessionTable" in options) await resolveAuthTableName(event, "session", options)
  }
  try {
    const s = await getSession(event)
    if (s?.data && Object.keys(s.data).length > 0) {
      return s.data as T
    }
  } catch {}
  if (typeof (globalThis as any).getAuthSession === "function") {
    try {
      return await (globalThis as any).getAuthSession(event)
    } catch {}
  }
  if (typeof (globalThis as any).getUserSession === "function") {
    try {
      return await (globalThis as any).getUserSession(event)
    } catch {}
  }
  return {} as T
}

/**
 * Updates the sealed session cookie with user session data. Powered by Nuxt 4.6+ native session,
 * and syncs with global session helpers if present.
 *
 * @example
 *   ;```ts
 *   await setAuthSession(event, { user: { id: "u_1", email: "user@example.com" } })
 *   ```
 */
export async function setAuthSession(
  event: RequestEvent,
  sessionData: Record<string, unknown>,
  config?: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    await updateSession(event, config, sessionData)
  } catch {}
  if (typeof (globalThis as any).setAuthSession === "function") {
    try {
      await (globalThis as any).setAuthSession(event, sessionData, config)
    } catch {}
  }
  if (typeof (globalThis as any).setUserSession === "function") {
    try {
      await (globalThis as any).setUserSession(event, sessionData, config)
    } catch {}
  }
  return sessionData
}

/**
 * Clears the session cookie and revokes the backing D1/KV device session when present. Powered by
 * Nuxt 4.6+ native session, and syncs with global session helpers if present.
 *
 * @example
 *   ;```ts
 *   await clearAuthSession(event)
 *   ```
 */
export async function clearAuthSession(
  event: RequestEvent,
  config?: Record<string, unknown>,
): Promise<boolean> {
  try {
    const current = await getAuthSession(event).catch(() => null)
    const userId = current?.user?.id
    const sessionId = current?.session?.sessionId
    if (typeof userId === "string" && typeof sessionId === "string") {
      await revokeDeviceSession(event, userId, sessionId).catch(() => false)
    }
  } catch {}
  try {
    await clearSession(event, config)
  } catch {}
  if (typeof (globalThis as any).clearAuthSession === "function") {
    try {
      await (globalThis as any).clearAuthSession(event, config)
    } catch {}
  }
  if (typeof (globalThis as any).clearUserSession === "function") {
    try {
      await (globalThis as any).clearUserSession(event, config)
    } catch {}
  }
  return true
}

/**
 * Requires an active user session, throwing 401 Unauthorized if not authenticated.
 *
 * @example
 *   ;```ts
 *   const session = await requireAuthSession(event)
 *   console.log("Authorized user:", session.user.id)
 *   ```
 */
export async function requireAuthSession<T = any>(
  event: RequestEvent,
  opts?: Record<string, unknown> & AuthTableOverrideOptions,
): Promise<T> {
  const session = await getAuthSession(event, opts)
  if (!session?.user?.id) {
    if (typeof (globalThis as any).requireAuthSession === "function") {
      return (globalThis as any).requireAuthSession(event, opts)
    }
    if (typeof (globalThis as any).requireUserSession === "function") {
      return (globalThis as any).requireUserSession(event, opts)
    }
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Authentication required",
    })
  }
  return session as T
}

/** @deprecated Use `getAuthSession` instead. */
export const getUserSession = getAuthSession
/** @deprecated Use `setAuthSession` instead. */
export const setUserSession = setAuthSession
/** @deprecated Use `clearAuthSession` instead. */
export const clearUserSession = clearAuthSession
/** @deprecated Use `requireAuthSession` instead. */
export const requireUserSession = requireAuthSession

export { useSession }

export async function hashSessionToken(secret: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(secret)
  const hashBuffer = await crypto.subtle.digest("SHA-256", data)
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

export interface CreateDeviceSessionOptions extends AuthTableOverrideOptions {
  provider?: string
  maxAge?: number
  maxSessionsPerUser?: number
  backend?: "cookie" | "kv"
}

export interface DeviceSessionRecord {
  sessionId: string
  tokenSecret: string
  tokenHash: string
  clientType: string
  userAgent: string | null
  ipAddress: string | null
  loggedInAt: number
  expiresAt: number
}

/**
 * Creates a new multi-device session, handles LRU eviction if limits are exceeded, and saves into
 * D1 (and KV if backend="kv").
 *
 * @example
 *   ;```ts
 *   const deviceSession = await createDeviceSession(event, user, {
 *     backend: "kv",
 *     maxSessionsPerUser: 5,
 *   })
 *   ```
 */
export async function createDeviceSession(
  event: RequestEvent,
  user: NuxtFlareUser,
  options: CreateDeviceSessionOptions = {},
): Promise<DeviceSessionRecord> {
  const sessionId = crypto.randomUUID()
  const tokenSecret = crypto.randomUUID()
  const tokenHash = await hashSessionToken(tokenSecret)

  const clientType = getRequestHeader(event, "x-client-type") || "web"
  const userAgent = getRequestHeader(event, "user-agent") || null
  const ipAddress =
    getRequestHeader(event, "cf-connecting-ip") ||
    getRequestHeader(event, "x-forwarded-for")?.split(",")[0]?.trim() ||
    null

  const now = Date.now()
  const maxAge = options.maxAge || 604800 // 7 days in seconds
  const expiresAt = now + maxAge * 1000
  const maxSessions = options.maxSessionsPerUser ?? 5

  // 1. D1 Operations
  let d1: any
  try {
    d1 = getD1Binding(resolveDbBindingName(event), event)
  } catch {
    d1 = null
  }

  if (d1) {
    const sessionTableName = await resolveAuthTableName(event, "session", options)
    // Insert new session into 'session' table
    await d1
      .prepare(`
        INSERT INTO ${sessionTableName} (id, user_id, token, client_type, user_agent, ip_address, created_at, updated_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .bind(sessionId, user.id, tokenHash, clientType, userAgent, ipAddress, now, now, expiresAt)
      .run()

    // Enforce LRU eviction if active session count exceeds maxSessionsPerUser
    if (maxSessions > 0) {
      const activeSessions = await d1
        .prepare(`SELECT id FROM ${sessionTableName} WHERE user_id = ? ORDER BY updated_at ASC`)
        .bind(user.id)
        .all()

      const results = activeSessions.results || []
      if (results.length > maxSessions) {
        const excessCount = results.length - maxSessions
        const toEvict = results.slice(0, excessCount).map((r: any) => r.id)

        for (const evictId of toEvict) {
          await d1.prepare(`DELETE FROM ${sessionTableName} WHERE id = ?`).bind(evictId).run()

          // If KV backend is enabled, invalidate from KV too
          if (options.backend === "kv") {
            try {
              const kv = getKVBinding("KV", event)
              await kv.delete(`session:${evictId}`)
            } catch {}
          }
        }
      }
    }
  }

  // 2. KV Operation (when session.backend = "kv")
  if (options.backend === "kv") {
    try {
      const kv = getKVBinding("KV", event)
      const kvPayload = {
        sessionId,
        tokenHash,
        userId: user.id,
        user,
        clientType,
        ipAddress,
        userAgent,
        expiresAt,
        loggedInAt: now,
        tenantId: (event as any)?.context?.tenant?.id ?? null,
      }
      await kv.put(`session:${sessionId}`, JSON.stringify(kvPayload), {
        expirationTtl: maxAge,
      })
    } catch (err: any) {
      console.warn("[flare] Failed to store session in KV:", err.message)
    }
  }

  return {
    sessionId,
    tokenSecret,
    tokenHash,
    clientType,
    userAgent,
    ipAddress,
    loggedInAt: now,
    expiresAt,
  }
}

/**
 * Throttled sliding-window update of last_active. Runs at most once every 15 minutes to preserve D1
 * write quotas.
 *
 * @example
 *   ;```ts
 *   await touchDeviceSession(event, session)
 *   ```
 */
export async function touchDeviceSession(
  event: RequestEvent,
  session: any,
  options?: AuthTableOverrideOptions,
): Promise<void> {
  if (!session?.sessionId) return

  const now = Date.now()
  const fifteenMinutes = 15 * 60 * 1000

  if (session.lastActiveUpdated && now - session.lastActiveUpdated < fifteenMinutes) {
    return
  }

  session.lastActiveUpdated = now

  const updateTask = async () => {
    try {
      const d1 = getD1Binding(resolveDbBindingName(event), event)
      const sessionTableName = await resolveAuthTableName(event, "session", options)
      await d1
        .prepare(`UPDATE ${sessionTableName} SET updated_at = ? WHERE id = ?`)
        .bind(now, session.sessionId)
        .run()
    } catch {}
    // Persist throttle timestamp in the sealed session cookie so subsequent requests skip D1 writes
    try {
      await updateSession(event, undefined, { ...session, lastActiveUpdated: now })
    } catch {}
  }

  // Non-blocking execution via waitUntil if running on Cloudflare Workers
  const ctx = (event as any).context?.cloudflare?.context
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(updateTask())
  } else {
    updateTask().catch(() => {})
  }
}

export interface SessionListItem {
  id: string
  clientType: string
  userAgent: string | null
  ipAddress: string | null
  lastActive: number
  expiresAt: number
  isCurrent: boolean
}

/**
 * Lists all active device sessions for a user, sorted by last_active descending.
 *
 * @example
 *   ;```ts
 *   const sessions = await listDeviceSessions(event, user.id, currentSessionId)
 *   ```
 */
export async function listDeviceSessions(
  event: RequestEvent,
  userId: string,
  currentSessionId?: string,
  options?: AuthTableOverrideOptions,
): Promise<SessionListItem[]> {
  const sessionTableName = await resolveAuthTableName(event, "session", options)
  try {
    const d1 = getD1Binding(resolveDbBindingName(event), event)

    const res = await d1
      .prepare(
        `SELECT id, client_type, user_agent, ip_address, updated_at as last_active, expires_at FROM ${sessionTableName} WHERE user_id = ? ORDER BY updated_at DESC`,
      )
      .bind(userId)
      .all()

    const rows = res.results || []
    return rows.map((r: any) => ({
      id: r.id,
      clientType: r.client_type || "web",
      userAgent: r.user_agent || null,
      ipAddress: r.ip_address || null,
      lastActive: r.last_active,
      expiresAt: r.expires_at,
      isCurrent: r.id === currentSessionId,
    }))
  } catch {
    return []
  }
}

/**
 * Revokes a single session belonging to the user.
 *
 * @example
 *   ;```ts
 *   const success = await revokeDeviceSession(event, user.id, sessionId)
 *   ```
 */
export async function revokeDeviceSession(
  event: RequestEvent,
  userId: string,
  sessionIdToRevoke: string,
  options?: AuthTableOverrideOptions,
): Promise<boolean> {
  const sessionTableName = await resolveAuthTableName(event, "session", options)
  try {
    const d1 = getD1Binding(resolveDbBindingName(event), event)

    const res = await d1
      .prepare(`DELETE FROM ${sessionTableName} WHERE id = ? AND user_id = ?`)
      .bind(sessionIdToRevoke, userId)
      .run()

    const changes = (res as any)?.meta?.changes ?? (res as any)?.changes ?? 0

    // KV Invalidation
    let kvFound = false
    try {
      const kv = getKVBinding("KV", event)
      const kvData = (await kv.get(`session:${sessionIdToRevoke}`, { type: "json" })) as any
      if (kvData && kvData.userId === userId) {
        kvFound = true
        await kv.delete(`session:${sessionIdToRevoke}`)
      }
    } catch {}

    // Return true if either D1 row or KV session was removed
    return changes > 0 || kvFound
  } catch {
    return false
  }
}

/**
 * Revokes all sessions for the given user.
 *
 * @example
 *   ;```ts
 *   await revokeAllDeviceSessions(event, user.id)
 *   ```
 */
export async function revokeAllDeviceSessions(
  event: RequestEvent,
  userId: string,
  options?: AuthTableOverrideOptions,
): Promise<boolean> {
  const sessionTableName = await resolveAuthTableName(event, "session", options)
  try {
    const d1 = getD1Binding(resolveDbBindingName(event), event)

    // Find all session IDs to clear KV
    const res = await d1
      .prepare(`SELECT id FROM ${sessionTableName} WHERE user_id = ?`)
      .bind(userId)
      .all()
    const sessionIds = (res.results || []).map((r: any) => r.id)

    await d1.prepare(`DELETE FROM ${sessionTableName} WHERE user_id = ?`).bind(userId).run()

    // Clear KV keys
    try {
      const kv = getKVBinding("KV", event)
      for (const id of sessionIds) {
        await kv.delete(`session:${id}`)
      }
    } catch {}

    return true
  } catch {
    return false
  }
}

/**
 * Revokes all sessions for the given user EXCEPT the current active session.
 *
 * @example
 *   ;```ts
 *   await revokeOtherDeviceSessions(event, user.id, currentSessionId)
 *   ```
 */
export async function revokeOtherDeviceSessions(
  event: RequestEvent,
  userId: string,
  currentSessionId?: string,
  options?: AuthTableOverrideOptions,
): Promise<boolean> {
  if (!currentSessionId) return false

  const sessionTableName = await resolveAuthTableName(event, "session", options)
  try {
    const d1 = getD1Binding(resolveDbBindingName(event), event)

    const res = await d1
      .prepare(`SELECT id FROM ${sessionTableName} WHERE user_id = ? AND id != ?`)
      .bind(userId, currentSessionId)
      .all()
    const sessionIds = (res.results || []).map((r: any) => r.id)

    await d1
      .prepare(`DELETE FROM ${sessionTableName} WHERE user_id = ? AND id != ?`)
      .bind(userId, currentSessionId)
      .run()

    // Clear KV keys
    try {
      const kv = getKVBinding("KV", event)
      for (const id of sessionIds) {
        await kv.delete(`session:${id}`)
      }
    } catch {}

    return true
  } catch {
    return false
  }
}

/**
 * Validates whether a session ID is still valid in KV (sub-millisecond remote revocation check).
 *
 * @example
 *   ;```ts
 *   const isValid = await verifyKVSession(event, sessionId)
 *   ```
 */
export async function verifyKVSession(event: RequestEvent, sessionId: string): Promise<boolean> {
  try {
    const kv = getKVBinding("KV", event)
    const data = (await kv.get(`session:${sessionId}`, { type: "json" })) as any
    if (!data) return false
    // Tenant binding check: if session was issued on a tenant and current request is on a tenant,
    // they must match. Sessions without tenantId are tenant-agnostic (e.g. admin sessions).
    const sessionTenantId: string | null = data.tenantId ?? null
    const requestTenantId: string | null = (event as any)?.context?.tenant?.id ?? null
    if (sessionTenantId && requestTenantId && sessionTenantId !== requestTenantId) {
      return false // Cross-tenant session reuse rejected
    }
    // Check if session has expired based on expiresAt timestamp
    if (data.expiresAt && Date.now() > data.expiresAt) {
      try {
        await kv.delete(`session:${sessionId}`)
      } catch {}
      return false
    }
    return true
  } catch {
    return true // Fallback to cookie validity if KV unavailable
  }
}
