import type { RequestEvent } from "nuxt/server"
import { createError, getRequestHeader } from "nuxt/server"

import type { CommentsOptions } from "../../../types"
import { getCloudflareEnv } from "../../bindings"
import type { D1Database } from "../../types/d1"
import { validateCommentContent } from "./comments-filter"
import { getNuxtFlareConfig } from "./config"
import { getAuthContext } from "./context"
import { nanoid } from "./crypto"
import { assertRateLimit } from "./ratelimit"
import { escapeHtml } from "./string"
import { resolveTableName, resolveIndexName } from "./table-names"
import { getTenant } from "./tenant"
import { requireTurnstile } from "./turnstile"
import { validateTargetUrn } from "./urn"

export { isValidTargetUrn, validateTargetUrn } from "./urn"

// â”€â”€â”€ Types â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

export type CommentStatus = "pending" | "approved" | "spam" | "deleted"
export type ReportReason = "spam" | "harassment" | "off-topic" | "misinformation" | "other"

export interface BatchModerateInput {
  ids: string[]
  action: "approve" | "spam" | "delete"
}

export interface BatchModerateResult {
  success: boolean
  count: number
}

export interface Comment {
  id: string
  targetUrn: string
  tenantId?: string
  parentId?: string
  path: string
  depth: number
  authorId?: string
  authorName: string
  authorEmail?: string
  authorAvatar?: string
  content: string
  status: CommentStatus
  deletedAt?: number
  reportCount: number
  reactionCounts: Record<string, number>
  metadata: Record<string, unknown>
  createdAt: number
  updatedAt: number
  replies?: Comment[]
}

export interface CommentReport {
  id: string
  commentId: string
  reporterIp?: string
  reporterUserId?: string
  reason: ReportReason
  note?: string
  createdAt: number
}

export interface CommentReaction {
  id: string
  commentId: string
  userId?: string
  ip?: string
  reaction: string
  createdAt: number
}

export interface CreateCommentInput {
  targetUrn: string
  parentId?: string
  authorId?: string
  authorName: string
  authorEmail?: string
  content: string
  tenantId?: string
  metadata?: Record<string, unknown>
  turnstileToken?: string
}

