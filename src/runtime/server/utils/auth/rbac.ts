import { createError, type RequestEvent } from "nuxt/server"

import { getD1Binding } from "../../../db"
import { getAuthContext } from "../context"
import { resolveTableName } from "../table-names"
import { getRoleFromEnv } from "./role-env"

export interface RoleDefinition {
  id: string
  name: string
  description: string
  permissions: string[]
  isSystem: boolean
  isOverridden?: boolean
  immutable?: boolean
}

export interface UserPermissionOverrides {
  userId: string
  extraRoles: string[]
  allow: string[]
  deny: string[]
}

export interface ResolvedPermissions {
  userId: string
  primaryRole: string
  roles: string[]
  isSuper: boolean
  rolePermissions: string[]
  allow: string[]
  deny: string[]
}

/** Standard capability catalog across NuxtFlare Console & API modules. */
export const PERMISSION_CATALOG: ReadonlyArray<{
  key: string
  module: "console" | "comments" | "media" | "users" | "roles"
  description: string
}> = [
  { key: "console:access", module: "console", description: "Access the /console workspace" },
  { key: "comments:read", module: "comments", description: "View comments and moderation queue" },
  {
    key: "comments:moderate",
    module: "comments",
    description: "Approve, mark spam, or delete comments",
  },
  { key: "media:upload", module: "media", description: "Upload files to R2 media library" },
  { key: "media:delete", module: "media", description: "Delete files from R2 media library" },
  { key: "users:read", module: "users", description: "View users and staff list" },
  {
    key: "users:manage",
    module: "users",
    description: "Ban/unban users, revoke sessions, assign roles",
  },
  {
    key: "roles:manage",
    module: "roles",
    description: "Create/edit custom roles and user permissions",
  },
]

/**
 * Built-in default roles. `super` is immutable (`["*"]`). All other roles can be overridden in D1
 * by `super` (or a delegated `roles:manage` user).
 */
export const DEFAULT_ROLE_DEFINITIONS: Readonly<Record<string, RoleDefinition>> = {
  super: {
    id: "super",
    name: "Super Admin",
    description: "Full unrestricted access. Immutable.",
    permissions: ["*"],
    isSystem: true,
    immutable: true,
  },
  admin: {
    id: "admin",
    name: "Admin",
    description: "Manage Comments, Media, and Users.",
    permissions: ["console:access", "comments:*", "media:*", "users:read", "users:manage"],
    isSystem: true,
  },
  moderator: {
    id: "moderator",
    name: "Moderator",
    description: "Moderate comments.",
    permissions: ["console:access", "comments:*"],
    isSystem: true,
  },
  developer: {
    id: "developer",
    name: "Developer",
    description: "Read-only console visibility across modules.",
    permissions: ["console:access", "comments:read"],
    isSystem: true,
  },
  user: {
    id: "user",
    name: "User",
    description: "Standard authenticated customer/member without console access.",
    permissions: [],
    isSystem: true,
  },
}

// Short-lived per-isolate read cache (invalidated immediately on writes)
const ROLE_CACHE_TTL_MS = 30_000
let _rolesCache: { expiresAt: number; map: Map<string, RoleDefinition> } | null = null
const _userPermCache = new Map<string, { expiresAt: number; data: UserPermissionOverrides }>()

export function invalidateRbacCache(userId?: string): void {
  _rolesCache = null
  if (userId) _userPermCache.delete(userId)
  else _userPermCache.clear()
}

function safeParseArray(raw: unknown): string[] {
  if (Array.isArray(raw))
    return raw.filter((v): v is string => typeof v === "string" && v.length > 0)
  if (typeof raw !== "string" || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string" && v.length > 0)
      : []
  } catch {
    return []
  }
}

/**
 * Checks if a list of granted permissions (supporting `*` and `module:*` wildcards) satisfies
 * `requiredPermission`.
 */
export function matchPermission(
  granted: ReadonlyArray<string>,
  requiredPermission: string,
): boolean {
  if (!requiredPermission) return false
  for (const g of granted) {
    if (g === "*") return true
    if (g === requiredPermission) return true
    if (g.endsWith(":*")) {
      const prefix = g.slice(0, -1) // e.g. "comments:"
      if (requiredPermission.startsWith(prefix)) return true
    }
  }
  return false
}

