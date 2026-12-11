import { createError, getRequestHeader, type RequestEvent } from "nuxt/server"

import type { NuxtFlareSession, NuxtFlareAuthContext, RequireAuthOptions } from "../../types/auth"
import { verifyApiToken, hasApiTokenScope } from "./auth/impersonation"
import { getAuthSession } from "./auth/session"

/** Returns the typed NuxtFlareSession for the current request, or null if unauthenticated. */
export async function getNuxtFlareSession(event: RequestEvent): Promise<NuxtFlareSession | null> {
  const session = (await getAuthSession(event)) as NuxtFlareSession | null
  if (!session?.user?.id) {
    return null
  }
  return session
}

/**
 * Resolves the unified authentication context for the current request. Unifies Bearer PAT tokens
 * (qp_live_...) and cookie sessions. Returns null if unauthenticated (never throws).
 *
 * @example
 *   ;```ts
 *   const auth = await getAuthContext(event)
 *   if (auth) console.log("User:", auth.user.email, "IsAdmin:", auth.isAdmin)
 *   ```
 */
export async function getAuthContext(event: RequestEvent): Promise<NuxtFlareAuthContext | null> {
  // 1. Check Bearer Authorization header for Personal Access Tokens
  const authHeader = getRequestHeader(event, "authorization") || ""
  const bearerMatch = authHeader.match(/^Bearer\s+(qp_live_[a-zA-Z0-9_-]+)$/)

  if (bearerMatch && bearerMatch[1]) {
    try {
      const tokenResult = await verifyApiToken(event, bearerMatch[1])
      if (tokenResult?.user?.id) {
        const isAdmin = tokenResult.user.role === "admin" || tokenResult.user.role === "super"
        return {
          user: tokenResult.user,
          session: null,
          organization: null,
          role: null,
          isImpersonating: false,
          impersonator: null,
          token: {
            id: tokenResult.tokenId,
            scopes: tokenResult.scopes,
          },
          isAdmin,
          hasScope: (scope: string) => hasApiTokenScope(tokenResult.scopes, scope),
        }
      }
    } catch {
      // Invalid/expired token -> fall through or return null
      return null
    }
  }

  // 2. Check Cookie Session
  const session = await getNuxtFlareSession(event)
  if (session?.user?.id) {
    const isAdmin = session.user.role === "admin" || session.user.role === "super"
    return {
      user: session.user,
      session,
      organization: session.currentOrganization || null,
      role: session.currentRole || null,
      isImpersonating: Boolean(session.impersonator),
      impersonator: session.impersonator || null,
      token: null,
      isAdmin,
      hasScope: () => true, // Browser/cookie user has full interactive scope
    }
  }

  return null
}

/**
 * Enforces authentication on the current request. Supports cookie sessions, Bearer PAT tokens, role
 * gates, and organization gates. Throws 401 or 403 on failure.
 *
 * @example
 *   ```ts
 *   export default defineEventHandler(async (event) => {
 *   const { user, isAdmin } = await requireAuth(event, { role: "admin" })
 *   return { message: `Hello ${user.name}` }
 *   })
 *   ```
 */
export async function requireAuth(
  event: RequestEvent,
  options: RequireAuthOptions = {},
): Promise<NuxtFlareAuthContext> {
  const context = await getAuthContext(event)

  // 1. Authentication check
  if (!context) {
    throw createError({
      statusCode: 401,
      statusMessage: "Unauthorized",
      message: "Authentication required",
    })
  }

  // 2. Role check
  if (options.role) {
    const allowed = Array.isArray(options.role) ? options.role : [options.role]
    const userRole = context.user.role || "user"
    if (!allowed.includes(userRole)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Insufficient permissions",
      })
    }
  }

  // 3. Organization check
  if (options.organization) {
    const hasOrg = Boolean(context.organization?.id || context.session?.currentOrganizationId)
    if (!hasOrg) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Active organization required",
      })
    }
  }

  // 4. Scope check (for PAT tokens)
  if (options.scope && context.token) {
    const requiredScopes = Array.isArray(options.scope) ? options.scope : [options.scope]
    const missing = requiredScopes.some((s) => !context.hasScope(s))
    if (missing) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: `Token does not have required scope(s): ${requiredScopes.join(", ")}`,
      })
    }
  }

  return context
}