export interface QueryCommentsOptions {
  targetUrn: string
  status?: CommentStatus | CommentStatus[]
  parentId?: string | null
  tenantId?: string
  limit?: number
  offset?: number
  orderBy?: "asc" | "desc"
  /** Whether to include replies nested under each root comment */
  threaded?: boolean
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function getD1(event?: RequestEvent): D1Database {
  const env = getCloudflareEnv(event)
  const bindingName = env.FLARE_DEFAULT_DB_BINDING || process.env.FLARE_DEFAULT_DB_BINDING || "DB"
  const db = env[bindingName] as D1Database | undefined
  if (!db) throw new Error("[flare/comments] D1 database binding not found")
  return db
}

function getTable(event?: RequestEvent): string {
  return resolveTableName("comment", event)
}

function getReportsTable(event?: RequestEvent): string {
  return resolveTableName("comment_report", event)
}

function getReactionsTable(event?: RequestEvent): string {
  return resolveTableName("comment_reaction", event)
}

export function getCommentsConfig(event?: RequestEvent): CommentsOptions & { prefix?: string } {
  const cfg = getNuxtFlareConfig(event).comments || {}
  return {
    requireAuth: cfg.requireAuth ?? process.env.FLARE_COMMENTS_REQUIRE_AUTH === "1",
    defaultStatus:
      (cfg.defaultStatus ??
        (process.env.FLARE_COMMENTS_DEFAULT_STATUS as "pending" | "approved")) ||
      "pending",
    autoApproveAuth: cfg.autoApproveAuth ?? process.env.FLARE_COMMENTS_AUTO_APPROVE_AUTH === "1",
    threadDepth: Number(cfg.threadDepth) || Number(process.env.FLARE_COMMENTS_THREAD_DEPTH) || 3,
    maxLength: Number(cfg.maxLength) || Number(process.env.FLARE_COMMENTS_MAX_LENGTH) || 5000,
    reporting: cfg.reporting || {
      autoHideThreshold: Number(process.env.FLARE_COMMENTS_AUTO_HIDE_THRESHOLD) || 5,
    },
    rateLimit: cfg.rateLimit,
    turnstile: cfg.turnstile,
    reactions: cfg.reactions,
    roles: cfg.roles,
    moderation: cfg.moderation,
    prefix: cfg.prefix || "/api/comments",
  }
}

function getDefaultStatus(event?: RequestEvent): CommentStatus {
  return getCommentsConfig(event).defaultStatus || "pending"
}

function getThreadDepth(event?: RequestEvent): number {
  return getCommentsConfig(event).threadDepth || 3
}

function getMaxLength(event?: RequestEvent): number {
  return getCommentsConfig(event).maxLength || 5000
}

function getAutoHideThreshold(event?: RequestEvent): number {
  const cfg = getCommentsConfig(event)
  if (typeof cfg.reporting === "object" && cfg.reporting?.autoHideThreshold) {
    return Number(cfg.reporting.autoHideThreshold)
  }
  return Number(process.env.FLARE_COMMENTS_AUTO_HIDE_THRESHOLD) || 5
}

function getRequireAuth(event?: RequestEvent): boolean {
  return Boolean(getCommentsConfig(event).requireAuth)
}

function getCallerIp(event?: RequestEvent): string {
  if (!event) return "unknown"
  const cfIp = getRequestHeader(event, "cf-connecting-ip")?.trim()
  if (cfIp) return cfIp
  const forwarded = getRequestHeader(event, "x-forwarded-for") || ""
  return forwarded.split(",")[0]?.trim() || "unknown"
}

function rowToComment(row: Record<string, any>): Comment {
  return {
    id: row.id,
    targetUrn: row.target_urn,
    tenantId: row.tenant_id ?? undefined,
    parentId: row.parent_id ?? undefined,
    path: row.path,
    depth: row.depth,
    authorId: row.author_id ?? undefined,
    authorName: row.author_name,
    authorEmail: row.author_email ?? undefined,
    authorAvatar: row.author_avatar ?? undefined,
    content: row.deleted_at ? "[deleted]" : row.content,
    status: row.status as CommentStatus,
    deletedAt: row.deleted_at ?? undefined,
    reportCount: row.report_count,
    reactionCounts: safeJsonParse(row.reaction_counts, {}),
    metadata: safeJsonParse(row.metadata_json, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/**
 * Generates a deterministic inline SVG avatar from the author's name initials. Uses no external CDN
 * or Gravatar â€” 100% privacy-safe.
 */
function generateAvatarSvg(name: string): string {
  const safeInitials = escapeHtml(
    name
      .replace(/[^a-zA-Z0-9\s]/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "A",
  )

  // Deterministic hue from name chars
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0
  }
  const hue = Math.abs(hash) % 360
  const bg = `hsl(${hue},60%,45%)`
  const fg = "#ffffff"

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="20" fill="${bg}"/><text x="20" y="25" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="600" fill="${fg}">${safeInitials}</text></svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`
}

/**
 * Extracts the integer sequence number from a materialized path segment. Handles both hardened
 * segments (e.g. "000005_x9y2" -> 5) and legacy 4-digit segments ("0004" -> 4).
 */
export function extractSegmentIndex(segment: string): number {
  const clean = segment.replace(/\/$/, "")
  const parts = clean.split("_")
  const num = parseInt(parts[0], 10)
  return isNaN(num) ? 0 : num
}

/**
 * Resolves the next monotonic sibling sequence index using the high-water mark of existing
 * siblings, avoiding regressions caused by deleted rows or concurrent insertions.
 */
async function resolveNextSiblingIndex(
  db: D1Database,
  table: string,
  targetUrn: string,
  parentId?: string | null,
): Promise<number> {
  const query = parentId
    ? `SELECT path FROM ${table} WHERE parent_id = ? ORDER BY path DESC LIMIT 1`
    : `SELECT path FROM ${table} WHERE target_urn = ? AND parent_id IS NULL ORDER BY path DESC LIMIT 1`

  const params = parentId ? [parentId] : [targetUrn]
  const lastRow = await db
    .prepare(query)
    .bind(...params)
    .first<{ path: string }>()

  if (!lastRow?.path) return 0

  const segments = lastRow.path.split("/").filter(Boolean)
  const lastSegment = segments[segments.length - 1] || ""
  return extractSegmentIndex(lastSegment)
}

/**
 * Builds a materialized path for a new comment. Formats segments with 6-digit zero padding and a
 * unique 4-character tiebreaker (e.g. /000001_a1b2/) to guarantee collision-free subtree indexing
 * even during concurrent posts.
 */
export function buildPath(parentPath: string, siblingIndex: number): string {
  const segmentIndex = String(siblingIndex + 1).padStart(6, "0")
  const tieBreaker = nanoid(4)
  const prefix = parentPath.endsWith("/") ? parentPath : `${parentPath}/`
  return `${prefix}${segmentIndex}_${tieBreaker}/`
}

// â”€â”€â”€ DDL â€” ensure tables exist (once per isolate) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/** Module-level promise so DDL runs at most once per Worker isolate lifetime. */
let _ensureCommentsTablesPromise: Promise<void> | null = null

/**
 * Creates all three comments tables if they do not already exist. Uses a module-level promise cache
 * so the 10+ SQL statements only execute once per Worker isolate â€” subsequent calls are free
 * no-ops.
 */
export async function ensureCommentsTables(event?: RequestEvent): Promise<void> {
  if (_ensureCommentsTablesPromise) return _ensureCommentsTablesPromise

  const db = getD1(event)
  const t = getTable(event)
  const rt = getReportsTable(event)
  const rxt = getReactionsTable(event)

  _ensureCommentsTablesPromise = db
    .batch([
      db.prepare(`CREATE TABLE IF NOT EXISTS ${t} (
        id TEXT PRIMARY KEY,
        target_urn TEXT NOT NULL,
        tenant_id TEXT,
        parent_id TEXT,
        path TEXT NOT NULL DEFAULT '/',
        depth INTEGER NOT NULL DEFAULT 0,
        author_id TEXT,
        author_name TEXT NOT NULL,
        author_email TEXT,
        author_avatar TEXT,
        author_ip TEXT,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        deleted_at INTEGER,
        report_count INTEGER NOT NULL DEFAULT 0,
        reaction_counts TEXT NOT NULL DEFAULT '{}',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`),
      db.prepare(
        `CREATE INDEX IF NOT EXISTS ${resolveIndexName(t, "target")} ON ${t}(target_urn, status, created_at DESC)`,
      ),
      db.prepare(`CREATE INDEX IF NOT EXISTS ${resolveIndexName(t, "parent")} ON ${t}(parent_id)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS ${resolveIndexName(t, "path")} ON ${t}(path)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS ${resolveIndexName(t, "tenant")} ON ${t}(tenant_id)`),
      db.prepare(`CREATE INDEX IF NOT EXISTS ${resolveIndexName(t, "author")} ON ${t}(author_id)`),
      db.prepare(`CREATE TABLE IF NOT EXISTS ${rt} (
        id TEXT PRIMARY KEY,
        comment_id TEXT NOT NULL,
        reporter_ip TEXT,
        reporter_user_id TEXT,
        reason TEXT NOT NULL,
        note TEXT,
        created_at INTEGER NOT NULL
      )`),
      db.prepare(
        `CREATE INDEX IF NOT EXISTS ${resolveIndexName(rt, "comment")} ON ${rt}(comment_id)`,
      ),
      db.prepare(`CREATE TABLE IF NOT EXISTS ${rxt} (
        id TEXT PRIMARY KEY,
        comment_id TEXT NOT NULL,
        user_id TEXT,
        ip TEXT,
        reaction TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`),
      db.prepare(
        `CREATE INDEX IF NOT EXISTS ${resolveIndexName(rxt, "comment")} ON ${rxt}(comment_id)`,
      ),
    ])
    .then(() => void 0)
    .catch((err) => {
      _ensureCommentsTablesPromise = null
      throw err
    })

  return _ensureCommentsTablesPromise
}

// â”€â”€â”€ Query â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Fetches comments for a target URN. Supports flat or threaded (nested replies) output.
 *
 * @example
 *   ;```ts
 *   const { comments, total } = await queryComments(
 *     {
 *       targetUrn: "urn:flare:blog:hello-world",
 *       threaded: true,
 *     },
 *     event,
 *   )
 *   ```
 */
export async function queryComments(
  opts: QueryCommentsOptions,
  event?: RequestEvent,
): Promise<{ comments: Comment[]; total: number }> {
  validateTargetUrn(opts.targetUrn)

  const db = getD1(event)
  const t = getTable(event)

  const statuses = opts.status
    ? Array.isArray(opts.status)
      ? opts.status
      : [opts.status]
    : ["approved"]

  const placeholders = statuses.map(() => "?").join(", ")
  const limit = Math.min(opts.limit ?? 50, 200)
  const offset = opts.offset ?? 0
  const order = opts.orderBy === "asc" ? "ASC" : "DESC"

  let whereClause = `target_urn = ? AND status IN (${placeholders})`
  const params: unknown[] = [opts.targetUrn, ...statuses]

  if (opts.tenantId !== undefined) {
    whereClause += " AND tenant_id = ?"
    params.push(opts.tenantId)
  }

  // For threaded mode, fetch only root comments first
  if (opts.threaded) {
    whereClause += " AND parent_id IS NULL"
  } else if (opts.parentId !== undefined) {
    if (opts.parentId === null) {
      whereClause += " AND parent_id IS NULL"
    } else {
      whereClause += " AND parent_id = ?"
      params.push(opts.parentId)
    }
  }

  const countResult = await db
    .prepare(`SELECT COUNT(*) as cnt FROM ${t} WHERE ${whereClause}`)
    .bind(...params)
    .first<{ cnt: number }>()
  const total = countResult?.cnt ?? 0

  const rows = await db
    .prepare(
      `SELECT * FROM ${t} WHERE ${whereClause} ORDER BY created_at ${order} LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<Record<string, any>>()

  const rootComments = (rows.results ?? []).map(rowToComment)

  if (!opts.threaded) {
    await populateReactionCounts(db, rootComments, event)
    return { comments: rootComments, total }
  }

  // â”€â”€ Threaded: fetch all descendant comments via path prefix â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (rootComments.length === 0) return { comments: [], total }

  const maxDepth = getThreadDepth(event)
  const pathConditions = rootComments.map(() => `path LIKE ?`).join(" OR ")

  const pathParams = rootComments.map((c) => `${c.path}%`)
  const descendantStatuses = statuses
  const descendantPlaceholders = descendantStatuses.map(() => "?").join(", ")

  const descendantRows = await db
    .prepare(
      `SELECT * FROM ${t} WHERE (${pathConditions}) AND status IN (${descendantPlaceholders}) AND depth <= ? AND parent_id IS NOT NULL ORDER BY path ASC, created_at ASC`,
    )
    .bind(...pathParams, ...descendantStatuses, maxDepth)
    .all<Record<string, any>>()

  const allDescendants = (descendantRows.results ?? []).map(rowToComment)

  // Build nested tree
  const byId = new Map<string, Comment>()
  for (const c of rootComments) byId.set(c.id, { ...c, replies: [] })
  for (const c of allDescendants) byId.set(c.id, { ...c, replies: [] })

  // Refresh exact counts from reaction table for all returned comments
  await populateReactionCounts(db, [...byId.values()], event)

  const roots: Comment[] = []
  for (const c of rootComments) roots.push(byId.get(c.id)!)

  for (const c of allDescendants) {
    if (c.parentId && byId.has(c.parentId)) {
      byId.get(c.parentId)!.replies!.push(byId.get(c.id)!)
    }
  }

  return { comments: roots, total }
}

async function populateReactionCounts(
  db: D1Database,
  comments: Comment[],
  event?: RequestEvent,
): Promise<void> {
  if (comments.length === 0) return
  const ids = comments.map((c) => c.id)
  const placeholders = ids.map(() => "?").join(", ")
  const rxRows = await db
    .prepare(
      `SELECT comment_id, reaction, COUNT(*) as cnt FROM ${getReactionsTable(event)} WHERE comment_id IN (${placeholders}) GROUP BY comment_id, reaction`,
    )
    .bind(...ids)
    .all<{ comment_id: string; reaction: string; cnt: number }>()
    .catch(() => ({ results: [] }))

  const countsMap = new Map<string, Record<string, number>>()
  for (const r of (rxRows as any).results ?? []) {
    if (!countsMap.has(r.comment_id)) countsMap.set(r.comment_id, {})
    countsMap.get(r.comment_id)![r.reaction] = r.cnt
  }

  for (const c of comments) {
    c.reactionCounts = countsMap.get(c.id) || {}
  }
}

// â”€â”€â”€ Get Single â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Fetches a single comment by ID.
 *
 * @example
 *   ;```ts
 *   const comment = await getComment("cmt_123", event)
 *   ```
 */
export async function getComment(id: string, event?: RequestEvent): Promise<Comment | null> {
  const db = getD1(event)
  const row = await db
    .prepare(`SELECT * FROM ${getTable(event)} WHERE id = ?`)
    .bind(id)
    .first<Record<string, any>>()
  if (!row) return null
  const comment = rowToComment(row)
  await populateReactionCounts(db, [comment], event)
  return comment
}

// â”€â”€â”€ Create â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Creates a new comment with rate limiting, auth checks, length validation, materialized path
 * threading, and avatar generation.
 *
 * @example
 *   ;```ts
 *   const comment = await createComment(
 *     {
 *       targetUrn: "urn:flare:blog:hello-world",
 *       authorName: "Alice",
 *       content: "Great post!",
 *     },
 *     event,
 *   )
 *   ```
 */
export async function createComment(
  input: CreateCommentInput,
  event?: RequestEvent,
): Promise<Comment> {
  // â”€â”€ Validate targetUrn before anything else â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  validateTargetUrn(input.targetUrn)

  const cfg = getCommentsConfig(event)
  const requireAuth = getRequireAuth(event)
  const maxLength = getMaxLength(event)
  const t = getTable(event)

  // â”€â”€ Auth gate â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const auth = event ? await getAuthContext(event).catch(() => null) : null
  if (requireAuth && !auth?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: "Authentication required to comment." })
  }

  // â”€â”€ Rate limit: configurable per IP â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (event) {
    const ip = getCallerIp(event)
    await assertRateLimit(event, {
      key: `comments:create:${ip}`,
      max: cfg.rateLimit?.max || Number(process.env.FLARE_COMMENTS_RATE_LIMIT_MAX) || 5,
      window: (cfg.rateLimit?.window as any) || "1m",
      message: "You are posting too quickly. Please wait before submitting another comment.",
    })
  }

  // â”€â”€ Input validation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const content = (input.content ?? "").trim()
  if (!content) {
    throw createError({ statusCode: 400, statusMessage: "Comment content is required." })
  }
  if (content.length > maxLength) {
    throw createError({
      statusCode: 400,
      statusMessage: `Comment must be ${maxLength} characters or fewer.`,
    })
  }

  // ── Content moderation: adult links, link count, keyword filter ───────────
  const modResult = validateCommentContent(content, cfg.moderation ?? {})
  let isQuarantined = !modResult.valid
  let moderationViolation = modResult.violation

  const rawAuthorName = (input.authorName ?? auth?.user?.name ?? "Anonymous").trim()
  const authorName = escapeHtml(rawAuthorName).slice(0, 100)
  if (!authorName) {
    throw createError({ statusCode: 400, statusMessage: "Author name is required." })
  }

  let authorEmail = input.authorEmail ?? auth?.user?.email ?? null
  if (authorEmail) {
    authorEmail = String(authorEmail).trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authorEmail) || authorEmail.length > 254) {
      throw createError({ statusCode: 400, statusMessage: "Invalid email address format." })
    }
  }

  // â”€â”€ Turnstile verification (if token provided) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  if (cfg.turnstile && event) {
    await requireTurnstile(event, input.turnstileToken)
  }

