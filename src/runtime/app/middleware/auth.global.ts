import { defineNuxtRouteMiddleware, useRuntimeConfig, navigateTo } from "nuxt/app"

import type { NuxtFlareSession } from "../../types/auth"
import { useAuth } from "../composables/auth"

function matchRouteRule(path: string, rules: Record<string, any>) {
  for (const [pattern, rule] of Object.entries(rules)) {
    if (!rule) continue
    const regexPattern =
      "^" +
      pattern
        .replace(/:[a-zA-Z0-9_]+/g, "[^/]+")
        .replace(/\/\*\*/g, "(/.*)?")
        .replace(/\/\*/g, "/[^/]+") +
      "$"
    if (new RegExp(regexPattern).test(path)) {
      return rule
    }
  }
  return null
}

export default defineNuxtRouteMiddleware((to: any) => {
  const runtimeConfig = useRuntimeConfig()
  const authConfig = (runtimeConfig.public as any)?.flare?.auth || {}
  const rules = authConfig.rules || {}

  const rule = matchRouteRule(to.path, rules)
  if (!rule) return

  const { loggedIn, user, session } = useAuth()

  // 1. Unauthenticated check
  if (!loggedIn.value) {
    const loginPath = rule.redirect || authConfig.redirect?.login || "/login"
    return navigateTo(`${loginPath}?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  // 2. Enterprise: Mandatory MFA Enforcement Check
  const typedSession = session.value as NuxtFlareSession | null
  const mfaRedirect = authConfig.mfa?.redirect || "/auth/2fa/verify"

  if (
    typedSession?.mfaRequired &&
    !typedSession?.mfaVerified &&
    to.path !== mfaRedirect &&
    !to.path.startsWith("/auth/2fa")
  ) {
    return navigateTo(`${mfaRedirect}?redirect=${encodeURIComponent(to.fullPath)}`)
  }

  // 3. Role-based check
  if (typeof rule === "object" && rule.role) {
    const allowedRoles = Array.isArray(rule.role) ? rule.role : [rule.role]
    const userRole = user.value?.role || "user"
    if (!allowedRoles.includes(userRole)) {
      return navigateTo("/unauthorized")
    }
  }

  // 4. Organization check
  if (typeof rule === "object" && rule.organization) {
    const currentOrgId = typedSession?.currentOrganizationId
    if (!currentOrgId) {
      const redirectPath = rule.redirect || "/org-select"
      return navigateTo(redirectPath)
    }
  }
})
