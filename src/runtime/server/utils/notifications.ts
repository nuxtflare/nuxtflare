import type { RequestEvent } from "nuxt/server"

import type {
  NotificationChannel,
  NotificationRecord,
  PushSubscriptionRecord,
  SendNotificationRequest,
} from "../../../types"
import { getCloudflareEnv } from "../../bindings"
import type { D1Database } from "../../types/d1"
import { getNuxtFlareConfig } from "./config"
import { nanoid } from "./crypto"
import { sendMail } from "./mail"
import { resolveTableName } from "./table-names"
import { signVapidHeader, encryptWebPushPayload } from "./vapid"

// ── Helpers ───────────────────────────────────────────────────────────────

function getD1(event?: RequestEvent): D1Database {
  const env = getCloudflareEnv(event)
  const bindingName = env.FLARE_DEFAULT_DB_BINDING || process.env.FLARE_DEFAULT_DB_BINDING || "DB"
  const db = env[bindingName] as D1Database | undefined
  if (!db) throw new Error("[flare/notifications] D1 database binding not found")
  return db
}

function getTable(event?: RequestEvent): string {
  const cfg = getNuxtFlareConfig(event).notifications
  return (
    cfg?.tableName ||
    process.env.FLARE_NOTIFICATIONS_TABLE ||
    resolveTableName("notification", event)
  )
}

function getPushTable(event?: RequestEvent): string {
  return resolveTableName("push_subscription", event)
}

function parseChannels(raw: string): NotificationChannel[] {
  try {
    return JSON.parse(raw) as NotificationChannel[]
  } catch {
    return ["in-app"]
  }
}

function rowToRecord(row: Record<string, any>): NotificationRecord {
  return {
    id: row.id,
    userId: row.user_id,
    tenantId: row.tenant_id ?? undefined,
    title: row.title,
    body: row.body ?? undefined,
    icon: row.icon ?? undefined,
    actionUrl: row.action_url ?? undefined,
    channels: parseChannels(row.channels),
    read: Boolean(row.read),
    readAt: row.read_at ?? undefined,
    createdAt: row.created_at,
    metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
  }
}

// ── Core Sender ───────────────────────────────────────────────────────────

/**
 * Send a notification via one or more channels (in-app, push, email). Persists to D1 for in-app
 * channel.
 *
 * @example
 *   ;```ts
 *   await sendNotification(
 *     {
 *       userId: "user_123",
 *       title: "Order Shipped",
 *       body: "Your order #42 has been shipped!",
 *       channels: ["in-app", "email"],
 *     },
 *     event,
 *   )
 *   ```
 */
