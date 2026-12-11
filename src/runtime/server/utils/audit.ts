import { getRequestHeader, getRequestIP, type RequestEvent } from "nuxt/server"

import { getD1Binding } from "../../db"
import { getAuthSession } from "./auth/session"
import { resolveTableName, resolveIndexName } from "./table-names"

function getD1(event?: RequestEvent) {
  const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  return getD1Binding(bindingName, event)
}

function auditLogTbl(event?: RequestEvent): string {
  return resolveTableName("audit_log", event)
}

function userTbl(event?: RequestEvent): string {
  return resolveTableName("user", event)
}

export interface AuditLogEntry {
  id?: string
  userId?: string | null
  action: string
  targetType?: string | null
  targetId?: string | null
  details?: Record<string, any> | string | null
  ipAddress?: string | null
  userAgent?: string | null
  createdAt?: number | string
  updatedAt?: number | string
}

export interface QueryAuditLogsOptions {
  limit?: number
  offset?: number
  userId?: string
  action?: string
  targetType?: string
  targetId?: string
}

let ensureAuditTablesPromise: Promise<void> | null = null

/** Ensures the audit_log table and indexes exist in D1. */
export async function ensureAuditTables(d1: any, event?: RequestEvent): Promise<void> {
  if (!ensureAuditTablesPromise) {
    ensureAuditTablesPromise = (async () => {
      const tbl = auditLogTbl(event)
      await d1.batch([
        d1.prepare(`
          CREATE TABLE IF NOT EXISTS ${tbl} (
            id TEXT PRIMARY KEY,
            user_id TEXT,
            action TEXT NOT NULL,
            target_type TEXT,
            target_id TEXT,
            details TEXT,
            ip_address TEXT,
            user_agent TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
          )
        `),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(tbl, "user_id")} ON ${tbl}(user_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(tbl, "action")} ON ${tbl}(action)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(tbl, "target")} ON ${tbl}(target_type, target_id)`,
        ),
        d1.prepare(
          `CREATE INDEX IF NOT EXISTS ${resolveIndexName(tbl, "created_at")} ON ${tbl}(created_at)`,
        ),
      ])

      const columns = [
        `ALTER TABLE ${tbl} ADD COLUMN ip_address TEXT`,
        `ALTER TABLE ${tbl} ADD COLUMN user_agent TEXT`,
      ]
      for (const sql of columns) {
        try {
          await d1.prepare(sql).run()
        } catch {}
      }
    })().catch((err) => {
      ensureAuditTablesPromise = null
      throw err
    })
  }
  return ensureAuditTablesPromise
}

/**
 * Record an audit log event. Automatically resolves the actor `userId`, IP, and user-agent if a
 * RequestEvent is passed.
 */
export async function logAuditEvent(
  eventOrNull: RequestEvent | null | undefined,
  data: AuditLogEntry,
): Promise<AuditLogEntry> {
  const d1 = getD1(eventOrNull || undefined)
  if (!d1) {
    return data
  }

  await ensureAuditTables(d1)

  const id = data.id || crypto.randomUUID()
  let userId = data.userId

  let ipAddress = data.ipAddress
  let userAgent = data.userAgent

  if (eventOrNull) {
    if (!userId) {
      const user = (eventOrNull.context as any)?.user
      if (user?.id) {
        userId = user.id
      } else {
        const session = await getAuthSession(eventOrNull).catch(() => null)
        if (session?.user?.id) {
          userId = session.user.id
        }
      }
    }
    if (!ipAddress) {
      ipAddress = getRequestIP(eventOrNull, { xForwardedFor: true }) || null
    }
    if (!userAgent) {
      userAgent = getRequestHeader(eventOrNull, "user-agent") || null
    }
  }

  const detailsJson =
    data.details !== undefined && data.details !== null
      ? typeof data.details === "string"
        ? data.details
        : JSON.stringify(data.details)
      : null

  const now = Date.now()
  const createdAt =
    typeof data.createdAt === "number"
      ? data.createdAt
      : typeof data.createdAt === "string"
        ? Date.parse(data.createdAt) || now
        : now
  const updatedAt =
    typeof data.updatedAt === "number"
      ? data.updatedAt
      : typeof data.updatedAt === "string"
        ? Date.parse(data.updatedAt) || now
        : now

  const tbl = auditLogTbl(eventOrNull || undefined)

  await d1
    .prepare(
      `
      INSERT INTO ${tbl} (id, user_id, action, target_type, target_id, details, ip_address, user_agent, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
    .bind(
      id,
      userId || null,
      data.action,
      data.targetType || null,
      data.targetId || null,
      detailsJson,
      ipAddress || null,
      userAgent || null,
      createdAt,
      updatedAt,
    )
    .run()

  return {
    id,
    userId: userId || null,
    action: data.action,
    targetType: data.targetType || null,
    targetId: data.targetId || null,
    details: data.details,
    ipAddress: ipAddress || null,
    userAgent: userAgent || null,
    createdAt,
    updatedAt,
  }
}

/** Query audit logs with pagination and optional user join. */
export async function queryAuditLogs(
  event: RequestEvent,
  opts: QueryAuditLogsOptions = {},
): Promise<{ logs: any[]; total: number }> {
  const d1 = getD1(event)
  if (!d1) return { logs: [], total: 0 }

  await ensureAuditTables(d1)

  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 200)
  const offset = Math.max(Number(opts.offset) || 0, 0)

  const conditions: string[] = []
  const params: any[] = []

  if (opts.userId) {
    conditions.push("a.user_id = ?")
    params.push(opts.userId)
  }
  if (opts.action) {
    conditions.push("a.action = ?")
    params.push(opts.action)
  }
  if (opts.targetType) {
    conditions.push("a.target_type = ?")
    params.push(opts.targetType)
  }
  if (opts.targetId) {
    conditions.push("a.target_id = ?")
    params.push(opts.targetId)
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : ""
  const tbl = auditLogTbl(event)
  const uTbl = userTbl(event)

  const countQuery = `SELECT COUNT(*) as count FROM ${tbl} a ${whereClause}`
  const countRes = await d1
    .prepare(countQuery)
    .bind(...params)
    .first<{ count: number }>()
  const total = Number(countRes?.count || 0)

  // Check if 'user' table exists before performing LEFT JOIN
  const hasUserTable = await d1
    .prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='${uTbl}'`)
    .first()
    .catch(() => null)

  const query = hasUserTable
    ? `
    SELECT 
      a.id,
      a.user_id as userId,
      a.action,
      a.target_type as targetType,
      a.target_id as targetId,
      a.details,
      a.ip_address as ipAddress,
      a.user_agent as userAgent,
      a.created_at as createdAt,
      a.updated_at as updatedAt,
      u.id as u_id,
      u.name as u_name,
      u.username as u_username,
      u.email as u_email,
      COALESCE(u.avatar, u.image) as u_avatar
    FROM ${tbl} a
    LEFT JOIN ${uTbl} u ON a.user_id = u.id
    ${whereClause}
    ORDER BY a.created_at DESC
    LIMIT ? OFFSET ?
  `
    : `
    SELECT 
      a.id,
      a.user_id as userId,
      a.action,
      a.target_type as targetType,
      a.target_id as targetId,
      a.details,
      a.ip_address as ipAddress,
      a.user_agent as userAgent,
      a.created_at as createdAt,
      a.updated_at as updatedAt,
      NULL as u_id,
      NULL as u_name,
      NULL as u_username,
      NULL as u_email,
      NULL as u_avatar
    FROM ${tbl} a
    ${whereClause}
    ORDER BY a.created_at DESC
    LIMIT ? OFFSET ?
  `

  const rows = await d1
    .prepare(query)
    .bind(...params, limit, offset)
    .all()

  const logs = (rows.results || []).map((row: any) => {
    let parsedDetails = row.details
    if (typeof row.details === "string") {
      try {
        parsedDetails = JSON.parse(row.details)
      } catch {}
    }

    return {
      id: row.id,
      userId: row.userId,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      details: parsedDetails,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      user: row.u_id
        ? {
            id: row.u_id,
            name: row.u_name,
            username: row.u_username,
            email: row.u_email,
            avatar: row.u_avatar,
          }
        : null,
    }
  })

  return { logs, total }
}