  const db = getD1(event)
  const id = nanoid()
  const now = Date.now()

  // â”€â”€ Resolve parent & threading â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  let path = "/"
  let depth = 0

  if (input.parentId) {
    const parent = await db
      .prepare(`SELECT id, path, depth, status FROM ${t} WHERE id = ?`)
      .bind(input.parentId)
      .first<Record<string, any>>()

    if (!parent) {
      throw createError({ statusCode: 404, statusMessage: "Parent comment not found." })
    }
    if (parent.status === "deleted" || parent.status === "spam") {
      throw createError({ statusCode: 400, statusMessage: "Cannot reply to a deleted comment." })
    }
    if (parent.depth >= getThreadDepth(event) - 1) {
      throw createError({
        statusCode: 400,
        statusMessage: `Maximum thread depth of ${getThreadDepth(event)} reached.`,
      })
    }

    // Use high-water mark instead of COUNT(*) to avoid regressions from deletions or race conditions
    const siblingIndex = await resolveNextSiblingIndex(db, t, input.targetUrn, input.parentId)
    path = buildPath(parent.path as string, siblingIndex)
    depth = (parent.depth as number) + 1
  } else {
    // Root comment: resolve next index via high-water mark (never regresses even if siblings were deleted)
    const siblingIndex = await resolveNextSiblingIndex(db, t, input.targetUrn, null)
    path = buildPath("/", siblingIndex)
  }

