import { createError, type RequestEvent } from "nuxt/server"

import {
  evaluatePermission,
  hasPermission,
  requirePermission,
  type ResolvedPermissions,
} from "./auth/rbac"
import { getAuthContext } from "./context"

/**
 * Enforces that the current request has `console:access`. Throws 401 if unauthenticated, 403 if
 * denied.
 */
export async function requireConsoleAccess(event: RequestEvent): Promise<ResolvedPermissions> {
  return requirePermission(event, "console:access")
}

/** Checks whether the current request has `console:access` without throwing. */
export async function hasConsoleAccess(event: RequestEvent): Promise<boolean> {
  return hasPermission(event, "console:access")
}

/**
 * Enforces `console:access` AND the specified module/action permission(s).
 *
 * @param event - Nitro/H3 request event
 * @param permission - Required permission key or list of keys
 * @param match - `"all"` (default) requires every permission; `"any"` requires at least one
 */
export async function requireConsolePermission(
  event: RequestEvent,
  permission: string | string[],
  match: "all" | "any" = "all",
): Promise<ResolvedPermissions> {
  const resolved = await requireConsoleAccess(event)

  const requiredList = (Array.isArray(permission) ? permission : [permission]).filter(Boolean)
  if (requiredList.length === 0) {
    return resolved
  }

  const auth = await getAuthContext(event)
  const checkOne = (perm: string): boolean => {
    if (auth && !auth.hasScope(perm)) return false
    return evaluatePermission(resolved, perm)
  }

  const allowed = match === "any" ? requiredList.some(checkOne) : requiredList.every(checkOne)
  if (!allowed) {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      message: `Missing console permission: ${requiredList.join(match === "any" ? " | " : ", ")}`,
    })
  }

  return resolved
}
