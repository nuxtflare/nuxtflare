import { createError, getRequestURL, type RequestEvent } from "nuxt/server"

import { getD1Binding } from "../../../db"
import { sendEmail } from "../../../email"
import type {
  NuxtFlareOrganization,
  NuxtFlareMember,
  NuxtFlareInvitation,
} from "../../../types/auth"
import { getNuxtFlareConfig } from "../config"
import { escapeHtml, sanitizeUrl } from "../email-templates"
import { slugify } from "../string"
import { resolveTableName } from "../table-names"
import { ensureAuthTables } from "./index"
import { hashSessionToken, getAuthSession, setAuthSession } from "./session"

const orgTbl = (e?: RequestEvent) => resolveTableName("organization", e)
const memberTbl = (e?: RequestEvent) => resolveTableName("member", e)
const invitationTbl = (e?: RequestEvent) => resolveTableName("invitation", e)
const userTbl = (e?: RequestEvent) => resolveTableName("user", e)

export { slugify }

function getD1(event?: RequestEvent) {
  const bindingName = (globalThis as any).process?.env?.FLARE_DEFAULT_DB_BINDING || "DB"
  return getD1Binding(bindingName, event)
}

/**
 * Creates a new organization with the current authenticated user as "owner".
 *
 * @example
 *   ;```ts
 *   const { organization, member } = await createOrganization(event, {
 *     name: "Acme Corp",
 *     slug: "acme",
 *   })
 *   ```
 */
export async function createOrganization(
  event: RequestEvent,
  input: { name: string; slug?: string; logoUrl?: string | null },
): Promise<{ organization: NuxtFlareOrganization; member: NuxtFlareMember }> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  const name = input.name?.trim()
  if (!name) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Organization name is required",
    })
  }

  const d1 = getD1(event)
  await ensureAuthTables(d1)

  const orgId = crypto.randomUUID()
  const baseSlug = slugify(input.slug || name) || `org-${orgId.slice(0, 6)}`
  let finalSlug = baseSlug

  // Ensure slug uniqueness
  const existing = await d1
    .prepare(`SELECT id FROM ${orgTbl(event)} WHERE slug = ? LIMIT 1`)
    .bind(finalSlug)
    .first()

  if (existing) {
    finalSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 6)}`
  }

  const now = Date.now()
  const organization: NuxtFlareOrganization = {
    id: orgId,
    name,
    slug: finalSlug,
    logoUrl: input.logoUrl || null,
    createdAt: now,
  }

  const memberId = crypto.randomUUID()
  const member: NuxtFlareMember = {
    id: memberId,
    organizationId: orgId,
    userId: user.id,
    role: "owner",
    createdAt: now,
  }

  await d1.batch([
    d1
      .prepare(
        `INSERT INTO ${orgTbl(event)} (id, name, slug, logo, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(
        organization.id,
        organization.name,
        organization.slug,
        organization.logoUrl,
        organization.createdAt,
      ),
    d1
      .prepare(
        `INSERT INTO ${memberTbl(event)} (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(member.id, member.organizationId, member.userId, member.role, member.createdAt),
  ])

  // Fire Nitro hook
  try {
    const nitroApp = (globalThis as any).useNitroApp?.()
    await nitroApp?.hooks?.callHook("flare:auth:organization:create", {
      organization,
      owner: user,
    })
  } catch {}

  // Update active session with the newly created organization as active
  await setAuthSession(event, {
    ...session,
    currentOrganizationId: organization.id,
    currentOrganization: organization,
    currentRole: "owner",
  })

  return { organization, member }
}

/**
 * Lists all organizations the authenticated user belongs to.
 *
 * @example
 *   ;```ts
 *   const orgs = await listUserOrganizations(event, user.id)
 *   ```
 */
export async function listUserOrganizations(
  event: RequestEvent,
  userId: string,
): Promise<Array<NuxtFlareOrganization & { role: string; memberId: string }>> {
  const d1 = getD1(event)
  await ensureAuthTables(d1)

  const results = await d1
    .prepare(`
      SELECT o.id, o.name, o.slug, o.logo as logoUrl, o.created_at as createdAt,
             m.id as memberId, m.role
      FROM ${memberTbl(event)} m
      JOIN ${orgTbl(event)} o ON m.organization_id = o.id
      WHERE m.user_id = ?
      ORDER BY o.name ASC
    `)
    .bind(userId)
    .all()

  return (results.results || []) as unknown as Array<
    NuxtFlareOrganization & { role: string; memberId: string }
  >
}

/**
 * Switches the active organization for the current user's session.
 *
 * @example
 *   ;```ts
 *   const res = await switchActiveOrganization(event, "org_123")
 *   ```
 */
export async function switchActiveOrganization(
  event: RequestEvent,
  organizationId: string,
): Promise<{ success: boolean; organization: NuxtFlareOrganization; role: string }> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  const d1 = getD1(event)
  await ensureAuthTables(d1)

  // Verify membership and get role
  const member = (await d1
    .prepare(
      `SELECT id, role FROM ${memberTbl(event)} WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    )
    .bind(organizationId, user.id)
    .first()) as any

  if (!member) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "You are not a member of this organization",
    })
  }

  const orgRecord = (await d1
    .prepare(
      `SELECT id, name, slug, logo as logoUrl, created_at as createdAt FROM ${orgTbl(event)} WHERE id = ? LIMIT 1`,
    )
    .bind(organizationId)
    .first()) as any

  if (!orgRecord) {
    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: "Organization not found",
    })
  }

  const organization: NuxtFlareOrganization = {
    id: orgRecord.id,
    name: orgRecord.name,
    slug: orgRecord.slug,
    logoUrl: orgRecord.logoUrl,
    createdAt: orgRecord.createdAt,
  }

  await setAuthSession(event, {
    ...session,
    currentOrganizationId: organization.id,
    currentOrganization: organization,
    currentRole: member.role,
  })

  return { success: true, organization, role: member.role }
}

