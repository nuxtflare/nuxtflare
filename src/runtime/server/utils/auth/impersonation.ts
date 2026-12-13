import { createError, type RequestEvent } from "nuxt/server"

import { getD1Binding } from "../../../db"
import type { NuxtFlareUser, NuxtFlareSession } from "../../../types/auth"
import { resolveTableName } from "../table-names"
import { hashSessionToken, getAuthSession, setAuthSession } from "./session"

const userTbl = (e?: RequestEvent) => resolveTableName("user", e)
const apiTokenTbl = (e?: RequestEvent) => resolveTableName("api_token", e)

function getD1(event?: RequestEvent) {
  const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  return getD1Binding(bindingName, event)
}

const TOKEN_PREFIX = "qp_live_"

/**
 * Admin impersonates a target user by stacking an "impersonator" context into the sealed session.
 * The admin's original identity is preserved in `session.impersonator`.
 *
 * @example
 *   ;```ts
 *   const { user } = await startImpersonation(event, targetUserId)
 *   ```
 */
export async function startImpersonation(
  event: RequestEvent,
  targetUserId: string,
): Promise<{ success: boolean; user: NuxtFlareUser }> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  const adminUser = session?.user

  if (!adminUser?.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  // Must be an admin and not already impersonating
  if (adminUser.role !== "admin" && adminUser.role !== "super") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Only admins can impersonate users",
    })
  }

  if (session?.impersonator) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Already in an impersonation session. Stop the current session first.",
    })
  }

  if (targetUserId === adminUser.id) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Cannot impersonate yourself",
    })
  }

  const d1 = getD1(event)

  const dbTarget = (await d1
    .prepare(
      `SELECT id, email, name, image as avatar_url, role, email_verified FROM ${userTbl(event)} WHERE id = ? LIMIT 1`,
    )
    .bind(targetUserId)
    .first()) as any

  if (!dbTarget) {
    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: "Target user not found",
    })
  }

  // Never impersonate another admin or super
  if (dbTarget.role === "admin" || dbTarget.role === "super") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Cannot impersonate another admin",
    })
  }

  const targetUser: NuxtFlareUser = {
    id: dbTarget.id,
    email: dbTarget.email,
    name: dbTarget.name,
    avatarUrl: dbTarget.avatar_url,
    role: dbTarget.role,
    emailVerified: Boolean(dbTarget.email_verified),
  }

  // Stack the impersonation context
  await setAuthSession(event, {
    ...session,
    user: targetUser,
    impersonator: adminUser,
    // Strip org context when impersonating
    currentOrganizationId: null,
    currentOrganization: null,
    currentRole: null,
  })

  // Fire audit hook + log so there's a record that admin X impersonated user Y at time T.
  const timestamp = Date.now()
  try {
    const nitroApp = (globalThis as any).useNitroApp?.()
    await (nitroApp?.hooks as any)?.callHook("flare:auth:impersonation:start", {
      adminId: adminUser.id,
      targetUserId,
      timestamp,
    })
  } catch (hookErr: any) {
    console.warn(
      "[flare:auth] Error calling flare:auth:impersonation:start hook:",
      hookErr?.message || hookErr,
    )
  }
  console.log(
    `[flare:audit] impersonation:start admin=${adminUser.id} target=${targetUserId} at=${timestamp}`,
  )

  return { success: true, user: targetUser }
}

/**
 * Stops impersonation and restores the admin's original identity.
 *
 * @example
 *   ;```ts
 *   const { user } = await stopImpersonation(event)
 *   ```
 */
export async function stopImpersonation(
  event: RequestEvent,
): Promise<{ success: boolean; user: NuxtFlareUser }> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  const impersonator = session?.impersonator

  if (!impersonator) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "No active impersonation session",
    })
  }

  // Capture who was impersonated (current user) before restoring the admin identity.
  const targetUserId = session?.user?.id || ""
  const adminId = impersonator.id

  // Restore the admin identity
  await setAuthSession(event, {
    ...session,
    user: impersonator,
    impersonator: null,
    currentOrganizationId: null,
    currentOrganization: null,
    currentRole: null,
  })

  // Fire audit hook + log so there's a record that the impersonation ended.
  const timestamp = Date.now()
  try {
    const nitroApp = (globalThis as any).useNitroApp?.()
    await (nitroApp?.hooks as any)?.callHook("flare:auth:impersonation:stop", {
      adminId,
      targetUserId,
      timestamp,
    })
  } catch (hookErr: any) {
    console.warn(
      "[flare:auth] Error calling flare:auth:impersonation:stop hook:",
      hookErr?.message || hookErr,
    )
  }
  console.log(
    `[flare:audit] impersonation:stop admin=${adminId} target=${targetUserId} at=${timestamp}`,
  )

  return { success: true, user: impersonator }
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Personal Access Tokens (PAT / Machine-to-Machine)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