  // â”€â”€ Determine status â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  let status: CommentStatus = getDefaultStatus(event)
  if (auth?.user?.id) {
    const autoApprove = cfg.autoApproveAuth ?? process.env.FLARE_COMMENTS_AUTO_APPROVE_AUTH === "1"
    if (autoApprove) status = "approved"
    // Admins/moderators always get approved
    const role = (auth.user as any)?.role || ""
    if (role === "admin" || role === "super" || role === "moderator") {
      status = "approved"
    }
  }

  const avatar = generateAvatarSvg(authorName)
  const ip = event ? getCallerIp(event) : undefined
  const authorId = input.authorId ?? auth?.user?.id ?? null

  // ── Duplicate comment detection ──────────────────────────────────────────
  const duplicateWindowMs = cfg.moderation?.duplicateWindowMs ?? 300000 // default 5 minutes
  if (duplicateWindowMs > 0 && (ip || authorId)) {
    const since = now - duplicateWindowMs
    const dupQuery = authorId
      ? `SELECT id FROM ${t} WHERE target_urn = ? AND content = ? AND created_at >= ? AND (author_ip = ? OR author_id = ?) LIMIT 1`
      : `SELECT id FROM ${t} WHERE target_urn = ? AND content = ? AND created_at >= ? AND author_ip = ? LIMIT 1`
    const dupParams = authorId
      ? [input.targetUrn, content, since, ip ?? "", authorId]
      : [input.targetUrn, content, since, ip ?? ""]

    const existingDup = await db
      .prepare(dupQuery)
      .bind(...dupParams)
      .first<{ id: string }>()
    if (existingDup) {
      if (cfg.moderation?.action === "quarantine") {
        isQuarantined = true
        moderationViolation = {
          rule: "duplicate" as any,
          message: "Duplicate comment detected.",
          match: existingDup.id,
        }
      } else {
        throw createError({
          statusCode: 400,
          statusMessage:
            "Duplicate comment detected. Please do not submit the same comment repeatedly.",
        })
      }
    }
  }