let _ensureRbacTablesPromise: Promise<void> | null = null

/** Ensures `role` and `user_permission` tables exist in D1. */
export async function ensureRbacTables(d1?: any, event?: RequestEvent): Promise<void> {
  const db = d1 ?? getD1Binding("DB", event)
  if (!db) return
  if (_ensureRbacTablesPromise) return _ensureRbacTablesPromise

  const roleTbl = resolveTableName("role", event)
  const userPermTbl = resolveTableName("user_permission", event)

  const p = db
    .batch([
      db.prepare(`
        CREATE TABLE IF NOT EXISTS ${roleTbl} (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          description TEXT,
          permissions_json TEXT NOT NULL DEFAULT '[]',
          is_system INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `),
      db.prepare(`
        CREATE TABLE IF NOT EXISTS ${userPermTbl} (
          user_id TEXT PRIMARY KEY,
          extra_roles_json TEXT NOT NULL DEFAULT '[]',
          allow_json TEXT NOT NULL DEFAULT '[]',
          deny_json TEXT NOT NULL DEFAULT '[]',
          updated_by TEXT,
          updated_at INTEGER NOT NULL
        )
      `),
    ])
    .then(() => undefined)
    .catch((err: any) => {
      _ensureRbacTablesPromise = null
      throw err
    })

  _ensureRbacTablesPromise = p
  return p
}

async function getRoleMap(event?: RequestEvent): Promise<Map<string, RoleDefinition>> {
  if (_rolesCache && _rolesCache.expiresAt > Date.now()) {
    return _rolesCache.map
  }

  const map = new Map<string, RoleDefinition>()
  for (const [key, def] of Object.entries(DEFAULT_ROLE_DEFINITIONS)) {
    map.set(key, { ...def, permissions: [...def.permissions] })
  }

  try {
    const db = getD1Binding("DB", event)
    if (db) {
      const roleTbl = resolveTableName("role", event)
      const res = await db
        .prepare(`SELECT id, name, description, permissions_json, is_system FROM ${roleTbl}`)
        .all()
        .catch(() => null)
      for (const row of res?.results ?? []) {
        const id = String(row.id || "").trim()
        if (!id || id === "super") continue // super is immutable in code
        const base = DEFAULT_ROLE_DEFINITIONS[id]
        map.set(id, {
          id,
          name: String(row.name || base?.name || id),
          description: String(row.description || base?.description || ""),
          permissions: safeParseArray(row.permissions_json),
          isSystem: Boolean(base) || Boolean(row.is_system),
          isOverridden: Boolean(base),
        })
      }
    }
  } catch {
    // Fall back gracefully to code defaults if D1 or role table is not initialized yet
  }

  _rolesCache = { expiresAt: Date.now() + ROLE_CACHE_TTL_MS, map }
  return map
}

async function getUserOverrides(
  userId: string,
  event?: RequestEvent,
): Promise<UserPermissionOverrides> {
  const cached = _userPermCache.get(userId)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data
  }

  const fallback: UserPermissionOverrides = {
    userId,
    extraRoles: [],
    allow: [],
    deny: [],
  }

  try {
    const db = getD1Binding("DB", event)
    if (db) {
      const userPermTbl = resolveTableName("user_permission", event)
      const row = await db
        .prepare(
          `SELECT extra_roles_json, allow_json, deny_json FROM ${userPermTbl} WHERE user_id = ? LIMIT 1`,
        )
        .bind(userId)
        .first()
        .catch(() => null)

      if (row) {
        const data: UserPermissionOverrides = {
          userId,
          extraRoles: safeParseArray(row.extra_roles_json),
          allow: safeParseArray(row.allow_json),
          deny: safeParseArray(row.deny_json),
        }
        _userPermCache.set(userId, { expiresAt: Date.now() + ROLE_CACHE_TTL_MS, data })
        return data
      }
    }
  } catch {
    // Non-fatal if table does not exist yet
  }

  _userPermCache.set(userId, { expiresAt: Date.now() + ROLE_CACHE_TTL_MS, data: fallback })
  return fallback
}