/**
 * Creates a new Personal Access Token (PAT) for the current user. Returns the raw token ONCE â€”
 * only the SHA-256 hash is stored.
 *
 * @example
 *   ;```ts
 *   const { token, id } = await createApiToken(event, {
 *     name: "CLI Token",
 *     scopes: ["read", "write"],
 *   })
 *   ```
 */
export async function createApiToken(
  event: RequestEvent,
  input: { name: string; scopes?: string[]; expiresInDays?: number },
): Promise<{
  id: string
  token: string
  name: string
  scopes: string[]
  expiresAt: number | null
  createdAt: number
}> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  const user = session?.user
  if (!user?.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  if (session?.impersonator) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Cannot create API tokens while impersonating another user",
    })
  }

  const name = input.name?.trim()
  if (!name) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Token name is required",
    })
  }

  if (input.expiresInDays !== undefined) {
    if (
      typeof input.expiresInDays !== "number" ||
      !Number.isFinite(input.expiresInDays) ||
      input.expiresInDays <= 0 ||
      input.expiresInDays > 365
    ) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: "expiresInDays must be a positive number between 1 and 365",
      })
    }
  }

  let scopes = ["*"]
  if (input.scopes !== undefined) {
    if (!Array.isArray(input.scopes)) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: "scopes must be an array of string identifiers",
      })
    }
    if (input.scopes.length > 50) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: "Too many scopes requested (maximum 50)",
      })
    }
    const SCOPE_REGEX = /^[a-zA-Z0-9_\-*:]+$/
    for (const s of input.scopes) {
      if (typeof s !== "string" || !s.trim() || !SCOPE_REGEX.test(s.trim())) {
        throw createError({
          statusCode: 400,
          statusMessage: "Bad Request",
          message: `Invalid scope identifier: "${s}"`,
        })
      }
    }
    scopes = input.scopes.map((s) => s.trim())
  }

  const d1 = getD1(event)

  // Build raw token: qp_live_ + 32 random bytes (hex)
  const randomBytes = new Uint8Array(32)
  crypto.getRandomValues(randomBytes)
  const rawSecret = Array.from(randomBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
  const rawToken = `${TOKEN_PREFIX}${rawSecret}`
  const tokenHash = await hashSessionToken(rawToken)

  const now = Date.now()
  const expiresAt = input.expiresInDays ? now + input.expiresInDays * 24 * 60 * 60 * 1000 : null
  const id = crypto.randomUUID()

  await d1
    .prepare(`
      INSERT INTO ${apiTokenTbl(event)} (id, user_id, name, token_hash, scopes, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(id, user.id, name, tokenHash, JSON.stringify(scopes), expiresAt, now)
    .run()

  return { id, token: rawToken, name, scopes, expiresAt, createdAt: now }
}

/** Lists all Personal Access Tokens for a user (no raw secrets returned). */
export async function listApiTokens(event: RequestEvent): Promise<
  Array<{
    id: string
    name: string
    scopes: string[]
    lastUsedAt: number | null
    expiresAt: number | null
    createdAt: number
  }>
> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  const user = session?.user
  if (!user?.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  if (session?.impersonator) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Cannot access API tokens while impersonating another user",
    })
  }

  const d1 = getD1(event)

  const results = await d1
    .prepare(`
      SELECT id, name, scopes, last_used_at as lastUsedAt, expires_at as expiresAt, created_at as createdAt
      FROM ${apiTokenTbl(event)}
      WHERE user_id = ?
      ORDER BY created_at DESC
    `)
    .bind(user.id)
    .all()

  return ((results.results || []) as any[]).map((row) => ({
    id: row.id,
    name: row.name,
    scopes: row.scopes ? JSON.parse(row.scopes) : ["*"],
    lastUsedAt: row.lastUsedAt || null,
    expiresAt: row.expiresAt || null,
    createdAt: row.createdAt,
  }))
}

/** Revokes a Personal Access Token by ID (must be owner or admin). */
export async function revokeApiToken(
  event: RequestEvent,
  tokenId: string,
): Promise<{ success: boolean }> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  const user = session?.user
  if (!user?.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  if (session?.impersonator) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Cannot revoke API tokens while impersonating another user",
    })
  }

  const d1 = getD1(event)

  // Ensure only the owner (or admin) can delete
  const existing = (await d1
    .prepare(`SELECT user_id FROM ${apiTokenTbl(event)} WHERE id = ? LIMIT 1`)
    .bind(tokenId)
    .first()) as any

  if (!existing) {
    throw createError({ statusCode: 404, statusMessage: "Not Found", message: "Token not found" })
  }

  const isOwner = existing.user_id === user.id
  const isAdmin = user.role === "admin" || user.role === "super"

  if (!isOwner && !isAdmin) {
    throw createError({ statusCode: 403, statusMessage: "Forbidden", message: "Permission denied" })
  }

  await d1
    .prepare(`DELETE FROM ${apiTokenTbl(event)} WHERE id = ?`)
    .bind(tokenId)
    .run()

  return { success: true }
}

/**
 * Verifies a raw PAT token from `Authorization: Bearer qp_live_...` header. Returns the user and
 * token metadata if valid; throws 401 if invalid/expired.
 *
 * @example
 *   ;```ts
 *   const { user, scopes } = await verifyApiToken(event, rawToken)
 *   ```
 */
export async function verifyApiToken(
  event: RequestEvent,
  rawToken: string,
): Promise<{
  user: NuxtFlareUser
  tokenId: string
  scopes: string[]
  userId: string
}> {
  if (!rawToken.startsWith(TOKEN_PREFIX)) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Invalid token format",
    })
  }

  let d1: any
  try {
    d1 = getD1(event)
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Internal Server Error",
      message: "Database unavailable",
    })
  }

  const tokenHash = await hashSessionToken(rawToken)

  const tokenRecord = (await d1
    .prepare(
      `SELECT id, user_id, scopes, expires_at FROM ${apiTokenTbl(event)} WHERE token_hash = ? LIMIT 1`,
    )
    .bind(tokenHash)
    .first()) as any

  if (!tokenRecord) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Invalid or revoked token",
    })
  }

  if (tokenRecord.expires_at && Date.now() > tokenRecord.expires_at) {
    // Auto-clean expired token
    await d1
      .prepare(`DELETE FROM ${apiTokenTbl(event)} WHERE id = ?`)
      .bind(tokenRecord.id)
      .run()
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Token has expired",
    })
  }

  // Async touch: update last_used_at without blocking response
  try {
    const ctx = (event as any).context?.cloudflare?.ctx
    if (ctx?.waitUntil) {
      ctx.waitUntil(
        d1
          .prepare(`UPDATE ${apiTokenTbl(event)} SET last_used_at = ? WHERE id = ?`)
          .bind(Date.now(), tokenRecord.id)
          .run(),
      )
    } else {
      await d1
        .prepare(`UPDATE ${apiTokenTbl(event)} SET last_used_at = ? WHERE id = ?`)
        .bind(Date.now(), tokenRecord.id)
        .run()
    }
  } catch {}

  const dbUser = (await d1
    .prepare(
      `SELECT id, email, name, image as avatar_url, role, email_verified FROM ${userTbl(event)} WHERE id = ? LIMIT 1`,
    )
    .bind(tokenRecord.user_id)
    .first()) as any

  if (!dbUser) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Token user not found",
    })
  }

  const user: NuxtFlareUser = {
    id: dbUser.id,
    email: dbUser.email,
    name: dbUser.name,
    avatarUrl: dbUser.avatar_url,
    role: dbUser.role,
    emailVerified: Boolean(dbUser.email_verified),
  }

  const scopes = tokenRecord.scopes ? JSON.parse(tokenRecord.scopes) : ["*"]

  return { user, tokenId: tokenRecord.id, scopes, userId: tokenRecord.user_id }
}

/** Checks if a PAT token has a specific scope granted. */
export function hasApiTokenScope(scopes: string[], required: string): boolean {
  if (scopes.includes("*")) return true
  return scopes.includes(required)
}

/**
 * Middleware helper: requires a valid Bearer PAT from Authorization header. Throws 401 if
 * no/invalid token. Returns the verified token context.
 *
 * @example
 *   ;```ts
 *   const { user, scopes } = await requireApiToken(event, { scope: "read:files" })
 *   ```
 */
export async function requireApiToken(
  event: RequestEvent,
  options: { scope?: string } = {},
): Promise<{ user: NuxtFlareUser; tokenId: string; scopes: string[]; userId: string }> {
  const authHeader = (event as any).headers?.get?.("authorization") || ""
  const raw = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : ""

  if (!raw) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Authorization: Bearer <token> header is required",
    })
  }

  const context = await verifyApiToken(event, raw)

  if (options.scope && !hasApiTokenScope(context.scopes, options.scope)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: `Token does not have required scope: ${options.scope}`,
    })
  }

  return context
}