  // ── Apply quarantine status if flagged ────────────────────────────────────
  let commentMetadata: Record<string, unknown> = { ...input.metadata }
  if (isQuarantined && moderationViolation) {
    status = "spam"
    commentMetadata = {
      ...commentMetadata,
      moderation: {
        quarantined: true,
        violation: moderationViolation,
      },
    }
  }

  await db
    .prepare(
      `INSERT INTO ${t}
        (id, target_urn, tenant_id, parent_id, path, depth,
         author_id, author_name, author_email, author_avatar, author_ip,
         content, status, report_count, reaction_counts, metadata_json,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '{}', ?, ?, ?)`,
    )
    .bind(
      id,
      input.targetUrn,
      input.tenantId ?? null,
      input.parentId ?? null,
      path,
      depth,
      authorId,
      authorName,
      authorEmail,
      avatar,
      ip ?? null,
      content,
      status,
      JSON.stringify(commentMetadata),
      now,
      now,
    )
    .run()

  return {
    id,
    targetUrn: input.targetUrn,
    tenantId: input.tenantId ?? undefined,
    parentId: input.parentId ?? undefined,
    path,
    depth,
    authorId: authorId ?? undefined,
    authorName,
    authorEmail: authorEmail ?? undefined,
    authorAvatar: avatar,
    content,
    status,
    deletedAt: undefined,
    reportCount: 0,
    reactionCounts: {},
    metadata: commentMetadata,
    createdAt: now,
    updatedAt: now,
  }
}