/** Resolves a user's effective roles and permission overrides (Deny-first, Fail-closed). */
export async function resolveUserPermissions(
  user: { id: string; email?: string | null; role?: string | null },
  event?: RequestEvent,
): Promise<ResolvedPermissions> {
  const envRole = user.email && event ? getRoleFromEnv(event, user.email) : "user"
  const primaryRole = envRole === "super" ? "super" : user.role || envRole || "user"

  if (primaryRole === "super") {
    return {
      userId: user.id,
      primaryRole: "super",
      roles: ["super"],
      isSuper: true,
      rolePermissions: ["*"],
      allow: [],
      deny: [],
    }
  }

  const [roleMap, overrides] = await Promise.all([
    getRoleMap(event),
    getUserOverrides(user.id, event),
  ])

  const roles = Array.from(
    new Set([primaryRole, ...overrides.extraRoles.filter((r) => r && r !== "super")]),
  )

  const rolePermSet = new Set<string>()
  for (const r of roles) {
    const def = roleMap.get(r)
    if (def) {
      for (const p of def.permissions) rolePermSet.add(p)
    }
  }

  return {
    userId: user.id,
    primaryRole,
    roles,
    isSuper: false,
    rolePermissions: Array.from(rolePermSet),
    allow: overrides.allow,
    deny: overrides.deny,
  }
}

/** Evaluates a single permission against a resolved permission set (Deny-first). */
export function evaluatePermission(resolved: ResolvedPermissions, permission: string): boolean {
  if (resolved.isSuper) return true
  if (matchPermission(resolved.deny, permission)) return false
  if (matchPermission(resolved.allow, permission)) return true
  if (matchPermission(resolved.rolePermissions, permission)) return true
  return false
}

/** Checks if the current authenticated user has `permission` (returns false if unauthenticated). */
export async function hasPermission(event: RequestEvent, permission: string): Promise<boolean> {
  const auth = await getAuthContext(event)
  if (!auth?.user?.id) return false
  if (!auth.hasScope(permission)) return false
  const resolved = await resolveUserPermissions(auth.user, event)
  return evaluatePermission(resolved, permission)
}

/**
 * Enforces that the current request is authenticated and holds `permission`. Throws 401 if
 * unauthenticated, 403 if denied.
 */
export async function requirePermission(
  event: RequestEvent,
  permission: string,
): Promise<ResolvedPermissions> {
  const auth = await getAuthContext(event)
  if (!auth?.user?.id) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Authentication required.",
    })
  }
  if (!auth.hasScope(permission)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: `API token missing scope: ${permission}`,
    })
  }
  const resolved = await resolveUserPermissions(auth.user, event)
  if (!evaluatePermission(resolved, permission)) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: `Missing permission: ${permission}`,
    })
  }
  return resolved
}

/** Lists all built-in + D1-overridden + custom roles. */
export async function listRoles(event?: RequestEvent): Promise<RoleDefinition[]> {
  const map = await getRoleMap(event)
  return Array.from(map.values())
}

/**
 * Creates or updates a role in D1.
 *
 * - `super` is immutable and cannot be modified.
 * - Non-`super` actors with `roles:manage` cannot grant `*`, `roles:manage`, or permissions they do
 *   not hold.
 */
