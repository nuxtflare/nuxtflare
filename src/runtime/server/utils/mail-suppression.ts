import type { RequestEvent } from "nuxt/server"

import type {
  MailSuppressionReason,
  MailSuppressionRecord,
  MailSuppressionType,
  MailUnsubscribeOptions,
} from "../../../types"
import { getD1Binding } from "../../db"
import { getKVBinding } from "../../kv"

// ---------------------------------------------------------------------------
// In-Memory Dev Store
// ---------------------------------------------------------------------------

function getDevSuppressionStore(): Map<string, MailSuppressionRecord> {
  return ((globalThis as any).__flare_dev_suppressions__ ||= new Map<
    string,
    MailSuppressionRecord
  >())
}

function getDevSoftBounceStore(): Map<string, { count: number; lastAt: number }> {
  return ((globalThis as any).__flare_dev_soft_bounces__ ||= new Map<
    string,
    { count: number; lastAt: number }
  >())
}

// ---------------------------------------------------------------------------
// D1 Schema Helper
// ---------------------------------------------------------------------------

let _tableEnsured = false

export async function ensureMailSuppressionsTable(db: any): Promise<void> {
  if (_tableEnsured || !db) return
  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS mail_suppression (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          reason TEXT NOT NULL,
          type TEXT NOT NULL,
          source TEXT,
          metadata_json TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )`,
      )
      .run()
    _tableEnsured = true
  } catch {
    // Non-fatal if table already exists or dev mock
    _tableEnsured = true
  }
}

import { getSessionSecret } from "./config"

// ---------------------------------------------------------------------------
// HMAC Unsubscribe Token Helpers (Web Crypto RFC 8058)
// ---------------------------------------------------------------------------

function resolveUnsubscribeSecret(secret?: string): string {
  const procEnv = (globalThis as any).process?.env || {}
  const runtimeConfig = (globalThis as any).__NUXT_RUNTIME_CONFIG__ || {}
  const explicit =
    secret ||
    runtimeConfig.flare?.mail?.unsubscribe?.secret ||
    runtimeConfig.flare?.auth?.secret ||
    procEnv.AUTH_SECRET ||
    procEnv.NUXT_APP_SECRET
  if (explicit) return explicit
  return getSessionSecret(undefined, "flare-dev-unsubscribe-salt")
}

/** Generates an HMAC-signed one-click unsubscribe token. */
export async function generateUnsubscribeToken(email: string, secret?: string): Promise<string> {
  const cleanEmail = email.trim().toLowerCase()
  const keySecret = resolveUnsubscribeSecret(secret)
  const encoder = new TextEncoder()
  const keyData = encoder.encode(keySecret)

  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    keyData,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )

  const payload = `${cleanEmail}:${Date.now()}`
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(payload))
  const sigHex = Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")

  const tokenRaw = `${payload}:${sigHex}`
  // URL-safe base64
  return btoa(tokenRaw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** Verifies an HMAC-signed unsubscribe token and extracts the email address. */
export async function verifyUnsubscribeToken(
  token: string,
  secret?: string,
): Promise<string | null> {
  try {
    let base64 = token.replace(/-/g, "+").replace(/_/g, "/")
    while (base64.length % 4) base64 += "="
    const decoded = atob(base64)
    const parts = decoded.split(":")
    if (parts.length !== 3) return null

    const rawEmail = parts[0]
    const timestamp = Number(parts[1])
    const sigHex = parts[2]
    if (!rawEmail || !timestamp || !sigHex || Number.isNaN(timestamp)) return null

    const cleanEmail = rawEmail.trim().toLowerCase()
    if (!cleanEmail.includes("@") || cleanEmail.length < 3) return null

    // Validate sigHex is valid 64-character hex (SHA-256 HMAC)
    if (sigHex.length !== 64 || !/^[0-9a-f]{64}$/i.test(sigHex)) {
      return null
    }

    // Enforce token expiry: reject tokens older than 90 days
    const maxAgeMs = 90 * 24 * 60 * 60 * 1000
    if (Date.now() - timestamp > maxAgeMs || timestamp > Date.now() + 60000) {
      return null
    }

    const payload = `${cleanEmail}:${timestamp}`

    const keySecret = resolveUnsubscribeSecret(secret)
    const encoder = new TextEncoder()
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(keySecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    )

    const sigBytes = new Uint8Array(
      sigHex.match(/.{1,2}/g)?.map((byte) => parseInt(byte, 16)) || [],
    )

    const isValid = await crypto.subtle.verify(
      "HMAC",
      cryptoKey,
      sigBytes as any,
      encoder.encode(payload),
    )

    return isValid ? cleanEmail : null
  } catch {
    return null
  }
}

/** Builds RFC 2369 and RFC 8058 compliant `List-Unsubscribe` headers. */
export async function buildListUnsubscribeHeaders(options: {
  to: string
  baseUrl: string
  config?: MailUnsubscribeOptions
  secret?: string
}): Promise<Record<string, string>> {
  const { to, baseUrl, config, secret } = options
  const cleanEmail = to.trim().toLowerCase()
  const base = baseUrl.replace(/\/$/, "")

  const token = await generateUnsubscribeToken(cleanEmail, secret)
  const unsubsPath = config?.url || `${base}/api/mail/unsubscribe`
  const unsubscribeHttpUrl = `${unsubsPath}?token=${encodeURIComponent(token)}`

  const mailtoPart = config?.email
    ? `<mailto:${config.email}?subject=unsubscribe:${encodeURIComponent(cleanEmail)}>`
    : ""

  const listUnsubsValue = mailtoPart
    ? `<${unsubscribeHttpUrl}>, ${mailtoPart}`
    : `<${unsubscribeHttpUrl}>`

  return {
    "List-Unsubscribe": listUnsubsValue,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

// ---------------------------------------------------------------------------
// Suppression Operations
// ---------------------------------------------------------------------------

/** Adds an email address to the suppression list. */
export async function suppressEmail(
  event: RequestEvent,
  options: {
    email: string
    reason?: MailSuppressionReason
    type?: MailSuppressionType
    source?: string
    metadata?: Record<string, any>
  },
): Promise<MailSuppressionRecord> {
  const cleanEmail = options.email.trim().toLowerCase()
  const reason = options.reason || "bounce"
  const type = options.type || "hard_bounce"
  const source = options.source || "manual"
  const now = Date.now()
  const id = `sup_${now}_${Math.random().toString(36).slice(2, 9)}`

  const record: MailSuppressionRecord = {
    id,
    email: cleanEmail,
    reason,
    type,
    source,
    metadata: options.metadata,
    createdAt: now,
    updatedAt: now,
  }

  // 1. In-memory dev store
  getDevSuppressionStore().set(cleanEmail, record)

  // 2. Cache in KV if binding available
  try {
    const kv = getKVBinding("KV", event)
    if (kv && typeof kv.put === "function") {
      await kv.put(`mail:suppressed:${cleanEmail}`, JSON.stringify(record))
    }
  } catch {
    // KV optional
  }

  // 3. Persist in D1
  try {
    const db = getD1Binding("DB", event)
    if (db && typeof db.prepare === "function") {
      await ensureMailSuppressionsTable(db)
      await db
        .prepare(
          `INSERT INTO mail_suppression (id, email, reason, type, source, metadata_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(email) DO UPDATE SET
             reason = excluded.reason,
             type = excluded.type,
             source = excluded.source,
             metadata_json = excluded.metadata_json,
             updated_at = excluded.updated_at`,
        )
        .bind(
          id,
          cleanEmail,
          reason,
          type,
          source,
          options.metadata ? JSON.stringify(options.metadata) : null,
          now,
          now,
        )
        .run()
    }
  } catch {
    // D1 optional in dev
  }

  // 4. Trigger Nitro hook
  const nitroApp = (globalThis as any).useNitroApp?.()
  if (nitroApp && typeof nitroApp.hooks?.callHook === "function") {
    await nitroApp.hooks.callHook("flare:mail:suppression", {
      email: cleanEmail,
      record,
      action: "suppressed",
    })
  }

  return record
}

/** Checks whether an email address is suppressed. */
export async function isEmailSuppressed(
  event: RequestEvent | undefined,
  email: string,
): Promise<{
  suppressed: boolean
  reason?: MailSuppressionReason
  type?: MailSuppressionType
  record?: MailSuppressionRecord
}> {
  if (!email) return { suppressed: false }
  const cleanEmail = email.trim().toLowerCase()

  // 1. Check in-memory store
  const devRecord = getDevSuppressionStore().get(cleanEmail)
  if (devRecord) {
    return {
      suppressed: true,
      reason: devRecord.reason,
      type: devRecord.type,
      record: devRecord,
    }
  }

  // 2. Check KV cache
  try {
    const kv = getKVBinding("KV", event)
    if (kv && typeof kv.get === "function") {
      const cached = (await kv.get(`mail:suppressed:${cleanEmail}`, { type: "json" })) as any
      if (cached && (cached as any).email) {
        return {
          suppressed: true,
          reason: (cached as any).reason,
          type: (cached as any).type,
          record: cached as MailSuppressionRecord,
        }
      }
    }
  } catch {
    // KV optional
  }

  // 3. Check D1 database
  try {
    const db = getD1Binding("DB", event)
    if (db && typeof db.prepare === "function") {
      await ensureMailSuppressionsTable(db)
      const row = await db
        .prepare(
          `SELECT id, email, reason, type, source, metadata_json, created_at, updated_at
           FROM mail_suppression
           WHERE email = ? LIMIT 1`,
        )
        .bind(cleanEmail)
        .first()

      if (row) {
        const record: MailSuppressionRecord = {
          id: row.id as string,
          email: row.email as string,
          reason: row.reason as MailSuppressionReason,
          type: row.type as MailSuppressionType,
          source: row.source as string,
          metadata: row.metadata_json ? JSON.parse(row.metadata_json as string) : undefined,
          createdAt: Number(row.created_at),
          updatedAt: Number(row.updated_at),
        }
        return {
          suppressed: true,
          reason: record.reason,
          type: record.type,
          record,
        }
      }
    }
  } catch {
    // D1 optional
  }

  return { suppressed: false }
}

/** Removes an email address from the suppression list. */
export async function unsuppressEmail(event: RequestEvent, email: string): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase()
  let removed = false

  // 1. In-memory
  removed = getDevSuppressionStore().delete(cleanEmail) || removed

  // 2. KV
  try {
    const kv = getKVBinding("KV", event)
    if (kv && typeof kv.delete === "function") {
      await kv.delete(`mail:suppressed:${cleanEmail}`)
      removed = true
    }
  } catch {}

  // 3. D1
  try {
    const db = getD1Binding("DB", event)
    if (db && typeof db.prepare === "function") {
      await ensureMailSuppressionsTable(db)
      const res = await db
        .prepare(`DELETE FROM mail_suppression WHERE email = ?`)
        .bind(cleanEmail)
        .run()
      if (res && Number((res as any)?.meta?.changes || 0) > 0) removed = true
    }
  } catch {}

  // 4. Hook
  const nitroApp = (globalThis as any).useNitroApp?.()
  if (nitroApp && typeof nitroApp.hooks?.callHook === "function") {
    await nitroApp.hooks.callHook("flare:mail:suppression", {
      email: cleanEmail,
      action: "unsuppressed",
    })
  }

  return removed
}

/** Lists suppressed emails with pagination and optional search filter. */
export async function listSuppressedEmails(
  event: RequestEvent,
  options: {
    limit?: number
    offset?: number
    search?: string
    type?: string
    reason?: string
  } = {},
): Promise<{ items: MailSuppressionRecord[]; total: number }> {
  const limit = Math.min(options.limit || 50, 200)
  const offset = options.offset || 0

  // Check D1 first
  try {
    const db = getD1Binding("DB", event)
    if (db && typeof db.prepare === "function") {
      await ensureMailSuppressionsTable(db)

      let whereClause = "WHERE 1=1"
      const params: any[] = []

      if (options.search) {
        whereClause += " AND email LIKE ?"
        params.push(`%${options.search.trim().toLowerCase()}%`)
      }
      if (options.type) {
        whereClause += " AND type = ?"
        params.push(options.type)
      }
      if (options.reason) {
        whereClause += " AND reason = ?"
        params.push(options.reason)
      }

      const countRow = await db
        .prepare(`SELECT COUNT(*) as count FROM mail_suppression ${whereClause}`)
        .bind(...params)
        .first()

      const total = Number(countRow?.count || 0)

      const rows = await db
        .prepare(
          `SELECT id, email, reason, type, source, metadata_json, created_at, updated_at
           FROM mail_suppression
           ${whereClause}
           ORDER BY created_at DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(...params, limit, offset)
        .all()

      const items: MailSuppressionRecord[] = (rows?.results || []).map((row: any) => ({
        id: row.id,
        email: row.email,
        reason: row.reason,
        type: row.type,
        source: row.source,
        metadata: row.metadata_json ? JSON.parse(row.metadata_json) : undefined,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      }))

      return { items, total }
    }
  } catch {}

  // Fallback to in-memory store
  let devItems = Array.from(getDevSuppressionStore().values())
  if (options.search) {
    const q = options.search.trim().toLowerCase()
    devItems = devItems.filter((i) => i.email.includes(q))
  }
  if (options.type) {
    devItems = devItems.filter((i) => i.type === options.type)
  }
  if (options.reason) {
    devItems = devItems.filter((i) => i.reason === options.reason)
  }

  const total = devItems.length
  const items = devItems.slice(offset, offset + limit)
  return { items, total }
}