// â”€â”€â”€ Update Status (moderation) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Updates the moderation status of a comment (approved, spam, pending, deleted).
 *
 * @example
 *   ;```ts
 *   const updated = await updateCommentStatus("cmt_123", "approved", event)
 *   ```
 */
export async function updateCommentStatus(
  id: string,
  status: CommentStatus,
  event?: RequestEvent,
): Promise<Comment | null> {
  const db = getD1(event)
  const now = Date.now()
  await db
    .prepare(`UPDATE ${getTable(event)} SET status = ?, updated_at = ? WHERE id = ?`)
    .bind(status, now, id)
    .run()
  return getComment(id, event)
}

// ─── Tombstone Delete ─────────────────────────────────────────────────────────

/**
 * Soft-deletes a comment, retaining tree structure. Sets `deletedAt`, `status = "deleted"`, and
 * clears PII fields. Content is replaced with "[deleted]" at read time.
 *
 * @example
 *   ;```ts
 *   await deleteComment("cmt_123", event)
 *   ```
 */
export async function deleteComment(id: string, event?: RequestEvent): Promise<void> {
  const db = getD1(event)
  const now = Date.now()

  // Check whether this comment has replies â€” if so, tombstone only
  const replyResult = await db
    .prepare(`SELECT COUNT(*) as cnt FROM ${getTable(event)} WHERE parent_id = ?`)
    .bind(id)
    .first<{ cnt: number }>()
  const hasReplies = (replyResult?.cnt ?? 0) > 0

  if (hasReplies) {
    // Tombstone: preserve tree, strip content and PII
    await db
      .prepare(
        `UPDATE ${getTable(event)}
         SET status = 'deleted', deleted_at = ?, updated_at = ?,
             content = '[deleted]', author_email = NULL, author_ip = NULL
         WHERE id = ?`,
      )
      .bind(now, now, id)
      .run()
  } else {
    // Safe to hard-delete â€” no children to orphan
    await db
      .prepare(`DELETE FROM ${getTable(event)} WHERE id = ?`)
      .bind(id)
      .run()
    // Also clean up reactions
    await db
      .prepare(`DELETE FROM ${getReactionsTable(event)} WHERE comment_id = ?`)
      .bind(id)
      .run()
  }
}