export async function upsertRole(
  event: RequestEvent,
  input: { id: string; name: string; description?: string; permissions: string[] },
): Promise<RoleDefinition> {
  const actor = await requirePermission(event, "roles:manage")
  const roleId = input.id
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
  if (!roleId) {
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: "Invalid role id.",
    })
  }
  if (roleId === "super") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "The super role is immutable and cannot be modified.",
    })
  }

  const permissions = Array.from(new Set(input.permissions.map((p) => p.trim()).filter(Boolean)))
  if (!actor.isSuper) {
    for (const p of permissions) {
      if (p === "*" || p === "roles:manage" || !evaluatePermission(actor, p)) {
        throw createError({
          statusCode: 403,
          statusMessage: "Forbidden",
          message: `Cannot grant permission "${p}" without holding it (or super role).`,
        })
      }
    }
  }

  const db = getD1Binding("DB", event)
  if (!db) {
    throw createError({
      statusCode: 500,
      message: "D1 database binding is required to save roles.",
    })
  }
  await ensureRbacTables(db, event)

  const roleTbl = resolveTableName("role", event)
  const now = Date.now()
  const isSystem = DEFAULT_ROLE_DEFINITIONS[roleId] ? 1 : 0
  await db
    .prepare(
      `INSERT INTO ${roleTbl} (id, name, description, permissions_json, is_system, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         permissions_json = excluded.permissions_json,
         updated_at = excluded.updated_at`,
    )
    .bind(
      roleId,
      input.name.trim() || roleId,
      input.description?.trim() || "",
      JSON.stringify(permissions),
      isSystem,
      now,
      now,
    )
    .run()

  invalidateRbacCache()

  return {
    id: roleId,
    name: input.name.trim() || roleId,
    description: input.description?.trim() || "",
    permissions,
    isSystem: Boolean(isSystem),
    isOverridden: Boolean(isSystem),
  }
}

/** Deletes a custom role (or resets a built-in role override back to code defaults). */
export async function deleteRole(event: RequestEvent, roleId: string): Promise<{ reset: boolean }> {
  await requirePermission(event, "roles:manage")
  const cleanId = roleId.trim().toLowerCase()
  if (cleanId === "super") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "The super role cannot be deleted.",
    })
  }

  const db = getD1Binding("DB", event)
  if (!db) return { reset: false }
  await ensureRbacTables(db, event)

  const roleTbl = resolveTableName("role", event)
  await db.prepare(`DELETE FROM ${roleTbl} WHERE id = ?`).bind(cleanId).run()
  invalidateRbacCache()

  return { reset: Boolean(DEFAULT_ROLE_DEFINITIONS[cleanId]) }
}

/**
 * Sets per-user `extraRoles`, `allow`, and `deny` overrides in D1. Non-`super` actors cannot assign
 * `super`, `*`, `roles:manage`, or permissions they do not hold.
 */
export async function setUserPermissions(
  event: RequestEvent,
  targetUserId: string,
  input: { extraRoles?: string[]; allow?: string[]; deny?: string[] },
): Promise<UserPermissionOverrides> {
  const actor = await requirePermission(event, "roles:manage")
  const extraRoles = Array.from(
    new Set((input.extraRoles || []).map((r) => r.trim()).filter(Boolean)),
  )
  const allow = Array.from(new Set((input.allow || []).map((p) => p.trim()).filter(Boolean)))
  const deny = Array.from(new Set((input.deny || []).map((p) => p.trim()).filter(Boolean)))

  if (extraRoles.includes("super")) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: "Cannot assign super via user permission overrides.",
    })
  }

  if (!actor.isSuper) {
    for (const p of allow) {
      if (p === "*" || p === "roles:manage" || !evaluatePermission(actor, p)) {
        throw createError({
          statusCode: 403,
          statusMessage: "Forbidden",
          message: `Cannot grant permission "${p}" without holding it (or super role).`,
        })
      }
    }
  }

  const db = getD1Binding("DB", event)
  if (!db) {
    throw createError({
      statusCode: 500,
      message: "D1 database binding is required to save user permissions.",
    })
  }
  await ensureRbacTables(db, event)

  const userPermTbl = resolveTableName("user_permission", event)
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO ${userPermTbl} (user_id, extra_roles_json, allow_json, deny_json, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         extra_roles_json = excluded.extra_roles_json,
         allow_json = excluded.allow_json,
         deny_json = excluded.deny_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`,
    )
    .bind(
      targetUserId,
      JSON.stringify(extraRoles),
      JSON.stringify(allow),
      JSON.stringify(deny),
      actor.userId,
      now,
    )
    .run()

  invalidateRbacCache(targetUserId)
  return { userId: targetUserId, extraRoles, allow, deny }
}