/** Tracks soft bounces and promotes to suppression if threshold is reached. */
export async function recordSoftBounce(
  event: RequestEvent,
  email: string,
  threshold = 3,
): Promise<{ suppressed: boolean; count: number }> {
  const cleanEmail = email.trim().toLowerCase()
  let currentCount = 0
  const now = Date.now()

  // 1. In-memory dev store
  const store = getDevSoftBounceStore()
  const devExisting = store.get(cleanEmail) || { count: 0, lastAt: 0 }
  currentCount = devExisting.count

  // 2. Check KV store across edge isolates
  try {
    const kv = getKVBinding("KV", event)
    if (kv && typeof kv.get === "function") {
      const kvCached = (await kv.get(`mail:soft_bounce:${cleanEmail}`, { type: "json" })) as any
      if (kvCached && typeof kvCached.count === "number") {
        currentCount = Math.max(currentCount, kvCached.count)
      }
    }
  } catch {}

  currentCount += 1

  // Update in-memory
  store.set(cleanEmail, { count: currentCount, lastAt: now })

  // Update KV with 7-day TTL
  try {
    const kv = getKVBinding("KV", event)
    if (kv && typeof kv.put === "function") {
      await kv.put(
        `mail:soft_bounce:${cleanEmail}`,
        JSON.stringify({ count: currentCount, lastAt: now }),
        { expirationTtl: 7 * 86400 },
      )
    }
  } catch {}

  if (currentCount >= threshold) {
    await suppressEmail(event, {
      email: cleanEmail,
      reason: "bounce",
      type: "soft_bounce",
      source: "soft_bounce_threshold",
      metadata: { consecutiveCount: currentCount },
    })

    // Clear KV soft bounce counter once suppressed
    try {
      const kv = getKVBinding("KV", event)
      if (kv && typeof kv.delete === "function") {
        await kv.delete(`mail:soft_bounce:${cleanEmail}`)
      }
    } catch {}

    return { suppressed: true, count: currentCount }
  }

  return { suppressed: false, count: currentCount }
}