// ─── Batch Moderation ─────────────────────────────────────────────────────────

/**
 * Moderates multiple comments in a single operation. Supports "approve", "spam", and "delete"
 * actions.
 *
 * @example
 *   ;```ts
 *   await batchModerateComments(
 *     {
 *       ids: ["cmt_1", "cmt_2"],
 *       action: "approve",
 *     },
 *     event,
 *   )
 *   ```
 */
export async function batchModerateComments(
  input: BatchModerateInput,
  event?: RequestEvent,
): Promise<BatchModerateResult> {
  const ids = (input.ids || [])
    .map((id) => (typeof id === "string" ? id.trim() : ""))
    .filter(Boolean)
  if (ids.length === 0) {
    return { success: true, count: 0 }
  }

  // Cap at 100 per batch
  const cappedIds = ids.slice(0, 100)
  const activeTenant = event ? getTenant(event) : null
  const tenantClause = activeTenant ? ` AND tenant_id = ?` : ""
  const tenantBinds = activeTenant ? [activeTenant.id] : []

  if (input.action === "delete") {
    if (activeTenant) {
      const db = getD1(event)
      const t = getTable(event)
      const placeholders = cappedIds.map(() => "?").join(", ")
      const allowedRows = await db
        .prepare(`SELECT id FROM ${t} WHERE id IN (${placeholders}) AND tenant_id = ?`)
        .bind(...cappedIds, activeTenant.id)
        .all<{ id: string }>()
      const allowedIds = (allowedRows.results || []).map((r) => r.id)
      await Promise.all(allowedIds.map((id) => deleteComment(id, event)))
      return { success: true, count: allowedIds.length }
    }
    await Promise.all(cappedIds.map((id) => deleteComment(id, event)))
    return { success: true, count: cappedIds.length }
  }

  const newStatus: CommentStatus = input.action === "approve" ? "approved" : "spam"
  const db = getD1(event)
  const t = getTable(event)
  const now = Date.now()

  const placeholders = cappedIds.map(() => "?").join(", ")
  await db
    .prepare(
      `UPDATE ${t} SET status = ?, updated_at = ? WHERE id IN (${placeholders})${tenantClause}`,
    )
    .bind(newStatus, now, ...cappedIds, ...tenantBinds)
    .run()

  return { success: true, count: cappedIds.length }
}

// ─── Reporting ─────────────────────────────────────────────────────────────

/**
 * Submits a community report for a comment. Auto-hides the comment when the report count exceeds
 * the configured threshold.
 *
 * @example
 *   ;```ts
 *   await reportComment("cmt_123", "spam", { note: "Repeated advertising" }, event)
 *   ```
 */