export async function sendNotification(
  request: SendNotificationRequest,
  event?: RequestEvent,
): Promise<void> {
  const cfg = getNuxtFlareConfig(event).notifications
  const channels =
    request.channels ||
    (cfg?.channels as NotificationChannel[] | undefined) ||
    ((process.env.FLARE_NOTIFICATIONS_DEFAULT_CHANNELS
      ? JSON.parse(process.env.FLARE_NOTIFICATIONS_DEFAULT_CHANNELS)
      : ["in-app"]) as NotificationChannel[])

  const id = nanoid()
  const now = Date.now()

  // ── In-app: persist to D1 ───────────────────────────────────────────
  if (channels.includes("in-app")) {
    try {
      const db = getD1(event)
      const table = getTable(event)
      await db
        .prepare(
          `INSERT INTO ${table} (id, user_id, tenant_id, title, body, icon, action_url, channels, read, created_at, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        )
        .bind(
          id,
          request.userId,
          request.tenantId ?? null,
          request.title,
          request.body ?? null,
          request.icon ?? null,
          request.actionUrl ?? null,
          JSON.stringify(channels),
          now,
          request.metadata ? JSON.stringify(request.metadata) : null,
        )
        .run()
    } catch (err) {
      console.error("[flare/notifications] Failed to persist in-app notification:", err)
    }
  }

  // ── Web Push ─────────────────────────────────────────────────────────
  if (channels.includes("push")) {
    try {
      await sendWebPush(
        request.userId,
        {
          title: request.title,
          body: request.body,
          icon: request.icon,
          data: { actionUrl: request.actionUrl, notificationId: id },
        },
        event,
      )
    } catch (err) {
      console.error("[flare/notifications] Failed to send web push:", err)
    }
  }

  // ── Email fallback ───────────────────────────────────────────────────
  if (channels.includes("email")) {
    try {
      const emailOpts = request.emailOptions || {}
      const targetEmail =
        (emailOpts as any).to ||
        (typeof request.userId === "string" && request.userId.includes("@")
          ? request.userId
          : undefined)

      if (targetEmail) {
        await sendMail(
          {
            to: targetEmail,
            subject: emailOpts.subject || request.title,
            from: emailOpts.from,
            markdown: `# ${request.title}\n\n${request.body || ""}\n\n${
              request.actionUrl ? `[View →](${request.actionUrl})` : ""
            }`,
          },
          event,
        )
      } else {
        console.warn(
          `[flare/notifications] Skipped email channel: userId "${request.userId}" is not an email address and no emailOptions.to was provided.`,
        )
      }
    } catch (err) {
      console.error("[flare/notifications] Failed to send email notification:", err)
    }
  }
}

/** Alias for sendNotification */
export const notify = sendNotification

// ── Query / CRUD ──────────────────────────────────────────────────────────

export interface GetNotificationsOptions {
  limit?: number
  offset?: number
  unreadOnly?: boolean
  tenantId?: string
}

/**
 * Get paginated notifications for a user from D1.
 *
 * @example
 *   ;```ts
 *   const { notifications, total, unread } = await getNotifications(
 *     user.id,
 *     {
 *       limit: 10,
 *       unreadOnly: true,
 *     },
 *     event,
 *   )
 *   ```
 */
export async function getNotifications(
  userId: string,
  options: GetNotificationsOptions = {},
  event?: RequestEvent,
): Promise<{ notifications: NotificationRecord[]; total: number; unread: number }> {
  const db = getD1(event)
  const table = getTable(event)
  const limit = options.limit ?? 20
  const offset = options.offset ?? 0

  let where = "WHERE user_id = ?"
  const binds: any[] = [userId]

  if (options.tenantId) {
    where += " AND tenant_id = ?"
    binds.push(options.tenantId)
  }
  if (options.unreadOnly) {
    where += " AND read = 0"
  }

  const [rows, countRow, unreadRow] = await Promise.all([
    db
      .prepare(`SELECT * FROM ${table} ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
      .bind(...binds, limit, offset)
      .all<Record<string, any>>(),
    db
      .prepare(`SELECT COUNT(*) as cnt FROM ${table} WHERE user_id = ?`)
      .bind(userId)
      .first<{ cnt: number }>(),
    db
      .prepare(`SELECT COUNT(*) as cnt FROM ${table} WHERE user_id = ? AND read = 0`)
      .bind(userId)
      .first<{ cnt: number }>(),
  ])

  return {
    notifications: (rows.results || []).map(rowToRecord),
    total: countRow?.cnt ?? 0,
    unread: unreadRow?.cnt ?? 0,
  }
}

/**
 * Get a single notification by ID, scoped to user.
 *
 * @example
 *   ;```ts
 *   const notification = await getNotification(notificationId, user.id, event)
 *   ```
 */
export async function getNotification(
  id: string,
  userId: string,
  event?: RequestEvent,
): Promise<NotificationRecord | null> {
  const db = getD1(event)
  const table = getTable(event)
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .first<Record<string, any>>()
  return row ? rowToRecord(row) : null
}

/**
 * Mark a single notification as read.
 *
 * @example
 *   ;```ts
 *   await markNotificationRead(notificationId, user.id, event)
 *   ```
 */
export async function markNotificationRead(
  id: string,
  userId: string,
  event?: RequestEvent,
): Promise<void> {
  const db = getD1(event)
  const table = getTable(event)
  await db
    .prepare(`UPDATE ${table} SET read = 1, read_at = ? WHERE id = ? AND user_id = ?`)
    .bind(Date.now(), id, userId)
    .run()
}

/**
 * Mark all notifications as read for a user.
 *
 * @example
 *   ;```ts
 *   await markAllNotificationsRead(user.id, event)
 *   ```
 */
export async function markAllNotificationsRead(
  userId: string,
  event?: RequestEvent,
  tenantId?: string,
): Promise<void> {
  const db = getD1(event)
  const table = getTable(event)
  let sql = `UPDATE ${table} SET read = 1, read_at = ? WHERE user_id = ? AND read = 0`
  const binds: any[] = [Date.now(), userId]
  if (tenantId) {
    sql += " AND tenant_id = ?"
    binds.push(tenantId)
  }
  await db
    .prepare(sql)
    .bind(...binds)
    .run()
}

/**
 * Delete a notification.
 *
 * @example
 *   ;```ts
 *   await deleteNotification(notificationId, user.id, event)
 *   ```
 */
export async function deleteNotification(
  id: string,
  userId: string,
  event?: RequestEvent,
): Promise<void> {
  const db = getD1(event)
  const table = getTable(event)
  await db.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).bind(id, userId).run()
}

// ── Push Subscriptions ────────────────────────────────────────────────────

/**
 * Save a Web Push subscription for a user.
 *
 * @example
 *   ;```ts
 *   await savePushSubscription(user.id, subscription, undefined, event)
 *   ```
 */
