import {
  defineEventHandler,
  getRequestURL,
  sendRedirect,
  createError,
  getRequestHeader,
  type RequestEvent,
} from "nuxt/server"

import { verifyKVSession, touchDeviceSession, clearAuthSession } from "../utils/auth/session"
import { getNuxtFlareConfig } from "../utils/config"
import { getAuthContext } from "../utils/context"
import { resolveTenant } from "../utils/tenant"

// Fix #13: Cache compiled RegExps at module level to avoid re-compiling on every request.
const _routeRegexCache = new Map<string, RegExp>()

function getOrCompileRouteRegex(pattern: string): RegExp {
  if (_routeRegexCache.has(pattern)) return _routeRegexCache.get(pattern)!
  const regexStr =
    "^" +
    pattern
      .replace(/:[a-zA-Z0-9_]+/g, "[^/]+")
      .replace(/\/\*\*/g, "(/.*)?")
      .replace(/\/\*/g, "/[^/]+") +
    "$"
  const regex = new RegExp(regexStr)
  _routeRegexCache.set(pattern, regex)
  return regex
}

function matchRouteRule(path: string, rules: Record<string, any>) {
  for (const [pattern, rule] of Object.entries(rules)) {
    if (!rule) continue
    if (getOrCompileRouteRegex(pattern).test(path)) {
      return rule
    }
  }
  return null
}

export default defineEventHandler(async (event: RequestEvent) => {
  const url = getRequestURL(event)
  const pathname = url.pathname

  const authConfig = getNuxtFlareConfig(event).auth
  const rules = authConfig.rules || {}

  const rule = matchRouteRule(pathname, rules)
  if (!rule) return

  const authCtx = await getAuthContext(event)
  let user = authCtx?.user
  const session = authCtx?.session

  // KV remote revocation check for cookie sessions
  if (user && session?.sessionId && authConfig.session?.backend === "kv") {
    const isSessionActive = await verifyKVSession(event, session.sessionId)
    if (!isSessionActive) {
      await clearAuthSession(event)
      user = undefined
    }
  }

  // Cross-tenant session reuse prevention:
  // If session was issued on Tenant A, reject access when browsing Tenant B.
  if (user && session?.tenantId) {
    const reqTenant = (event as any).context?.tenant || (await resolveTenant(event))
    if (reqTenant?.id && session.tenantId !== reqTenant.id) {
      user = undefined
    }
  }

  // Device tracking (throttled sliding window update in D1) for cookie sessions
  if (user && session?.sessionId && authConfig.session?.trackDevice !== false) {
    await touchDeviceSession(event, session)
  }

  // Attach resolved auth context to event
  event.context.auth = authCtx

  // 1. Unauthenticated check
  if (!user) {
    const isApi =
      pathname.startsWith("/api/") ||
      getRequestHeader(event, "accept")?.includes("application/json")

    if (isApi) {
      throw createError({
        statusCode: 401,
        statusMessage: "Unauthorized",
        message: "Authentication required",
      })
    }

    const loginPath =
      (typeof rule === "object" && rule.redirect) || authConfig.redirect?.login || "/login"
    return sendRedirect(
      event,
      `${loginPath}?redirect=${encodeURIComponent(url.pathname + url.search)}`,
    )
  }

  // 2. Role-based check
  if (typeof rule === "object" && rule.role) {
    const allowedRoles = Array.isArray(rule.role) ? rule.role : [rule.role]
    const userRole = user.role || "user"
    if (!allowedRoles.includes(userRole)) {
      const isApi =
        pathname.startsWith("/api/") ||
        getRequestHeader(event, "accept")?.includes("application/json")

      if (isApi) {
        throw createError({
          statusCode: 403,
          statusMessage: "Forbidden",
          message: "Insufficient permissions",
        })
      }

      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: "Access denied",
      })
    }
  }

  // 3. Organization check
  if (typeof rule === "object" && rule.organization) {
    const currentOrgId = authCtx?.organization?.id || session?.currentOrganizationId
    if (!currentOrgId) {
      const isApi =
        pathname.startsWith("/api/") ||
        getRequestHeader(event, "accept")?.includes("application/json")

      if (isApi) {
        throw createError({
          statusCode: 403,
          statusMessage: "Forbidden",
          message: "Active organization required",
        })
      }

      const redirectPath = rule.redirect || "/org-select"
      return sendRedirect(event, redirectPath)
    }
  }

  // 4. Token Scope check (if rule specifies scope and request authenticated via PAT)
  if (typeof rule === "object" && (rule as any).scope && authCtx?.token) {
    const requiredScope = (rule as any).scope
    if (!authCtx.hasScope(requiredScope)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Forbidden",
        message: `Token missing required scope: ${requiredScope}`,
      })
    }
  }
})