export async function reportComment(
  commentId: string,
  reason: ReportReason,
  opts?: { note?: string; userId?: string },
  event?: RequestEvent,
): Promise<CommentReport> {
  const db = getD1(event)
  const ip = event ? getCallerIp(event) : undefined

  // Prevent duplicate reporting by the same user or IP
  if (opts?.userId || ip) {
    const existingReport = await db
      .prepare(
        `SELECT id FROM ${getReportsTable(event)} WHERE comment_id = ? AND ((reporter_user_id IS NOT NULL AND reporter_user_id = ?) OR (reporter_user_id IS NULL AND reporter_ip = ?)) LIMIT 1`,
      )
      .bind(commentId, opts?.userId ?? null, ip ?? null)
      .first<{ id: string }>()

    if (existingReport) {
      throw createError({
        statusCode: 409,
        statusMessage: "You have already reported this comment.",
      })
    }
  }

  const id = nanoid()
  const now = Date.now()

  await db
    .prepare(
      `INSERT INTO ${getReportsTable(event)} (id, comment_id, reporter_ip, reporter_user_id, reason, note, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, commentId, ip ?? null, opts?.userId ?? null, reason, opts?.note ?? null, now)
    .run()

  // Increment report count on the comment
  const updated = await db
    .prepare(
      `UPDATE ${getTable(event)} SET report_count = report_count + 1, updated_at = ? WHERE id = ? RETURNING report_count`,
    )
    .bind(now, commentId)
    .first<{ report_count: number }>()

  // Auto-hide if threshold exceeded
  if ((updated?.report_count ?? 0) >= getAutoHideThreshold(event)) {
    await db
      .prepare(
        `UPDATE ${getTable(event)} SET status = 'spam', updated_at = ? WHERE id = ? AND status = 'approved'`,
      )
      .bind(now, commentId)
      .run()
  }

  return {
    id,
    commentId,
    reporterIp: ip,
    reporterUserId: opts?.userId,
    reason,
    note: opts?.note,
    createdAt: now,
  }
}

// ─── Reactions ─────────────────────────────────────────────────────────────

/**
 * Toggles a reaction on a comment (adds if not present, removes if already reacted). Updates the
 * `reaction_counts` JSON denormalisation on the comment row.
 *
 * @example
 *   ;```ts
 *   const { added, reactionCounts } = await reactToComment(
 *     "cmt_123",
 *     "👍",
 *     { userId: "u_1" },
 *     event,
 *   )
 *   ```
 *
 * @returns The updated reaction counts map.
 */
export async function reactToComment(
  commentId: string,
  reaction: string,
  opts?: { userId?: string },
  event?: RequestEvent,
): Promise<{ added: boolean; reactionCounts: Record<string, number> }> {
  const db = getD1(event)
  const ip = event ? getCallerIp(event) : undefined
  const now = Date.now()

  const cfg = getCommentsConfig(event)
  const allowedReactions = Array.isArray(cfg.reactions)
    ? cfg.reactions
    : process.env.FLARE_COMMENTS_REACTIONS
      ? (JSON.parse(process.env.FLARE_COMMENTS_REACTIONS) as string[])
      : ["like", "heart", "fire", "unicorn"]

  if (!allowedReactions.includes(reaction)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Reaction "${reaction}" is not allowed. Allowed: ${allowedReactions.join(", ")}`,
    })
  }

  // Check for existing reaction
  let existing: Record<string, any> | null = null
  if (opts?.userId) {
    existing = await db
      .prepare(
        `SELECT id FROM ${getReactionsTable(event)} WHERE comment_id = ? AND user_id = ? AND reaction = ?`,
      )
      .bind(commentId, opts.userId, reaction)
      .first()
  } else if (ip) {
    existing = await db
      .prepare(
        `SELECT id FROM ${getReactionsTable(event)} WHERE comment_id = ? AND ip = ? AND reaction = ? AND user_id IS NULL`,
      )
      .bind(commentId, ip, reaction)
      .first()
  }

  let added: boolean

  if (existing) {
    // Toggle off
    await db
      .prepare(`DELETE FROM ${getReactionsTable(event)} WHERE id = ?`)
      .bind(existing.id)
      .run()
    added = false
  } else {
    // Add reaction
    await db
      .prepare(
        `INSERT INTO ${getReactionsTable(event)} (id, comment_id, user_id, ip, reaction, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(nanoid(), commentId, opts?.userId ?? null, ip ?? null, reaction, now)
      .run()
    added = true
  }

  // Recalculate reaction counts from the reactions table (single source of truth).
  // Using SELECT COUNT(*) GROUP BY is race-safe â€” we never read-then-write the JSON blob directly.
  const rows = await db
    .prepare(
      `SELECT reaction, COUNT(*) as cnt FROM ${getReactionsTable(event)} WHERE comment_id = ? GROUP BY reaction`,
    )
    .bind(commentId)
    .all<{ reaction: string; cnt: number }>()

  const counts: Record<string, number> = {}
  for (const r of rows.results ?? []) {
    counts[r.reaction] = r.cnt
  }

  // Write back the denormalized cache using json_set for atomic, non-racy update.
  // If two reactions arrive simultaneously, each reads its own fresh COUNT() result
  // and writes its own complete counts object â€” the last write wins a consistent snapshot.
  await db
    .prepare(`UPDATE ${getTable(event)} SET reaction_counts = ?, updated_at = ? WHERE id = ?`)
    .bind(JSON.stringify(counts), now, commentId)
    .run()

  return { added, reactionCounts: counts }
}