export async function savePushSubscription(
  userId: string,
  subscription: PushSubscriptionRecord,
  tenantId?: string,
  event?: RequestEvent,
): Promise<void> {
  const db = getD1(event)
  const table = getPushTable(event)
  await db
    .prepare(
      `INSERT OR REPLACE INTO ${table} (endpoint, user_id, tenant_id, keys_p256dh, keys_auth, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      subscription.endpoint,
      userId,
      tenantId ?? null,
      subscription.keys.p256dh,
      subscription.keys.auth,
      Date.now(),
    )
    .run()
}

/**
 * Remove a Web Push subscription by endpoint, optionally scoped to user.
 *
 * @example
 *   ;```ts
 *   await removePushSubscription(subscription.endpoint, event, user.id)
 *   ```
 */
export async function removePushSubscription(
  endpoint: string,
  event?: RequestEvent,
  userId?: string,
): Promise<void> {
  const db = getD1(event)
  const table = getPushTable(event)
  if (userId) {
    await db
      .prepare(`DELETE FROM ${table} WHERE endpoint = ? AND user_id = ?`)
      .bind(endpoint, userId)
      .run()
  } else {
    await db.prepare(`DELETE FROM ${table} WHERE endpoint = ?`).bind(endpoint).run()
  }
}

/**
 * Send a Web Push notification to all subscriptions for a user.
 *
 * @example
 *   ;```ts
 *   await sendWebPush(
 *     user.id,
 *     {
 *       title: "New Message",
 *       body: "Alice sent you a direct message.",
 *     },
 *     event,
 *   )
 *   ```
 */
export async function sendWebPush(
  userId: string,
  payload: {
    title: string
    body?: string
    icon?: string
    data?: Record<string, any>
  },
  event?: RequestEvent,
): Promise<void> {
  const db = getD1(event)
  const table = getPushTable(event)

  const rows = await db
    .prepare(`SELECT * FROM ${table} WHERE user_id = ?`)
    .bind(userId)
    .all<Record<string, any>>()

  if (!rows.results?.length) return

  const env = getCloudflareEnv(event)
  const vapidCfg = getNuxtFlareConfig(event).notifications?.vapid
  const vapidPublicKey =
    vapidCfg?.publicKey ||
    env.NUXT_VAPID_PUBLIC_KEY ||
    env.VAPID_PUBLIC_KEY ||
    process.env.NUXT_VAPID_PUBLIC_KEY ||
    process.env.VAPID_PUBLIC_KEY
  const vapidPrivateKey =
    vapidCfg?.privateKey ||
    env.NUXT_VAPID_PRIVATE_KEY ||
    env.VAPID_PRIVATE_KEY ||
    process.env.NUXT_VAPID_PRIVATE_KEY ||
    process.env.VAPID_PRIVATE_KEY
  const vapidSubject =
    vapidCfg?.subject ||
    env.NUXT_VAPID_SUBJECT ||
    env.VAPID_SUBJECT ||
    process.env.NUXT_VAPID_SUBJECT ||
    process.env.VAPID_SUBJECT ||
    "mailto:push@nuxtflare.dev"

  if (!vapidPublicKey || !vapidPrivateKey) {
    console.warn("[flare/notifications] VAPID keys not configured — skipping web push")
    return
  }

  // Cloudflare Workers limit simultaneous concurrent subrequests (default limit 6).
  // Process subscriptions in chunks of 5 to avoid hitting edge limits.
  const subscriptions = rows.results || []
  const BATCH_SIZE = 5

  for (let i = 0; i < subscriptions.length; i += BATCH_SIZE) {
    const chunk = subscriptions.slice(i, i + BATCH_SIZE)
    await Promise.allSettled(
      chunk.map(async (row: any) => {
        const subscription: PushSubscriptionRecord = {
          endpoint: row.endpoint,
          keys: { p256dh: row.keys_p256dh, auth: row.keys_auth },
        }

        try {
          const authHeader = await signVapidHeader(
            subscription.endpoint,
            vapidSubject,
            vapidPublicKey,
            vapidPrivateKey,
          )

          const { body, headers } = await encryptWebPushPayload(subscription, payload)

          const response = await fetch(subscription.endpoint, {
            method: "POST",
            headers: {
              Authorization: authHeader,
              TTL: "86400",
              ...headers,
            },
            body: body as any,
          })

          if (response.status === 410 || response.status === 404) {
            // Subscription expired — clean up
            await removePushSubscription(subscription.endpoint, event)
          } else if (!response.ok) {
            console.warn(
              `[flare/notifications] Push failed for ${subscription.endpoint}: ${response.status}`,
            )
          }
        } catch (err) {
          console.error(`[flare/notifications] Push error for ${subscription.endpoint}:`, err)
        }
      }),
    )
  }
}