/**
 * Invites a new member to an organization via email.
 *
 * @example
 *   ;```ts
 *   const invite = await inviteOrganizationMember(event, {
 *     organizationId: "org_123",
 *     email: "colleague@example.com",
 *     role: "member",
 *   })
 *   ```
 */
export async function inviteOrganizationMember(
  event: RequestEvent,
  input: { organizationId: string; email: string; role?: string },
): Promise<{
  invitationId: string
  token: string
  expiresAt: number
  inviteUrl: string
  sent: boolean
  error?: string
}> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  const email = input.email?.trim().toLowerCase()
  if (!email || !email.includes("@")) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Valid email address is required",
    })
  }

  const d1 = getD1(event)
  await ensureAuthTables(d1)

  // Verify caller is owner or admin in this organization
  const callerMember = (await d1
    .prepare(
      `SELECT role FROM ${memberTbl(event)} WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    )
    .bind(input.organizationId, user.id)
    .first()) as any

  if (!callerMember || !["owner", "admin"].includes(callerMember.role)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Only organization owners and admins can invite members",
    })
  }

  // Fetch organization info
  const org = (await d1
    .prepare(
      `SELECT id, name, slug, logo as logoUrl, created_at as createdAt FROM ${orgTbl(event)} WHERE id = ? LIMIT 1`,
    )
    .bind(input.organizationId)
    .first()) as any

  if (!org) {
    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: "Organization not found",
    })
  }

  if (input.role && !["owner", "admin", "member"].includes(input.role)) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: `Invalid role "${input.role}". Allowed roles are: owner, admin, member`,
    })
  }

  const role = input.role || "member"

  if (role === "owner" && callerMember.role !== "owner") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Only organization owners can invite new owners",
    })
  }

  if (role === "admin" && callerMember.role !== "owner") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Only organization owners can invite new admins",
    })
  }

  const rawToken = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, "")
  const tokenHash = await hashSessionToken(rawToken)

  const invitationId = crypto.randomUUID()
  const now = Date.now()
  const expiresAt = now + 7 * 24 * 60 * 60 * 1000 // 7 days

  await d1
    .prepare(`
      INSERT INTO ${invitationTbl(event)} (id, organization_id, email, role, token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .bind(invitationId, org.id, email, role, tokenHash, expiresAt, now)
    .run()

  const reqUrl = getRequestURL(event)
  const origin = `${reqUrl.protocol}//${reqUrl.host}`
  const authPrefix = getNuxtFlareConfig(event).auth?.prefix || "/api/auth"
  const inviteUrl = `${origin}${authPrefix}/organization/join?token=${rawToken}`

  const invitation: NuxtFlareInvitation = {
    id: invitationId,
    organizationId: org.id,
    email,
    role,
    tokenHash,
    expiresAt,
    createdAt: now,
  }

  // Call Nitro hook
  const nitroApp = (globalThis as any).useNitroApp?.()
  const hasHook = Boolean(
    (nitroApp?.hooks as any)?.hasHooks?.("flare:auth:organization:invite") ||
    (nitroApp?.hooks as any)?.hookMap?.["flare:auth:organization:invite"]?.length,
  )
  let hookHandled = false
  if (hasHook) {
    const payload = {
      organization: org,
      invitation,
      inviteUrl,
      handled: true,
    }
    try {
      await (nitroApp.hooks as any)?.callHook("flare:auth:organization:invite", payload)
      hookHandled = payload.handled !== false
    } catch (err: any) {
      console.warn("[flare] Custom organization invite hook error:", err?.message || err)
    }
  }

  // Fallback to native sendEmail
  if (!hookHandled) {
    try {
      await sendEmail(
        {
          to: email,
          subject: `You've been invited to join ${org.name}`,
          text: `You have been invited to join ${org.name} on NuxtFlare as a ${role}.\nAccept invitation: ${inviteUrl}`,
          html: `<p>You have been invited to join <strong>${escapeHtml(org.name)}</strong> as a <strong>${escapeHtml(role)}</strong>.</p><p><a href="${sanitizeUrl(inviteUrl)}">Accept Invitation</a></p>`,
        },
        event,
      )
    } catch (err: any) {
      console.error("[flare:auth] Failed to send organization invite email:", err?.message || err)
      return {
        invitationId,
        token: rawToken,
        expiresAt,
        inviteUrl,
        sent: false,
        error: err?.message || "Failed to send invitation email",
      }
    }
  }

  return { invitationId, token: rawToken, expiresAt, inviteUrl, sent: true }
}

/**
 * Removes a member from an organization.
 *
 * @example
 *   ;```ts
 *   await removeOrganizationMember(event, { organizationId: "org_123", memberId: "mem_456" })
 *   ```
 */
export async function removeOrganizationMember(
  event: RequestEvent,
  input: { organizationId: string; memberId: string },
): Promise<{ success: boolean }> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  const d1 = getD1(event)
  await ensureAuthTables(d1)

  // Fetch caller's membership
  const callerMember = (await d1
    .prepare(
      `SELECT id, role FROM ${memberTbl(event)} WHERE organization_id = ? AND user_id = ? LIMIT 1`,
    )
    .bind(input.organizationId, user.id)
    .first()) as any

  if (!callerMember) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Not a member of this organization",
    })
  }

  // Fetch target member
  const targetMember = (await d1
    .prepare(
      `SELECT id, user_id as userId, role FROM ${memberTbl(event)} WHERE id = ? AND organization_id = ? LIMIT 1`,
    )
    .bind(input.memberId, input.organizationId)
    .first()) as any

  if (!targetMember) {
    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: "Member record not found",
    })
  }

  const isSelf = targetMember.userId === user.id
  const isOwnerOrAdmin = ["owner", "admin"].includes(callerMember.role)

  if (!isSelf && !isOwnerOrAdmin) {
    throw createError({ statusCode: 403, statusMessage: "Forbidden", message: "Permission denied" })
  }

  // Admin cannot remove an owner
  if (!isSelf && targetMember.role === "owner" && callerMember.role !== "owner") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Admins cannot remove organization owners",
    })
  }

  // Admin cannot remove another admin
  if (!isSelf && targetMember.role === "admin" && callerMember.role !== "owner") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Admins cannot remove other organization admins",
    })
  }

  // If target is an owner, verify there is at least one other owner
  if (targetMember.role === "owner") {
    const ownerCount = (await d1
      .prepare(
        `SELECT count(*) as count FROM ${memberTbl(event)} WHERE organization_id = ? AND role = 'owner'`,
      )
      .bind(input.organizationId)
      .first()) as any

    if ((ownerCount?.count || 0) <= 1) {
      throw createError({
        statusCode: 400,
        statusMessage: "Bad Request",
        message: "Cannot remove the only owner of an organization. Transfer ownership first.",
      })
    }
  }

  await d1
    .prepare(`DELETE FROM ${memberTbl(event)} WHERE id = ?`)
    .bind(input.memberId)
    .run()

  // If user removed themselves and it was current organization, clear it from session
  if (isSelf && session.currentOrganizationId === input.organizationId) {
    await setAuthSession(event, {
      ...session,
      currentOrganizationId: null,
      currentOrganization: null,
      currentRole: null,
    })
  }

  return { success: true }
}

/**
 * Accepts an invitation token and adds user as a member.
 *
 * @example
 *   ;```ts
 *   const res = await acceptOrganizationInvitation(event, "raw-invite-token")
 *   ```
 */
export async function acceptOrganizationInvitation(
  event: RequestEvent,
  token: string,
): Promise<{ success: boolean; organizationId: string; role: string }> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Must be logged in to accept an invitation",
    })
  }

  const tokenHash = await hashSessionToken(token)
  const d1 = getD1(event)
  await ensureAuthTables(d1, event)

  const invitation = (await d1
    .prepare(`SELECT * FROM ${invitationTbl(event)} WHERE token_hash = ? LIMIT 1`)
    .bind(tokenHash)
    .first()) as any

  if (!invitation) {
    throw createError({
      statusCode: 404,
      statusMessage: "Not Found",
      message: "Invalid or expired invitation",
    })
  }

  if (Date.now() > invitation.expires_at) {
    await d1
      .prepare(`DELETE FROM ${invitationTbl(event)} WHERE id = ?`)
      .bind(invitation.id)
      .run()
    throw createError({ statusCode: 410, statusMessage: "Gone", message: "Invitation has expired" })
  }

  const userEmail = typeof user.email === "string" ? user.email.trim().toLowerCase() : ""
  const inviteEmail =
    typeof invitation.email === "string" ? invitation.email.trim().toLowerCase() : ""
  if (!userEmail || !inviteEmail || userEmail !== inviteEmail) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "This invitation was sent to a different email address",
    })
  }

  const memberId = crypto.randomUUID()
  const now = Date.now()

  await d1.batch([
    d1
      .prepare(`
        INSERT INTO ${memberTbl(event)} (id, organization_id, user_id, role, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(organization_id, user_id) DO UPDATE SET role = excluded.role
      `)
      .bind(memberId, invitation.organization_id, user.id, invitation.role, now),
    d1.prepare(`DELETE FROM ${invitationTbl(event)} WHERE id = ?`).bind(invitation.id),
  ])

  // Automatically switch session to the joined organization
  await switchActiveOrganization(event, invitation.organization_id)

  return { success: true, organizationId: invitation.organization_id, role: invitation.role }
}

/**
 * Lists all members for a given organization (requires organization membership).
 *
 * @example
 *   ;```ts
 *   const members = await listOrganizationMembers(event, "org_123")
 *   ```
 */
export async function listOrganizationMembers(
  event: RequestEvent,
  organizationId: string,
): Promise<Array<NuxtFlareMember & { email?: string; name?: string; avatarUrl?: string }>> {
  const session = await getAuthSession(event)
  const user = session?.user
  if (!user || !user.id) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" })
  }

  const d1 = getD1(event)
  await ensureAuthTables(d1)

  // Verify caller membership
  const caller = await d1
    .prepare(`SELECT id FROM ${memberTbl(event)} WHERE organization_id = ? AND user_id = ? LIMIT 1`)
    .bind(organizationId, user.id)
    .first()

  if (!caller) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Not a member of this organization",
    })
  }

  const results = await d1
    .prepare(`
      SELECT m.id, m.organization_id as organizationId, m.user_id as userId, m.role, m.created_at as createdAt,
             u.email, u.name, u.image as avatarUrl
      FROM ${memberTbl(event)} m
      LEFT JOIN ${userTbl(event)} u ON m.user_id = u.id
      WHERE m.organization_id = ?
      ORDER BY m.created_at ASC
    `)
    .bind(organizationId)
    .all()

  return (results.results || []) as any
}
